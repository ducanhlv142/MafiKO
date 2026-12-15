import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";
import { FinanceService } from "../../src/application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../../src/infrastructure/indexeddb/finance-repository.js";
import { openDatabase } from "../../src/storage/database.js";
import { createBackup, FINANCE_STORES } from "../../src/storage/backup.js";
import { parseBackup, restoreBackup } from "../../src/storage/restore.js";
import { recoverDeletedRecord } from "../../src/storage/recover-record.js";
import { recoverableHistory } from "../../src/storage/record-history.js";
import { buildFinanceOverview } from "../../src/domain/finance/finance-overview.js";
import { analyzeImportIdentity } from "../../src/storage/csv-identity.js";
import { createLedgerCsv } from "../../src/storage/export-csv.js";
import { prepareCsvImport } from "../../src/storage/import-csv.js";

let db: IDBDatabase | undefined;
beforeEach(() => { vi.stubGlobal("indexedDB", new IDBFactory()); });
afterEach(() => { db?.close(); db = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Atomic history and recoverable deletion", () => {
    it("upgrades v7 without rewriting existing business records", async () => {
        const old = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open("mafiko", 7);
            req.onupgradeneeded = () => {
                for (const store of FINANCE_STORES) {
                    const s = req.result.createObjectStore(store, { keyPath: "id" });
                    for (const value of makeFinanceFixture()[store]) s.add(value);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        old.close();
        db = await openDatabase();
        expect(db.version).toBe(10);
        const backup = await createBackup(db);
        expect(backup.recordHistory).toEqual([]);
        expect(backup.accounts).toEqual(makeFinanceFixture().accounts);
    });

    it("records create and update with stable before and after values", async () => {
        db = await openDatabase();
        await restoreBackup(db, makeFinanceFixture());
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        const original = (await finance.getFinanceSnapshot()).transactions[0];
        const entry = { ...original, id: "new-expense" };
        await finance.createTransaction(entry, "JPY", TEST_DATE);
        const created = (await finance.getFinanceSnapshot()).transactions.find(t => t.id === entry.id)!;
        await finance.changeCategory(created, "shopping");
        const backup = await createBackup(db);
        expect(backup.recordHistory.map(e => e.operation)).toEqual(["create", "update"]);
        expect(backup.recordHistory[0].before).toBeNull();
        expect(backup.recordHistory[1].before).toEqual(created);
        expect(backup.recordHistory[1].after).toMatchObject({ categoryId: "shopping", revision: 2 });
        expect(backup.recordHistory[1].sequence).toBeGreaterThan(backup.recordHistory[0].sequence);
        expect(parseBackup(JSON.stringify(backup))).toEqual(backup);
    });

    it("removes deleted entries from balances, blocks stable replay and recovers atomically", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        await restoreBackup(db, fixture);
        await finance.deleteTransaction(fixture.transactions[0]);
        const deleted = await createBackup(db);
        expect(deleted.transactions).toHaveLength(1);
        expect(buildFinanceOverview(deleted).currencyTotals[0].netWorthMinor).toBe(-5200);
        const event = recoverableHistory(deleted.recordHistory)[0];
        expect(event.before).toEqual(fixture.transactions[0]);
        const parsed = prepareCsvImport(createLedgerCsv(fixture), deleted.accounts, deleted.categories);
        expect(analyzeImportIdentity(parsed.rows, deleted).conflicts.size).toBe(1);
        await recoverDeletedRecord(db, event.id, deleted);
        const recovered = await createBackup(db);
        expect(buildFinanceOverview(recovered).currencyTotals[0].netWorthMinor).toBe(-5852);
        expect(recoverableHistory(recovered.recordHistory)).toEqual([]);
        expect(recovered.recordHistory.at(-1)?.operation).toBe("recover");
        expect(recovered.transactions.find(t => t.id === event.recordId)).toMatchObject({ amountMinor: 652, revision: 1 });
        await expect(recoverDeletedRecord(db, event.id, recovered)).rejects.toThrow();
    });

    it("rolls back business updates if writing history fails", async () => {
        db = await openDatabase();
        await restoreBackup(db, makeFinanceFixture());
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        const before = await createBackup(db);
        const originalAdd = IDBObjectStore.prototype.add;
        vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (this: typeof IDBObjectStore.prototype, ...args: Parameters<typeof IDBObjectStore.prototype.add>) {
            if (this.name === "recordHistory") throw new Error("Injected history failure");
            return originalAdd.apply(this, args);
        });
        await expect(finance.changeCategory(before.transactions[0], "shopping")).rejects.toThrow();
        vi.restoreAllMocks();
        const after = await createBackup(db);
        expect(after.transactions).toEqual(before.transactions);
        expect(after.recordHistory).toEqual([]);
    });

    it("rejects a stale recovery preview", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        await restoreBackup(db, fixture);
        await finance.deleteTransaction(fixture.transactions[0]);
        const snapshot = await createBackup(db);
        await finance.changeCategory(fixture.transactions[1], "shopping");
        await expect(recoverDeletedRecord(db, snapshot.recordHistory[0].id, snapshot)).rejects.toMatchObject({ code: "RECORD_CONFLICT" });
        expect((await createBackup(db)).transactions).toHaveLength(1);
    });

    it("includes history in backup and rejects malformed entries", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        await restoreBackup(db, fixture);
        await finance.deleteTransaction(fixture.transactions[0]);
        const snapshot = await createBackup(db);
        const parsed = parseBackup(JSON.stringify(snapshot));
        expect(parsed.recordHistory).toEqual(snapshot.recordHistory);
        await restoreBackup(db, parsed);
        expect((await createBackup(db)).recordHistory).toEqual(snapshot.recordHistory);
        parsed.recordHistory[0].recordId = "wrong";
        expect(() => parseBackup(JSON.stringify(parsed))).toThrow();
    });
});
