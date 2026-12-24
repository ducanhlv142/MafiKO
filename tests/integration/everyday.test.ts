import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";
import { FinanceService } from "../../src/application/services/finance-service.js";
import { createBudget, nestedBudgets, summarizeBudget } from "../../src/domain/finance/budget.js";
import type { RecurringRule } from "../../src/domain/finance/recurring";
import { IndexedDbFinanceRepository } from "../../src/infrastructure/indexeddb/finance-repository.js";
import { createBackup } from "../../src/storage/backup.js";
import { openDatabase } from "../../src/storage/database.js";
import { inspectFinanceIntegrity } from "../../src/storage/integrity.js";
import { parseBackup, restoreBackup } from "../../src/storage/restore.js";

let db: IDBDatabase, finance: FinanceService;
const month = TEST_DATE.slice(0, 7), LUNCH = "custom-00000000-0000-4000-8000-00000000000a";
beforeEach(async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    db = await openDatabase(); finance = new FinanceService(new IndexedDbFinanceRepository(db));
    await restoreBackup(db, makeFinanceFixture());
    for (const [id, currency] of [["second", "JPY"], ["dollar", "USD"]] as const) await finance.createAccount({ id, name: id, kind: "cash", currency, openingBalanceMinor: 1000, openingBalanceDate: "2026-11-01" }, TEST_DATE);
    await finance.createTransaction({ id: "lunch", accountId: "second", kind: "expense", categoryId: "food", amountMinor: 40, date: TEST_DATE, note: "Lunch" }, "JPY", TEST_DATE);
});
afterEach(() => { db?.close(); vi.unstubAllGlobals(); });
const entry = async (id: string) => (await createBackup(db)).transactions.find(item => item.id === id)!;

describe("Moving a record to another wallet", () => {
    const change = async (accountId: string, more = {}) => { const current = await entry("lunch"); return finance.updateTransaction(current, { kind: current.kind, categoryId: current.categoryId, amountMinor: current.amountMinor, date: current.date, note: current.note, accountId, ...more }, TEST_DATE); };
    it("changes only the wallet and keeps the ledger consistent", async () => {
        await change("wallet-jpy");
        expect(await entry("lunch")).toMatchObject({ accountId: "wallet-jpy", amountMinor: 40, revision: 2 });
        expect(inspectFinanceIntegrity(await createBackup(db)).ok).toBe(true);
    });
    it("refuses another currency, an unknown wallet, a locked wallet and a date before the wallet existed", async () => {
        await expect(change("dollar")).rejects.toMatchObject({ code: "CURRENCY_MISMATCH" });
        await expect(change("missing")).rejects.toMatchObject({ code: "ACCOUNT_NOT_FOUND" });
        await finance.createAccount({ id: "late", name: "late", kind: "cash", currency: "JPY", openingBalanceMinor: 0, openingBalanceDate: TEST_DATE }, TEST_DATE);
        await expect(change("late", { date: "2026-11-02" })).rejects.toMatchObject({ code: "INVALID_DATE" });
        const late = (await createBackup(db)).accounts.find(item => item.id === "late")!;
        await finance.changeAccount({ type: "account.setStatus", expected: late, status: "frozen" });
        await expect(change("late")).rejects.toMatchObject({ code: "ACCOUNT_LOCKED" });
        expect((await entry("lunch")).accountId).toBe("second");
    });
    it("still corrects a record inside a locked wallet", async () => {
        const second = (await createBackup(db)).accounts.find(item => item.id === "second")!;
        await finance.changeAccount({ type: "account.setStatus", expected: second, status: "frozen" });
        await change("second", { note: "Corrected" });
        expect((await entry("lunch")).note).toBe("Corrected");
    });
});
describe("Budgets with sub-categories", () => {
    beforeEach(async () => {
        const backup = await createBackup(db), at = "2026-11-01T00:00:00.000Z";
        backup.categories.push({ id: LUNCH, name: "Lunch out", kind: "expense", archived: false, parentId: "food", createdAt: at, updatedAt: at, revision: 1 } as typeof backup.categories[number]);
        backup.transactions.push({ id: "out", accountId: "second", kind: "expense", categoryId: LUNCH, amountMinor: 60, date: TEST_DATE, note: "", createdAt: at, updatedAt: at, revision: 1 });
        await restoreBackup(db, backup);
    });
    it("counts them only when asked, and leaves earlier budgets exactly as they were", async () => {
        const { accounts, transactions, categories } = await createBackup(db), before = transactions.filter(item => item.date.startsWith(month) && item.categoryId === "food" && accounts.find(account => account.id === item.accountId)?.currency === "JPY").reduce((sum, item) => sum + item.amountMinor, 0);
        const plain = createBudget(month, "JPY", "food", 1000), wide = createBudget(month, "JPY", "food", 1000, true);
        expect("includeChildren" in plain).toBe(false);
        expect(summarizeBudget(plain, accounts, transactions).spentMinor).toBe(before);
        expect(summarizeBudget(plain, accounts, transactions, categories).spentMinor).toBe(before);
        expect(summarizeBudget(wide, accounts, transactions, categories).spentMinor).toBe(before + 60);
        // Without the tree the answer would be wrong, so there is none.
        expect(() => summarizeBudget(wide, accounts, transactions)).toThrow();
    });
    it("knows which budgets sit inside another, and survives a backup", async () => {
        const wide = createBudget(month, "JPY", "food", 1000, true), inner = createBudget(month, "JPY", LUNCH, 100), other = createBudget(month, "USD", LUNCH, 100);
        const { categories } = await createBackup(db);
        expect([...nestedBudgets([wide, inner, other], categories)]).toEqual([inner.id]);
        expect([...nestedBudgets([{ ...wide, includeChildren: undefined }, inner], categories)]).toEqual([]);
        const existing = (await createBackup(db)).budgets.find(item => item.id === wide.id);
        await finance.saveBudget(wide, existing);
        const backup = await createBackup(db);
        expect(parseBackup(JSON.stringify(backup)).budgets.find(item => item.id === wide.id)!.includeChildren).toBe(true);
        expect(inspectFinanceIntegrity(backup).ok).toBe(true);
    });
});
describe("Posting a bill whose amount varies", () => {
    const rule: RecurringRule = { id: "power", name: "Electricity", accountId: "second", currency: "JPY", kind: "expense", amountMinor: 100, categoryId: "housing", note: "", frequency: "monthly", startDate: TEST_DATE, cursor: 0, paused: false };
    const stored = async () => (await createBackup(db)).recurringRules.find(item => item.id === "power")!;
    it("records this amount, names the bill, and keeps the usual amount for later", async () => {
        await finance.saveRecurring(rule);
        await finance.resolveRecurring(await stored(), TEST_DATE, "post", TEST_DATE, 137);
        const posted = (await createBackup(db)).transactions.find(item => item.id.includes("power"))!;
        expect(posted).toMatchObject({ amountMinor: 137, note: "Electricity" });
        expect(await stored()).toMatchObject({ amountMinor: 100, cursor: 1 });
    });
    it("refuses an amount that is not positive and changes nothing", async () => {
        await finance.saveRecurring(rule);
        for (const amount of [0, -5, 1.5]) await expect(finance.resolveRecurring(await stored(), TEST_DATE, "post", TEST_DATE, amount)).rejects.toThrow();
        expect((await stored()).cursor).toBe(0);
    });
});

describe("Saving and taking back one import", () => {
    const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ id: "row-" + index, accountId: "second", kind: "expense" as const, categoryId: "food", amountMinor: 5 + index, date: TEST_DATE, note: "Row " + index }));
    const imported = async () => (await createBackup(db)).transactions.filter(item => item.id.startsWith("row-"));
    it("saves every row with its history, and removes all of them in one step", async () => {
        await finance.createTransactions(rows(30), "JPY", TEST_DATE);
        const saved = await imported(); expect(saved).toHaveLength(30); expect(inspectFinanceIntegrity(await createBackup(db)).ok).toBe(true);
        expect((await createBackup(db)).recordHistory.filter(item => item.recordId.startsWith("row-"))).toHaveLength(30);
        await finance.deleteTransactions(saved); expect(await imported()).toHaveLength(0);
        const backup = await createBackup(db); expect(inspectFinanceIntegrity(backup).ok).toBe(true); expect(() => parseBackup(JSON.stringify(backup))).not.toThrow();
    });
    it("saves nothing when one row is wrong, the list is empty or too long", async () => {
        const [first, ...rest] = rows(5);
        for (const bad of [{ ...first, date: "2020-01-01" }, { ...first, categoryId: "missing" }, { ...first, amountMinor: 0 }, { ...first, id: "row-1" }, { ...first, accountId: "missing" }])
            await expect(finance.createTransactions([...rest, bad], "JPY", TEST_DATE)).rejects.toThrow();
        await expect(finance.createTransactions([], "JPY", TEST_DATE)).rejects.toThrow(); await expect(finance.createTransactions(rows(5_001), "JPY", TEST_DATE)).rejects.toThrow();
        await expect(finance.createTransactions(rows(2), "USD", TEST_DATE)).rejects.toMatchObject({ code: "CURRENCY_MISMATCH" });
        expect(await imported()).toHaveLength(0);
    });
    it("takes nothing back once a row was edited, deleted or refunded", async () => {
        await finance.createTransactions(rows(3), "JPY", TEST_DATE); const saved = await imported(), current = saved[1];
        await finance.updateTransaction(current, { kind: "expense", categoryId: "food", amountMinor: 99, date: current.date, note: "Edited" }, TEST_DATE);
        await expect(finance.deleteTransactions(saved)).rejects.toThrow("đã thay đổi"); expect(await imported()).toHaveLength(3);
        const now = await imported(); await finance.deleteTransaction(now[0]); await expect(finance.deleteTransactions(now)).rejects.toThrow("không còn"); expect(await imported()).toHaveLength(2);
    });
});
