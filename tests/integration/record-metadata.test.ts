import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";
import type { FinanceBackup } from "../../src/storage/backup";
import { createBackup, FINANCE_STORES } from "../../src/storage/backup.js";
import { parseBackup, restoreBackup } from "../../src/storage/restore.js";
import { openDatabase } from "../../src/storage/database.js";
import { buildFinanceOverview } from "../../src/domain/finance/finance-overview.js";
import { FinanceService } from "../../src/application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../../src/infrastructure/indexeddb/finance-repository.js";

const FIRST = "2026-11-26T08:00:00.000Z";
const LATER = "2026-12-15T03:53:00.123Z";
let db: IDBDatabase | undefined;

beforeEach(() => { vi.stubGlobal("indexedDB", new IDBFactory()); });
afterEach(() => { db?.close(); db = undefined; vi.unstubAllGlobals(); });

function fixtureWithTransfer(): FinanceBackup {
    const fixture = makeFinanceFixture();
    fixture.accounts.push({ ...fixture.accounts[0], id: "bank-jpy", kind: "bank", openingBalanceMinor: 0 });
    fixture.transfers.push({
        id: "transfer-1", fromAccountId: "wallet-jpy", toAccountId: "bank-jpy",
        currency: "JPY", amountMinor: 100, date: TEST_DATE, note: "",
    });
    return fixture;
}

function withMetadata(): FinanceBackup {
    const fixture = fixtureWithTransfer();
    for (const store of FINANCE_STORES) {
        for (const record of fixture[store]) {
            Object.assign(record, { createdAt: FIRST, updatedAt: LATER });
        }
    }
    return fixture;
}

describe("Metadata persistence compatibility", () => {
    it("round-trips timestamps in all nine stores without changing financial totals", async () => {
        db = await openDatabase();
        const original = fixtureWithTransfer();
        const fixture = withMetadata();
        const parsed = parseBackup(JSON.stringify(fixture));
        await restoreBackup(db, parsed);
        const backup = await createBackup(db);
        for (const name of FINANCE_STORES) {
            const sorted = [...fixture[name]].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
            expect(backup[name]).toEqual(sorted);
        }
        expect(buildFinanceOverview(backup).currencyTotals).toEqual(buildFinanceOverview(original).currencyTotals);
        expect(backup.formatVersion).toBe(9);
        expect(db.version).toBe(11);
    });

    it("does not invent metadata when restoring older backups", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        await restoreBackup(db, parseBackup(JSON.stringify(fixture)));
        const backup = await createBackup(db);
        for (const name of FINANCE_STORES) {
            for (const record of backup[name]) {
                expect(record).not.toHaveProperty("createdAt");
                expect(record).not.toHaveProperty("updatedAt");
            }
        }
    });

    it.each(FINANCE_STORES)("rejects invalid metadata in %s", name => {
        const fixture = fixtureWithTransfer();
        Object.assign(fixture[name][0], { createdAt: LATER, updatedAt: FIRST });
        expect(() => parseBackup(JSON.stringify(fixture))).toThrow();
    });

    it("retains known metadata on category, budget and loan replacements", async () => {
        db = await openDatabase();
        await restoreBackup(db, withMetadata());
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        const before = await finance.getFinanceSnapshot();
        const food = before.categories.find(c => c.id === "food")!;
        await finance.updateCategory(food, { name: "Ẩm thực" });

        const budget = before.budgets[0];
        await finance.saveBudget({
            id: budget.id, month: budget.month, currency: budget.currency,
            categoryId: budget.categoryId, limitMinor: 6000,
        }, budget);

        const loan = before.loans.find(l => l.id === "loan-borrowed")!;
        await finance.mutateDebt(loan, {
            kind: "updateLoan",
            next: {
                id: loan.id, direction: loan.direction, accountId: loan.accountId,
                currency: loan.currency, principalMinor: loan.principalMinor,
                startDate: loan.startDate, dueDate: loan.dueDate, annualRateBps: loan.annualRateBps,
                counterparty: "Updated lender", note: loan.note,
            },
        }, TEST_DATE);
        const after = await finance.getFinanceSnapshot();
        for (const record of [
            after.categories.find(c => c.id === "food"),
            after.budgets[0],
            after.loans.find(l => l.id === loan.id),
        ]) {
            expect(record).toMatchObject({ createdAt: FIRST, updatedAt: expect.any(String), revision: 1 });
            expect(record!.updatedAt! >= LATER).toBe(true);
        }
    });
});

describe("Automatic write metadata", () => {
    it("records creation and rejects an ABA update at the same wall-clock time", async () => {
        db = await openDatabase();
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        await restoreBackup(db, makeFinanceFixture());
        const account = (await finance.listAccounts())[0];
        const entry = { id: "new-tx", accountId: account.id, kind: "expense" as const,
            amountMinor: 100, date: TEST_DATE, note: "original", categoryId: "food" };
        await finance.createTransaction(entry, account.currency, TEST_DATE);
        const get = async () => (await finance.getFinanceSnapshot()).transactions.find(t => t.id === entry.id)!;
        const initial = await get();
        expect(initial).toMatchObject({ ...entry, createdAt: expect.any(String), updatedAt: expect.any(String), revision: 1 });
        expect(initial.createdAt).toBe(initial.updatedAt);
        await finance.updateTransaction(initial, { ...entry, note: "changed" }, TEST_DATE);
        const changed = await get();
        await finance.updateTransaction(changed, entry, TEST_DATE);
        const reverted = await get();
        expect(reverted).toMatchObject({ ...entry, createdAt: initial.createdAt, revision: 3 });
        await expect(finance.updateTransaction(initial, entry, TEST_DATE)).rejects.toMatchObject({ code: "RECORD_CONFLICT" });
        expect(await get()).toEqual(reverted);
    });
    it("does not invent createdAt on the first legacy mutation", async () => {
        db = await openDatabase();
        await restoreBackup(db, makeFinanceFixture());
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        const old = (await finance.getFinanceSnapshot()).transactions[0];
        await finance.changeCategory(old, "shopping");
        const changed = (await finance.getFinanceSnapshot()).transactions.find(t => t.id === old.id)!;
        expect(changed).not.toHaveProperty("createdAt");
        expect(changed).toMatchObject({ revision: 1, updatedAt: expect.any(String) });
    });
});
