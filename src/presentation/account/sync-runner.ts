import { CloudAccount, SignInRequired } from "../../application/account/cloud-account.js";
import { resolveConflict, syncLedger } from "../../application/account/ledger-sync.js";
import type { SyncPorts, SyncResult } from "../../application/account/ledger-sync";
import type { AccountProfile } from "../../domain/account/profile";
import { createEncryptedLedgerTransport } from "../../infrastructure/cloud/encrypted-ledger.js";
import { MobileSupabaseAuth } from "../../infrastructure/cloud/mobile-supabase-auth.js";
import type { MobileCloudConfig } from "../../infrastructure/cloud/mobile-supabase-auth";
import { AccountVault } from "../../infrastructure/indexeddb/account-vault.js";
import { ledgerFile } from "../../storage/account-ledger.js";
import { ledgerName } from "../../storage/active-account.js";
import { protectBackup } from "../../storage/protected-backup.js";

export type SyncState = "waiting" | "syncing" | "synced" | "offline" | "conflict" | "sign-in" | "passphrase" | "wrong-passphrase" | "too-large" | "error";
type ConflictView = Extract<SyncResult, { status: "conflict" }>;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Runs sync for one account. Only one tab works at a time; the ledger itself never waits for it. */
export class SyncRunner {
    readonly vault: AccountVault;
    readonly #account: CloudAccount;
    readonly #auth: MobileSupabaseAuth;
    readonly #transport: ReturnType<typeof createEncryptedLedgerTransport>;
    #running?: Promise<void>;
    state: SyncState = "waiting";
    syncedAt?: string;
    conflict?: ConflictView;
    constructor(readonly profile: AccountProfile, config: MobileCloudConfig, private readonly changed: () => void, private readonly ledgerReplaced: () => void) {
        this.vault = new AccountVault(profile.id);
        this.#auth = new MobileSupabaseAuth(config);
        this.#transport = createEncryptedLedgerTransport({ url: config.url, publishableKey: config.key });
        this.#account = new CloudAccount(profile, this.#auth, this.vault, task => navigator.locks.request("mafiko-session-" + profile.id, task) as ReturnType<typeof task>);
    }
    #set(state: SyncState): void { this.state = state; this.changed(); }
    #ports(passphrase: string, signal: AbortSignal): SyncPorts {
        return {
            passphrase, now: () => new Date().toISOString(), local: ledgerFile(ledgerName(this.profile.id)), memory: this.vault,
            protect: ledger => protectBackup(JSON.stringify(ledger), passphrase),
            cloud: {
                read: async () => this.#transport.readSealed(await this.#account.token(signal), this.profile.subject, signal),
                write: async (ledger, expected) => this.#transport.write(await this.#account.token(signal), passphrase, ledger, expected, true, signal),
            },
        };
    }
    run(): Promise<void> { return this.#start(syncLedger); }
    resolve(keep: "device" | "cloud"): Promise<void> { return this.#start(ports => resolveConflict(ports, keep)); }
    #start(task: (ports: SyncPorts) => Promise<SyncResult>): Promise<void> {
        return this.#running ??= navigator.locks.request("mafiko-sync-" + this.profile.id, () => this.#work(task)).finally(() => { this.#running = undefined; }) as Promise<void>;
    }
    async #work(task: (ports: SyncPorts) => Promise<SyncResult>): Promise<void> {
        const { passphrase } = await this.vault.readSecrets();
        this.syncedAt = (await this.vault.readBase())?.syncedAt;
        if (!passphrase) { this.#set("passphrase"); return; }
        if (!navigator.onLine) { this.#set("offline"); return; }
        this.#set("syncing");
        const signal = AbortSignal.timeout(90_000);
        for (let attempt = 1; ; attempt++) {
            try {
                const result = await task(this.#ports(passphrase, signal));
                this.conflict = result.status === "conflict" ? result : undefined;
                this.syncedAt = (await this.vault.readBase())?.syncedAt;
                this.#set(result.status);
                if (result.status === "synced" && (result.change === "pulled" || result.change === "merged")) this.ledgerReplaced();
                return;
            } catch (error) {
                const code = (error as { code?: string }).code;
                // Another device or another tab wrote in between: look again at what is stored now.
                if ((code === "CONFLICT" || code === "RECORD_CONFLICT") && attempt < 3) { await pause(400 * attempt); continue; }
                // The stored access token may have been revoked early; ask for a new one once.
                if (code === "AUTH" && (error as Error).name === "CloudLedgerError" && attempt === 1) { await this.vault.changeSecrets({ access: undefined }); continue; }
                this.#set(error instanceof SignInRequired || code === "AUTH" && (error as Error).name === "CloudLedgerError" ? "sign-in"
                    : (error as Error).name === "BackupProtectionError" ? "wrong-passphrase"
                    : code === "SIZE" ? "too-large"
                    : code === "UNAVAILABLE" || (error as { rejected?: unknown }).rejected === false ? "offline" : "error");
                return;
            }
        }
    }
    async setPassphrase(passphrase: string): Promise<void> { await this.vault.changeSecrets({ passphrase }); await this.run(); }
    /** Forgets the session and passphrase on this device. The ledger stays here and in the cloud. */
    async signOut(): Promise<void> {
        const { access } = await this.vault.readSecrets();
        await this.vault.forgetSecrets();
        if (access) await this.#auth.revoke(access.token, AbortSignal.timeout(4000)).catch(() => {});
    }
}
