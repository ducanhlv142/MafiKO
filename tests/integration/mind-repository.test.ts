import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { addCheckIn, addReflection, emptyJournal } from "../../src/domain/mind/journal.js";
import type { MindJournal } from "../../src/domain/mind/journal";
import { MIND_DATABASE, MindRepository } from "../../src/infrastructure/indexeddb/mind-repository.js";
import { createBackup } from "../../src/storage/backup.js";
import { openDatabase, DATABASE_NAME, DATABASE_VERSION } from "../../src/storage/database.js";

const text = "điều riêng tư của tôi", passphrase = "synthetic journal passphrase";
const write = (id: string) => (journal: MindJournal) => addReflection(journal, { text }, { id, at: "2026-12-01T00:00:00.000Z" });
async function raw(change?: (row: Record<string, unknown>) => void): Promise<Record<string, unknown>> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(MIND_DATABASE); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction("journal", "readwrite"), store = tx.objectStore("journal"), request = store.get("current");
            request.onsuccess = () => { if (change) { change(request.result); store.put(request.result); } };
            tx.oncomplete = () => resolve(request.result); tx.onabort = () => reject(tx.error);
        });
    } finally { db.close(); }
}
beforeEach(async () => { await new MindRepository().eraseAll(); });

describe("Mind storage", () => {
    it("starts empty, persists and reloads", async () => {
        const first = new MindRepository(); expect(await first.load()).toBe("empty"); await first.change(write("r1"));
        const second = new MindRepository(); expect(await second.load()).toBe("plain"); expect(second.journal.reflections[0].text).toBe(text);
    });
    it("lives apart from the ledger: schema, data and backups do not change", async () => {
        const db = await openDatabase();
        try {
            const before = { ...await createBackup(db), exportedAt: "" };
            const mind = new MindRepository(); await mind.load(); await mind.change(write("r1"));
            const after = { ...await createBackup(db), exportedAt: "" };
            expect(after).toEqual(before); expect(JSON.stringify(after)).not.toContain(text);
            expect([DATABASE_NAME, DATABASE_VERSION, db.version]).toEqual(["mafiko", 11, 11]); expect(MIND_DATABASE).not.toBe(DATABASE_NAME);
            await mind.eraseAll(); expect({ ...await createBackup(db), exportedAt: "" }).toEqual(before);
        } finally { db.close(); }
    });
    it("refuses to overwrite another window's change, then allows a retry", async () => {
        const a = new MindRepository(), b = new MindRepository(); await a.load(); await b.load(); await a.change(write("r1"));
        await expect(b.change(write("r2"))).rejects.toMatchObject({ code: "CONFLICT" });
        await b.change(write("r2")); await a.load(); expect(a.journal.reflections.map(entry => entry.id)).toEqual(["r1", "r2"]);
    });
    it("encrypts at rest and needs the passphrase in each new session", async () => {
        const mind = new MindRepository(); await mind.load(); await mind.change(write("r1"));
        await expect(mind.enableEncryption("short")).rejects.toMatchObject({ code: "PASSWORD" }); expect(mind.encrypted).toBe(false);
        await mind.enableEncryption(passphrase); await mind.change(write("r2"));
        expect(JSON.stringify(await raw())).not.toContain("riêng tư");
        const next = new MindRepository(); expect(await next.load()).toBe("locked"); expect(() => next.journal).toThrow(); await expect(next.change(write("r3"))).rejects.toMatchObject({ code: "LOCKED" });
        await expect(next.unlock("an incorrect passphrase")).rejects.toMatchObject({ code: "PASSWORD" }); expect(next.available).toBe(false);
        await next.unlock(passphrase); expect(next.journal.reflections).toHaveLength(2);
        next.lock(); expect(next.available).toBe(false); await next.unlock(passphrase); await next.disableEncryption();
        expect(String((await raw()).payload)).toContain("riêng tư");
    }, 30000);
    it("detects a replayed or altered ciphertext and never resets the journal", async () => {
        const mind = new MindRepository(); await mind.load(); await mind.change(write("r1")); await mind.enableEncryption(passphrase);
        const old = await raw(); await mind.change(write("r2"));
        await raw(row => { row.payload = old.payload; row.vault = old.vault; });
        const next = new MindRepository(); await next.load(); await expect(next.unlock(passphrase)).rejects.toMatchObject({ code: "PASSWORD" });
        expect((await raw()).revision).toBe(3);
    }, 30000);
    it("reports damage instead of treating it as an empty journal", async () => {
        const mind = new MindRepository(); await mind.load(); await mind.change(journal => addCheckIn(journal, { phase: "general", emotion: "calm", note: "" }, { id: "c", at: "2026-12-01T00:00:00.000Z" }));
        await raw(row => { row.payload = "{\"formatVersion\":1}"; });
        const next = new MindRepository(); await expect(next.load()).rejects.toMatchObject({ code: "CORRUPT" }); expect(next.available).toBe(false);
        await expect(next.change(() => emptyJournal())).rejects.toThrow(); expect((await raw()).payload).toBe("{\"formatVersion\":1}");
    });
});
