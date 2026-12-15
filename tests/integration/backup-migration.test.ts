import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { makeFinanceFixture } from "../fixtures/finance.fixture";
import { migrateBackup } from "../../src/storage/backup-migration.js";
import { parseBackup, parseBackupWithMetadata, restoreBackup } from "../../src/storage/restore.js";
import { createBackup, FINANCE_STORES } from "../../src/storage/backup.js";
import { openDatabase } from "../../src/storage/database.js";
import { buildFinanceOverview } from "../../src/domain/finance/finance-overview.js";

let db: IDBDatabase | undefined;
beforeEach(() => { vi.stubGlobal("indexedDB", new IDBFactory()); });
afterEach(() => { db?.close(); db = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function legacy(version: number) {
    const fixture = makeFinanceFixture();
    return {
        app: fixture.app, exportedAt: fixture.exportedAt, formatVersion: version,
        accounts: fixture.accounts, transactions: fixture.transactions, transfers: fixture.transfers,
        ...(version >= 2 ? { budgets: fixture.budgets } : {}),
        ...(version >= 3 ? { loans: fixture.loans, loanPayments: fixture.loanPayments } : {}),
        ...(version >= 4 ? { savingsPlans: fixture.savingsPlans, savingsMovements: fixture.savingsMovements } : {}),
        ...(version >= 5 ? { categories: fixture.categories } : {}),
        ...(version >= 6 ? { recordHistory: fixture.recordHistory } : {}),
        ...(version >= 7 ? { goals: fixture.goals } : {}),
        ...(version >= 8 ? { recurringRules: fixture.recurringRules } : {}),
    };
}

describe("Versioned backup migration", () => {
    it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])("migrates v%i without changing input or existing records", version => {
        const input = legacy(version);
        const before = JSON.stringify(input);
        const migrated = migrateBackup(input);
        const parsed = parseBackupWithMetadata(before);
        expect(migrated.sourceVersion).toBe(version);
        expect(parsed.sourceVersion).toBe(version);
        expect(parsed.backup.formatVersion).toBe(9);
        expect(JSON.stringify(input)).toBe(before);
        for (const name of FINANCE_STORES) {
            const original = input[name as keyof typeof input];
            if (Array.isArray(original)) expect(parsed.backup[name]).toEqual(original);
        }
        expect(parsed.backup.categories).toHaveLength(11);
        expect(parseBackup(JSON.stringify(parsed.backup))).toEqual(parsed.backup);
    });

    it("accepts UTF-8 BOM and rejects malformed JSON", () => {
        expect(parseBackup("\uFEFF" + JSON.stringify(legacy(1))).formatVersion).toBe(9);
        expect(() => parseBackup("{")).toThrow();
    });

    it("rejects future or malformed format versions", () => {
        for (const version of [0, 10, 1.5, "9", null, undefined]) {
            expect(() => parseBackup(JSON.stringify({ ...legacy(5), formatVersion: version }))).toThrow();
        }
    });

    it("rejects missing stores required by the declared version", () => {
        expect(() => parseBackup(JSON.stringify({ ...legacy(3), loans: undefined }))).toThrow();
        expect(() => parseBackup(JSON.stringify({ ...legacy(5), categories: undefined }))).toThrow();
    });

    it("never discards nonempty newer stores under an old version", () => {
        const fixture = makeFinanceFixture();
        expect(() => parseBackup(JSON.stringify({ ...legacy(1), budgets: fixture.budgets }))).toThrow();
        expect(() => parseBackup(JSON.stringify({ ...legacy(4), categories: fixture.categories }))).toThrow();
        expect(parseBackup(JSON.stringify({ ...legacy(1), budgets: [] })).budgets).toEqual([]);
    });

    it("normalizes unknown top-level metadata without changing stored records", () => {
        const parsed = parseBackup(JSON.stringify({ ...legacy(5), unknownMetadata: { foo: 1 } }));
        expect(parsed).not.toHaveProperty("unknownMetadata");
        expect(parsed.transactions).toEqual(makeFinanceFixture().transactions);
    });
});

describe("Validated atomic backup restore", () => {
    it("rejects direct invalid restores before opening a write transaction", async () => {
        db = await openDatabase();
        const original = makeFinanceFixture();
        await restoreBackup(db, original);
        const spy = vi.spyOn(db, "transaction");
        const invalid = makeFinanceFixture();
        invalid.transactions[0].accountId = "missing";
        await expect(restoreBackup(db, invalid)).rejects.toThrow();
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
        expect((await createBackup(db)).transactions).toEqual(original.transactions);
    });

    it("rolls back a database write failure after clearing starts", async () => {
        db = await openDatabase();
        const original = makeFinanceFixture();
        await restoreBackup(db, original);
        const next = makeFinanceFixture();
        next.accounts[0].name = "Changed";
        const spy = vi.spyOn(IDBObjectStore.prototype, "add").mockImplementationOnce(() => {
            throw new Error("Injected write failure");
        });
        await expect(restoreBackup(db, next)).rejects.toThrow("Injected write failure");
        spy.mockRestore();
        const current = await createBackup(db);
        for (const name of FINANCE_STORES) expect(current[name]).toEqual(original[name]);
    });

    it("prevents a stale preview from overwriting a newer ledger", async () => {
        db = await openDatabase();
        const original = makeFinanceFixture();
        await restoreBackup(db, original);
        const expected = await createBackup(db);
        const changed = makeFinanceFixture();
        changed.accounts[0].name = "Other tab";
        const other = await openDatabase();
        try {
            await restoreBackup(other, changed);
            await expect(restoreBackup(db, original, expected)).rejects.toMatchObject({ code: "RECORD_CONFLICT" });
        } finally {
            other.close();
        }
        expect((await createBackup(db)).accounts).toEqual(changed.accounts);
    });

    it("restores a matching preview and preserves net worth", async () => {
        db = await openDatabase();
        const expected = await createBackup(db);
        const migrated = parseBackup(JSON.stringify(legacy(4)));
        await restoreBackup(db, migrated, expected);
        const current = await createBackup(db);
        for (const name of FINANCE_STORES) expect(current[name]).toEqual(makeFinanceFixture()[name]);
        expect(buildFinanceOverview(current).currencyTotals[0].netWorthMinor).toBe(-5852);
    });

    it("captures input before the asynchronous transaction can observe mutations", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const pending = restoreBackup(db, fixture);
        fixture.transactions[0].amountMinor = 999;
        await pending;
        expect((await createBackup(db)).transactions[0].amountMinor).toBe(652);
    });
});
