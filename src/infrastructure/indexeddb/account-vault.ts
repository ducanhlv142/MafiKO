import type { EncryptedCloudSnapshot } from "../cloud/encrypted-ledger";
import { isProfileId } from "../../domain/account/profile.js";

/**
 * Per-account sync state, in a database of its own. Secrets are sealed with a
 * non-extractable key kept by this browser: a copied file is useless elsewhere,
 * but a person who can use this browser profile can still use the account.
 */
export const ACCOUNT_DATABASE = "mafiko-accounts";
export interface AccountSecrets { refreshToken?: string; access?: { token: string; expiresAt: number }; passphrase?: string }
/** The last cloud version this device agreed with, and a hash of the ledger at that moment. */
export interface SyncBase { snapshot: EncryptedCloudSnapshot; localHash: string; syncedAt: string }
export interface DiscardedCopy { envelope: string; from: "device" | "cloud"; at: string }
type Store = "keys" | "secrets" | "bases" | "discarded";

function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(ACCOUNT_DATABASE, 1);
        request.onupgradeneeded = () => { for (const name of ["keys", "secrets", "bases", "discarded"] satisfies Store[]) request.result.createObjectStore(name); };
        request.onerror = request.onblocked = () => reject(Error("ACCOUNT_STORAGE"));
        request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
    });
}
async function run<T>(name: Store, mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    try {
        return await new Promise<T>((resolve, reject) => {
            const tx = db.transaction(name, mode), request = action(tx.objectStore(name));
            tx.oncomplete = () => resolve(request.result); tx.onabort = () => reject(tx.error ?? Error("ACCOUNT_STORAGE"));
        });
    } finally { db.close(); }
}
async function deviceKey(): Promise<CryptoKey> {
    const existing: CryptoKey | undefined = await run("keys", "readonly", store => store.get("device"));
    if (existing) return existing;
    const created = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    // Another tab may have created one meanwhile: add() fails and the stored key wins.
    try { await run("keys", "readwrite", store => store.add(created, "device")); return created; }
    catch { return run("keys", "readonly", store => store.get("device")); }
}
const context = (id: string) => new TextEncoder().encode("mafiko-account-secrets:1:" + id);

export class AccountVault {
    constructor(readonly id: string) { if (!isProfileId(id)) throw Error("Invalid profile"); }
    async readSecrets(): Promise<AccountSecrets> {
        const row: { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined = await run("secrets", "readonly", store => store.get(this.id));
        if (!row) return {};
        try {
            const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv, additionalData: context(this.id) }, await deviceKey(), row.data);
            return JSON.parse(new TextDecoder().decode(plain));
        } catch { return {}; } // Unreadable secrets only mean signing in again.
    }
    async writeSecrets(secrets: AccountSecrets): Promise<void> {
        const key = await deviceKey(), iv = crypto.getRandomValues(new Uint8Array(12));
        const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: context(this.id) }, key, new TextEncoder().encode(JSON.stringify(secrets)));
        await run("secrets", "readwrite", store => store.put({ iv, data }, this.id));
    }
    async changeSecrets(change: AccountSecrets): Promise<void> { await this.writeSecrets({ ...await this.readSecrets(), ...change }); }
    async forgetSecrets(): Promise<void> { await run("secrets", "readwrite", store => store.delete(this.id)); }
    readBase(): Promise<SyncBase | undefined> { return run("bases", "readonly", store => store.get(this.id)); }
    async writeBase(base: SyncBase): Promise<void> { await run("bases", "readwrite", store => store.put(base, this.id)); }
    readDiscarded(): Promise<DiscardedCopy | undefined> { return run("discarded", "readonly", store => store.get(this.id)); }
    async keepDiscarded(copy: DiscardedCopy): Promise<void> { await run("discarded", "readwrite", store => store.put(copy, this.id)); }
}
