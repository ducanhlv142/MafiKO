import type { FinanceBackup } from "../../storage/backup";
import { BACKUP_STORES } from "../../storage/backup.js";
import { mergeFinanceBranches } from "../../storage/three-way-merge.js";
import { assertMigrationMatch } from "../../storage/verified-migration.js";
import { CloudLedgerError, decodeCloudSnapshot } from "../../infrastructure/cloud/encrypted-ledger.js";
import type { CloudRevision, EncryptedCloudSnapshot } from "../../infrastructure/cloud/encrypted-ledger";
import type { DiscardedCopy, SyncBase } from "../../infrastructure/indexeddb/account-vault";

export interface LocalLedger { read(): Promise<FinanceBackup>; /** Atomic: fails when the ledger is no longer `expected`. */ replace(next: FinanceBackup, expected: FinanceBackup): Promise<void> }
export interface CloudLedger { read(): Promise<EncryptedCloudSnapshot | null>; write(ledger: FinanceBackup, expected: { revision: number; digest: string }): Promise<CloudRevision> }
export interface SyncMemory { readBase(): Promise<SyncBase | undefined>; writeBase(base: SyncBase): Promise<void>; keepDiscarded(copy: DiscardedCopy): Promise<void> }
export interface SyncPorts { local: LocalLedger; cloud: CloudLedger; memory: SyncMemory; passphrase: string; protect(ledger: FinanceBackup): Promise<string>; now(): string }
export type SyncResult = { status: "synced"; change: "none" | "pushed" | "pulled" | "merged" } | { status: "conflict"; device: FinanceBackup; cloud: FinanceBackup };

/** Nothing the person entered: only the built-in categories of a new ledger. */
export const isUntouched = (ledger: FinanceBackup): boolean => BACKUP_STORES.every(store => store === "categories" || ledger[store].length === 0);
export const sameLedger = (a: FinanceBackup, b: FinanceBackup): boolean => { try { assertMigrationMatch(a, b); return true; } catch { return false; } };
async function ledgerHash(ledger: FinanceBackup): Promise<string> {
    const text = JSON.stringify(BACKUP_STORES.map(store => ledger[store]));
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2, "0")).join("");
}
const versionOf = (snapshot: EncryptedCloudSnapshot | null) => snapshot ? { revision: snapshot.revision, digest: snapshot.digest } : { revision: 0, digest: "" };

async function remember(ports: SyncPorts, snapshot: EncryptedCloudSnapshot, ledger: FinanceBackup): Promise<void> {
    const { revision, digest, updatedAt, envelope } = snapshot;
    await ports.memory.writeBase({ snapshot: { revision, digest, updatedAt, envelope }, localHash: await ledgerHash(ledger), syncedAt: ports.now() });
}
/** Write, then read back and decrypt before trusting that the cloud holds the ledger. */
async function push(ports: SyncPorts, ledger: FinanceBackup, over: EncryptedCloudSnapshot | null): Promise<void> {
    const written = await ports.cloud.write(ledger, versionOf(over)), stored = await ports.cloud.read();
    if (!stored || stored.revision !== written.revision || stored.digest !== written.digest) throw new CloudLedgerError("CONFLICT");
    assertMigrationMatch(ledger, (await decodeCloudSnapshot(stored, ports.passphrase)).backup);
    await remember(ports, stored, ledger);
}
/** True when `later` contains the whole history of `earlier` and only adds to it. */
const continues = (earlier: FinanceBackup, later: FinanceBackup, at: string): boolean => mergeFinanceBranches(earlier, later, earlier, at).ok;
/**
 * Brings this device and the cloud together. Changes made on both sides are merged
 * only when nothing overlaps; otherwise nothing is written and the person decides.
 * Every step may be interrupted: the next run starts from what is really stored.
 */
export async function syncLedger(ports: SyncPorts): Promise<SyncResult> {
    const [device, sealed, base] = await Promise.all([ports.local.read(), ports.cloud.read(), ports.memory.readBase()]);
    if (!sealed) { await push(ports, device, null); return { status: "synced", change: "pushed" }; }
    const cloudUnchanged = !!base && sealed.revision === base.snapshot.revision && sealed.digest === base.snapshot.digest;
    if (cloudUnchanged && await ledgerHash(device) === base.localHash) return { status: "synced", change: "none" };
    const cloud = (await decodeCloudSnapshot(sealed, ports.passphrase)).backup;
    const pull = async (): Promise<SyncResult> => { await ports.local.replace(cloud, device); await remember(ports, sealed, cloud); return { status: "synced", change: "pulled" }; };
    const send = async (ledger: FinanceBackup, change: "pushed" | "merged"): Promise<SyncResult> => { await push(ports, ledger, sealed); return { status: "synced", change }; };
    if (sameLedger(device, cloud)) { await remember(ports, sealed, device); return { status: "synced", change: "none" }; }
    // An empty ledger never replaces a filled one, for example after this device lost its data.
    if (isUntouched(device)) return pull();
    if (cloudUnchanged) return send(device, "pushed");
    if (continues(cloud, device, ports.now())) return send(device, "pushed");
    if (continues(device, cloud, ports.now())) return pull();
    // A cloud version older than the one this device has seen is not a normal change.
    if (!base || sealed.revision < base.snapshot.revision) return { status: "conflict", device, cloud };
    const common = (await decodeCloudSnapshot(base.snapshot, ports.passphrase)).backup;
    if (sameLedger(device, common)) return pull();
    // The cloud history comes first, so the result continues the cloud version.
    const merged = mergeFinanceBranches(common, cloud, device, ports.now());
    if (!merged.ok) return { status: "conflict", device, cloud };
    // Device first. If the upload then fails, this device already continues the cloud version.
    await ports.local.replace(merged.backup, device);
    return send(merged.backup, "merged");
}
/** The version that is not kept is saved encrypted on this device before anything is replaced. */
export async function resolveConflict(ports: SyncPorts, keep: "device" | "cloud"): Promise<SyncResult> {
    const [device, sealed] = await Promise.all([ports.local.read(), ports.cloud.read()]);
    if (!sealed) { await push(ports, device, null); return { status: "synced", change: "pushed" }; }
    const cloud = (await decodeCloudSnapshot(sealed, ports.passphrase)).backup;
    if (keep === "device") {
        await ports.memory.keepDiscarded({ envelope: sealed.envelope, from: "cloud", at: ports.now() });
        await push(ports, device, sealed);
        return { status: "synced", change: "pushed" };
    }
    await ports.memory.keepDiscarded({ envelope: await ports.protect(device), from: "device", at: ports.now() });
    await ports.local.replace(cloud, device);
    await remember(ports, sealed, cloud);
    return { status: "synced", change: "pulled" };
}
