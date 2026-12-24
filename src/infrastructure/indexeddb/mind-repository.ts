import { assertJournal, emptyJournal } from "../../domain/mind/journal.js";
import type { MindJournal } from "../../domain/mind/journal";
import { checkVault, deriveVaultKey, sealMobilePayload, unsealMobilePayload } from "./mobile-vault.js";
import type { VaultKey, VaultMetadata } from "./mobile-vault";

/**
 * Storage for MafiKO Mind, in its own IndexedDB database. The finance database
 * ("mafiko" v11), its schema checks, backups, sync and AI previews never open
 * this one. The journal is one record with a revision, so a write is atomic and
 * two tabs cannot silently overwrite each other.
 */
export const MIND_DATABASE = "mafiko-mind";
export const MIND_VERSION = 1;
const STORE = "journal", KEY = "current";
interface Row { id: typeof KEY; schema: 1; revision: number; updatedAt: string; payload: string; vault?: VaultMetadata }
export type MindStatus = "empty" | "open" | "locked" | "plain";
export class MindStorageError extends Error {
    constructor(readonly code: "LOCKED" | "CONFLICT" | "PASSWORD" | "CORRUPT" | "UNAVAILABLE") { super("MIND_" + code); this.name = "MindStorageError"; }
}

function open(name: string): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const fail = () => reject(new MindStorageError("UNAVAILABLE"));
        let request: IDBOpenDBRequest;
        try { request = indexedDB.open(name, MIND_VERSION); } catch { fail(); return; }
        request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: "id" }); };
        request.onblocked = fail;
        request.onerror = fail;
        request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
    });
}
function parseRow(value: unknown): Row | undefined {
    if (value === undefined) return undefined;
    const row = value as Row;
    if (row.id !== KEY || row.schema !== 1 || !Number.isSafeInteger(row.revision) || row.revision < 1 || typeof row.payload !== "string" || typeof row.updatedAt !== "string")
        throw new MindStorageError("CORRUPT");
    if (row.vault) { try { checkVault(row.vault); } catch { throw new MindStorageError("CORRUPT"); } }
    return row;
}
function decode(text: string): MindJournal {
    try { const journal: unknown = JSON.parse(text); assertJournal(journal); return journal; }
    catch { throw new MindStorageError("CORRUPT"); }
}
// Binds ciphertext to this journal and revision, so an old copy cannot be swapped in.
const context = (revision: number, updatedAt: string) => ({ issuer: "mafiko:mind", subject: "local-journal", revision, updatedAt });

export class MindRepository {
    readonly #name: string;
    #key?: VaultKey;
    #journal?: MindJournal;
    #revision = 0;
    #encrypted = false;
    constructor(name: string = MIND_DATABASE) { this.#name = name; }

    async #read(): Promise<Row | undefined> {
        const db = await open(this.#name);
        try {
            return parseRow(await new Promise((resolve, reject) => {
                const request = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(new MindStorageError("UNAVAILABLE"));
            }));
        } finally { db.close(); }
    }
    /** Compare-and-swap: writes only when the stored revision is still the one that was read. */
    async #write(journal: MindJournal, key: VaultKey | undefined): Promise<void> {
        assertJournal(journal);
        const expected = this.#revision, revision = expected + 1, updatedAt = new Date().toISOString(), text = JSON.stringify(journal);
        const sealed = key ? await sealMobilePayload(text, context(revision, updatedAt), key) : { payload: text };
        const row: Row = { id: KEY, schema: 1, revision, updatedAt, ...sealed };
        const db = await open(this.#name);
        try {
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(STORE, "readwrite"), store = tx.objectStore(STORE);
                let conflict = false;
                const current = store.get(KEY);
                current.onsuccess = () => {
                    if (((current.result as Row | undefined)?.revision ?? 0) !== expected) { conflict = true; tx.abort(); return; }
                    store.put(row);
                };
                tx.oncomplete = () => resolve();
                tx.onabort = () => reject(new MindStorageError(conflict ? "CONFLICT" : "UNAVAILABLE"));
            });
        } finally { db.close(); }
        this.#journal = journal; this.#revision = revision; this.#key = key; this.#encrypted = key !== undefined;
    }

    async load(): Promise<MindStatus> {
        const row = await this.#read();
        this.#journal = undefined;
        if (!row) { this.#key = undefined; this.#revision = 0; this.#encrypted = false; this.#journal = emptyJournal(); return "empty"; }
        this.#revision = row.revision; this.#encrypted = row.vault !== undefined;
        if (!row.vault) { this.#key = undefined; this.#journal = decode(row.payload); return "plain"; }
        if (!this.#key || this.#key.salt !== row.vault.salt) { this.#key = undefined; return "locked"; }
        let text: string;
        try { text = await unsealMobilePayload(row.payload, context(row.revision, row.updatedAt), row.vault, this.#key); }
        catch { this.#key = undefined; throw new MindStorageError("PASSWORD"); }
        this.#journal = decode(text);
        return "open";
    }
    get encrypted(): boolean { return this.#encrypted; }
    get journal(): MindJournal {
        if (!this.#journal) throw new MindStorageError("LOCKED");
        return this.#journal;
    }
    get available(): boolean { return this.#journal !== undefined; }

    async change(update: (journal: MindJournal) => MindJournal): Promise<void> {
        const next = update(this.journal);
        try { await this.#write(next, this.#key); }
        catch (error) {
            // Another tab saved first: read its version so the person can retry on top of it.
            if (error instanceof MindStorageError && error.code === "CONFLICT") await this.load();
            throw error;
        }
    }
    async unlock(passphrase: string): Promise<void> {
        const row = await this.#read();
        if (!row?.vault) throw new MindStorageError("CORRUPT");
        try { this.#key = await deriveVaultKey(passphrase, row.vault.salt); } catch { throw new MindStorageError("PASSWORD"); }
        await this.load();
    }
    lock(): void { if (this.#encrypted) { this.#key = undefined; this.#journal = undefined; } }
    async enableEncryption(passphrase: string): Promise<void> {
        const journal = this.journal;
        let key: VaultKey;
        try { key = await deriveVaultKey(passphrase); } catch { throw new MindStorageError("PASSWORD"); }
        await this.#write(journal, key);
    }
    async disableEncryption(): Promise<void> { await this.#write(this.journal, undefined); }
    /** Permanently removes every Mind entry on this device. The ledger is untouched. */
    async eraseAll(): Promise<void> {
        await new Promise<void>((resolve, reject) => {
            const request = indexedDB.deleteDatabase(this.#name);
            request.onsuccess = () => resolve();
            request.onerror = request.onblocked = () => reject(new MindStorageError("UNAVAILABLE"));
        });
        this.#key = undefined; this.#journal = emptyJournal(); this.#revision = 0; this.#encrypted = false;
    }
}

/** Copies a journal as stored, so an encrypted one stays encrypted. Never replaces an existing journal. */
export async function copyJournal(from: string, to: string): Promise<boolean> {
    const source = await open(from);
    let row: unknown;
    try {
        row = await new Promise((resolve, reject) => {
            const request = source.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
            request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new MindStorageError("UNAVAILABLE"));
        });
    } finally { source.close(); }
    if (parseRow(row) === undefined) return false;
    const target = await open(to);
    try {
        return await new Promise((resolve, reject) => {
            const tx = target.transaction(STORE, "readwrite"), store = tx.objectStore(STORE), current = store.get(KEY);
            let copied = false;
            current.onsuccess = () => { if (current.result === undefined) { store.add(row); copied = true; } };
            tx.oncomplete = () => resolve(copied); tx.onabort = () => reject(new MindStorageError("UNAVAILABLE"));
        });
    } finally { target.close(); }
}
