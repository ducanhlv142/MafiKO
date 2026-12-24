import { describe, expect, it, vi } from "vitest";
import { applySharedCommand } from "../../src/application/commands/shared-ledger-command.js";
import { isUntouched, resolveConflict, sameLedger, syncLedger } from "../../src/application/account/ledger-sync.js";
import type { SyncPorts } from "../../src/application/account/ledger-sync";
import { CloudAccount, SignInRequired } from "../../src/application/account/cloud-account.js";
import { parseProfiles, profileDatabase, profileId } from "../../src/domain/account/profile.js";
import type { AccountSecrets, DiscardedCopy, SyncBase } from "../../src/infrastructure/indexeddb/account-vault";
import { CloudLedgerError, createEncryptedLedgerTransport } from "../../src/infrastructure/cloud/encrypted-ledger.js";
import { CloudAuthError } from "../../src/infrastructure/cloud/mobile-supabase-auth.js";
import type { FinanceBackup } from "../../src/storage/backup";
import { protectBackup, unlockBackup } from "../../src/storage/protected-backup.js";
import { makeFinanceFixture } from "../fixtures/finance.fixture.js";

const at = "2026-12-24T00:00:00.000Z", passphrase = "synthetic sync passphrase", owner = "12345678-1234-1234-1234-123456789abc";
let serial = 0;
const command = (ledger: FinanceBackup, input: object) => applySharedCommand(ledger, input, { at, maxDate: "2026-12-24", id: () => "sync-" + ++serial });
const spend = (amountMinor: number) => ({ type: "transaction.create", accountId: "wallet-jpy", kind: "expense", amountMinor, date: "2026-11-26", note: "Expense " + amountMinor, categoryId: "food" });
const emptied = (): FinanceBackup => { const ledger = makeFinanceFixture(); for (const [name, rows] of Object.entries(ledger)) if (Array.isArray(rows) && name !== "categories") rows.length = 0; return ledger; };
const amounts = (ledger: FinanceBackup) => ledger.transactions.map(item => item.amountMinor).sort((a, b) => a - b);

function provider() {
    let row: Record<string, unknown> | null = null;
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        if (init?.method !== "POST") return Response.json(row ? [row] : []);
        const input = JSON.parse(String(init.body));
        if (input.expected_revision !== (row?.revision ?? 0) || input.expected_digest !== (row?.digest ?? "")) return Response.json({}, { status: 409 });
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.encrypted_envelope))), byte => byte.toString(16).padStart(2, "0")).join("");
        row = { owner_id: owner, revision: input.expected_revision + 1, digest, updated_at: at, envelope: input.encrypted_envelope };
        return Response.json([{ revision: row.revision, digest, updated_at: at }]);
    });
    return { fetcher, get row() { return row; }, set row(value) { row = value; } };
}
function device(cloud: ReturnType<typeof provider>, ledger: FinanceBackup) {
    const transport = createEncryptedLedgerTransport({ url: "https://abcdefghijklmnopqrst.supabase.co", publishableKey: "sb_publishable_synthetic_mock" }, cloud.fetcher as typeof fetch);
    const state = { ledger, base: undefined as SyncBase | undefined, discarded: undefined as DiscardedCopy | undefined };
    const ports: SyncPorts = {
        passphrase, now: () => at, protect: value => protectBackup(JSON.stringify(value), passphrase),
        local: { read: async () => structuredClone(state.ledger), replace: async (next, expected) => { if (!sameLedger(state.ledger, expected)) throw Error("RECORD_CONFLICT"); state.ledger = structuredClone(next); } },
        cloud: { read: () => transport.readSealed("synthetic.token", owner), write: (value, expected) => transport.write("synthetic.token", passphrase, value, expected, true) },
        memory: { readBase: async () => state.base, writeBase: async base => { state.base = base; }, keepDiscarded: async copy => { state.discarded = copy; } },
    };
    return { state, ports, sync: () => syncLedger(ports) };
}

describe("Account ledger sync", { timeout: 60_000 }, () => {
    it("fills a new device, then carries changes both ways", async () => {
        const cloud = provider(), pc = device(cloud, makeFinanceFixture()), phone = device(cloud, emptied());
        expect(isUntouched(phone.state.ledger)).toBe(true);
        expect(await pc.sync()).toEqual({ status: "synced", change: "pushed" });
        expect(String(cloud.row!.envelope)).not.toContain("wallet-jpy");
        expect(await phone.sync()).toEqual({ status: "synced", change: "pulled" });
        phone.state.ledger = command(phone.state.ledger, spend(111));
        expect(await phone.sync()).toEqual({ status: "synced", change: "pushed" });
        expect(await pc.sync()).toEqual({ status: "synced", change: "pulled" });
        expect(sameLedger(pc.state.ledger, phone.state.ledger)).toBe(true);
        expect(await pc.sync()).toEqual({ status: "synced", change: "none" });
    });
    it("merges separate changes from two devices and converges", async () => {
        const cloud = provider(), pc = device(cloud, makeFinanceFixture()), phone = device(cloud, emptied());
        await pc.sync(); await phone.sync();
        pc.state.ledger = command(pc.state.ledger, spend(101)); phone.state.ledger = command(phone.state.ledger, spend(202));
        await pc.sync();
        expect(await phone.sync()).toEqual({ status: "synced", change: "merged" });
        expect(await pc.sync()).toEqual({ status: "synced", change: "pulled" });
        expect(amounts(pc.state.ledger)).toEqual(expect.arrayContaining([101, 202]));
        expect(sameLedger(pc.state.ledger, phone.state.ledger)).toBe(true);
    });
    it("loses nothing when the upload of a merge fails halfway", async () => {
        const cloud = provider(), pc = device(cloud, makeFinanceFixture()), phone = device(cloud, emptied());
        await pc.sync(); await phone.sync();
        pc.state.ledger = command(pc.state.ledger, spend(303)); phone.state.ledger = command(phone.state.ledger, spend(404));
        await pc.sync();
        const write = phone.ports.cloud.write;
        phone.ports.cloud.write = async () => { throw new CloudLedgerError("UNAVAILABLE"); };
        await expect(phone.sync()).rejects.toThrow("UNAVAILABLE");
        phone.ports.cloud.write = write;
        phone.state.ledger = command(phone.state.ledger, spend(505));
        expect(await phone.sync()).toEqual({ status: "synced", change: "pushed" });
        await pc.sync();
        expect(amounts(pc.state.ledger)).toEqual(expect.arrayContaining([303, 404, 505]));
    });
    it("never lets an emptied device erase the cloud", async () => {
        const cloud = provider(), pc = device(cloud, makeFinanceFixture());
        await pc.sync(); pc.state.ledger = emptied();
        expect(await pc.sync()).toEqual({ status: "synced", change: "pulled" });
        expect(pc.state.ledger.accounts.length).toBeGreaterThan(0);
    });
    it("writes nothing on a real conflict and keeps the version that is not chosen", async () => {
        const cloud = provider(), pc = device(cloud, makeFinanceFixture()), phone = device(cloud, emptied());
        await pc.sync(); await phone.sync();
        const edit = (amountMinor: number) => ({ type: "transaction.update", id: "tx-food", kind: "expense", amountMinor, date: "2026-11-26", note: "Edit", categoryId: "food" });
        pc.state.ledger = command(pc.state.ledger, edit(310)); phone.state.ledger = command(phone.state.ledger, edit(320));
        await pc.sync();
        const before = JSON.stringify([phone.state.ledger, cloud.row]);
        expect((await phone.sync()).status).toBe("conflict");
        expect(JSON.stringify([phone.state.ledger, cloud.row])).toBe(before);
        expect(await resolveConflict(phone.ports, "cloud")).toEqual({ status: "synced", change: "pulled" });
        expect(sameLedger(phone.state.ledger, pc.state.ledger)).toBe(true);
        const saved: FinanceBackup = JSON.parse(await unlockBackup(phone.state.discarded!.envelope, passphrase));
        expect(saved.transactions.find(item => item.id === "tx-food")!.amountMinor).toBe(320);
    });
    it("keeps this device's version when chosen, and the cloud copy stays recoverable", async () => {
        const cloud = provider(), pc = device(cloud, makeFinanceFixture()), other = device(cloud, command(makeFinanceFixture(), spend(77)));
        other.state.ledger.accounts[0].name = "Different ledger";
        await pc.sync();
        expect((await other.sync()).status).toBe("conflict");
        await resolveConflict(other.ports, "device");
        expect(other.state.discarded!.from).toBe("cloud");
        expect(await other.sync()).toEqual({ status: "synced", change: "none" });
    });
    it("rejects a wrong passphrase without touching either side", async () => {
        const cloud = provider(), pc = device(cloud, makeFinanceFixture()), phone = device(cloud, emptied());
        await pc.sync(); phone.ports.passphrase = "another synthetic passphrase";
        await expect(phone.sync()).rejects.toMatchObject({ code: "AUTH" });
        expect(isUntouched(phone.state.ledger)).toBe(true);
    });
    it("does not write over an edit made while syncing", async () => {
        const cloud = provider(), pc = device(cloud, makeFinanceFixture()), phone = device(cloud, emptied());
        await pc.sync(); await phone.sync(); pc.state.ledger = command(pc.state.ledger, spend(88)); await pc.sync();
        const read = phone.ports.local.read;
        phone.ports.local.read = async () => { const value = await read(); phone.state.ledger = command(phone.state.ledger, spend(99)); phone.ports.local.read = read; return value; };
        await expect(phone.sync()).rejects.toThrow("RECORD_CONFLICT");
        expect(amounts(phone.state.ledger)).toContain(99);
        expect(await phone.sync()).toEqual({ status: "synced", change: "merged" });
    });
});

describe("Account session", () => {
    const issuer = "https://abcdefghijklmnopqrst.supabase.co/auth/v1", profile = { id: "a".repeat(32), issuer, subject: owner, label: "person@example.test" }, signal = new AbortController().signal;
    const credential = (extra = {}) => ({ identity: { issuer, subject: owner, expiresAt: Date.now() + 3600000 }, accessToken: "access", refreshToken: "refresh-next", ...extra });
    function setup(refresh: (token: string) => Promise<ReturnType<typeof credential>>) {
        let secrets: AccountSecrets = { refreshToken: "refresh-first", passphrase }, chain: Promise<unknown> = Promise.resolve();
        const lock = <T>(task: () => Promise<T>) => { const next = chain.then(task, task); chain = next.catch(() => {}); return next; };
        const transport = { refresh: vi.fn(refresh) };
        const store = { readSecrets: async () => secrets, changeSecrets: async (change: AccountSecrets) => { secrets = { ...secrets, ...change }; } };
        return { account: new CloudAccount(profile, transport, store, lock), transport, secrets: () => secrets };
    }
    it("rotates the single-use refresh token once for parallel requests", async () => {
        const { account, transport, secrets } = setup(async () => credential());
        expect(await Promise.all([account.token(signal), account.token(signal)])).toEqual(["access", "access"]);
        expect(transport.refresh).toHaveBeenCalledTimes(1);
        expect(secrets().refreshToken).toBe("refresh-next");
    });
    it("keeps the session while offline but asks to sign in again when it was revoked", async () => {
        const offline = setup(async () => { throw new CloudAuthError(false); });
        await expect(offline.account.token(signal)).rejects.toBeInstanceOf(CloudAuthError);
        expect(offline.secrets().refreshToken).toBe("refresh-first");
        const revoked = setup(async () => { throw new CloudAuthError(true); });
        await expect(revoked.account.token(signal)).rejects.toBeInstanceOf(SignInRequired);
        expect(revoked.secrets()).toEqual({ refreshToken: undefined, access: undefined, passphrase });
    });
    it("refuses another person's session and a session without its second factor", async () => {
        for (const extra of [{ identity: { issuer, subject: "22345678-1234-1234-1234-123456789abc", expiresAt: Date.now() + 3600000 } }, { mfa: { aal: "aal1" as const, enrolled: true, factors: [] } }]) {
            const { account, secrets } = setup(async () => credential(extra));
            await expect(account.token(signal)).rejects.toBeInstanceOf(SignInRequired);
            expect(secrets().refreshToken).toBeUndefined();
        }
    });
    it("separates accounts and leaves the original ledger name to the guest", async () => {
        const a = await profileId(issuer, owner), b = await profileId(issuer, "22345678-1234-1234-1234-123456789abc");
        expect(a).toMatch(/^[a-f0-9]{32}$/); expect(a).not.toBe(b); expect(a).toBe(await profileId(issuer, owner));
        expect(profileDatabase("mafiko", "guest")).toBe("mafiko");
        expect(profileDatabase("mafiko", a)).toBe("mafiko-account-" + a);
        expect(() => profileDatabase("mafiko", "../x")).toThrow();
        expect(parseProfiles("{broken")).toEqual([]); expect(parseProfiles(JSON.stringify([{ id: "x" }, profile]))).toEqual([profile]);
    });
});
