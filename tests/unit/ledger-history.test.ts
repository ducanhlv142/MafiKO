import { describe, expect, it } from "vitest";
import { makeFinanceFixture } from "../fixtures/finance.fixture";
import { cashFor, filterHistory, historyRows, historyTotals, recentNotes } from "../../src/presentation/ledger/history-rows.js";
import type { HistoryFilter, HistoryRow } from "../../src/presentation/ledger/history-rows";
import { recordChanges, recordTitle } from "../../src/presentation/ledger/record-words.js";
import { createLedgerView } from "../../src/domain/finance/ledger-view.js";
import { categoryGroups } from "../../src/presentation/categories/category-choices.js";
import type { CategoryRecord } from "../../src/domain/finance/category-catalog";
import type { Transaction } from "../../src/domain/finance/transaction";

const none: HistoryFilter = { wallet: "", type: "", month: "", query: "" }, text = (row: HistoryRow) => row.note + " " + row.date;
const tx = (id: string, more: Partial<Transaction> = {}) => ({ id, accountId: "wallet-jpy", kind: "expense", categoryId: "food", amountMinor: 100, date: "2026-11-10", note: "Phở bò", ...more }) as Transaction;
const source = (transactions: Transaction[]) => ({ ...makeFinanceFixture(), transactions, transfers: [], loans: [], loanPayments: [], savingsPlans: [], savingsMovements: [] });

describe("Ledger history", () => {
    it("lists every record that moved money; the signed rows add up to each wallet's balance", () => {
        const fixture = makeFinanceFixture(), rows = historyRows(fixture), view = createLedgerView(fixture);
        expect(rows).toHaveLength(fixture.transactions.length + fixture.transfers.length + fixture.loans.length + fixture.loanPayments.length + fixture.savingsPlans.length + fixture.savingsMovements.length);
        for (const account of fixture.accounts) {
            const moved = rows.filter(row => row.accountIds.includes(account.id)).reduce((sum, row) => sum + cashFor(row, account.id)!, 0);
            const balance = view.getAccountBalance(account.id);
            expect(account.kind === "credit_card" ? account.openingBalanceMinor - moved : account.openingBalanceMinor + moved, account.id).toBe(balance);
        }
    });
    it("orders by day, then by when each record was entered", () => {
        const rows = historyRows(source([tx("a", { createdAt: "2026-11-10T01:00:00.000Z" }), tx("b", { date: "2026-11-11" }), tx("c", { createdAt: "2026-11-10T09:00:00.000Z" })]));
        expect(rows.map(row => row.id)).toEqual(["b", "c", "a"]);
    });
    it("combines filters and searches words in any order without accents", () => {
        const rows = historyRows(source([tx("a"), tx("b", { note: "Bò kho", date: "2026-12-01" }), tx("c", { kind: "income", categoryId: "salary", note: "Lương" }), tx("d", { categoryId: undefined })]));
        const ids = (filter: Partial<HistoryFilter>) => filterHistory(rows, { ...none, ...filter }, text).map(row => row.id).sort();
        expect(ids({ query: "bo PHO" })).toEqual(["a", "d"]);
        expect(ids({ type: "income" })).toEqual(["c"]);
        expect(ids({ month: "2026-12" })).toEqual(["b"]);
        expect(ids({ categories: new Set([""]) })).toEqual(["d"]);
        expect(ids({ categories: new Set(["food"]), query: "kho" })).toEqual(["b"]);
        expect(ids({ wallet: "other" })).toEqual([]);
    });
    it("a transfer has a direction only when one wallet is looked at", () => {
        const [row] = historyRows({ ...source([]), transfers: [{ id: "t", fromAccountId: "x", toAccountId: "y", currency: "VND", amountMinor: 50, date: "2026-11-10", note: "" }] });
        expect([cashFor(row, "x"), cashFor(row, "y"), cashFor(row, "")]).toEqual([-50, 50, undefined]);
        expect(historyTotals([row])).toEqual([]);
    });
    it("totals net refunds and count only the matching part of a split record", () => {
        const split = tx("s", { categoryId: undefined, amountMinor: 300, allocations: [{ categoryId: "food", amountMinor: 200 }, { categoryId: "transport", amountMinor: 100 }] });
        const rows = historyRows(source([split, tx("e", { amountMinor: 500 }), tx("r", { refundOfId: "e", amountMinor: 120 }), tx("i", { kind: "income", categoryId: "salary", amountMinor: 900 })]));
        expect(historyTotals(rows)).toEqual([{ currency: "JPY", incomeMinor: 900, expenseMinor: 680 }]);
        const food = new Set(["food"]);
        expect(historyTotals(filterHistory(rows, { ...none, categories: food }, text), food)).toEqual([{ currency: "JPY", incomeMinor: 0, expenseMinor: 580 }]);
    });
    it("remembers notes with the category they had last", () => {
        const notes = recentNotes([tx("1", { note: "phở bò", categoryId: "shopping", date: "2026-11-01" }), tx("2"), tx("3", { note: "Xăng", categoryId: undefined, date: "2026-11-12" }), tx("4", { note: "Xăng", categoryId: "transport" }), tx("5", { note: " " }), tx("6", { kind: "income", note: "Lương" })], "expense");
        expect(notes).toEqual([{ note: "Xăng", categoryId: "transport" }, { note: "Phở bò", categoryId: "food" }]);
    });
});
describe("History in plain words", () => {
    const fixture = makeFinanceFixture(), names = { accounts: new Map(fixture.accounts.map(item => [item.id, item])), categories: new Map(fixture.categories.map(item => [item.id, item])) };
    it("names a record and says only what changed", () => {
        const before = tx("a", { revision: 1, createdAt: "2026-11-10T01:00:00.000Z", updatedAt: "2026-11-10T01:00:00.000Z" }), after = { ...before, amountMinor: 250, categoryId: undefined, revision: 2 };
        expect(recordTitle("transactions", before, names, "vi")).toMatch(/^Giao dịch · Phở bò · .*100.* · 10\/11\/2026$/);
        const changes = recordChanges({ before, after }, names, "vi");
        expect(changes.map(change => change.label)).toEqual(["Số tiền", "Danh mục"]);
        expect(changes[1].after).toBe("—");
    });
    it("has a title for every record in the ledger, in both languages", () => {
        const stores = { accounts: fixture.accounts, transactions: fixture.transactions, transfers: fixture.transfers, budgets: fixture.budgets, loans: fixture.loans, loanPayments: fixture.loanPayments, savingsPlans: fixture.savingsPlans, savingsMovements: fixture.savingsMovements, categories: fixture.categories };
        for (const [store, rows] of Object.entries(stores)) for (const row of rows) for (const language of ["vi", "en"] as const) {
            const title = recordTitle(store as keyof typeof stores, row, names, language);
            expect(title, store).not.toMatch(/undefined|NaN|\[object/); expect(title.length).toBeGreaterThan(3);
        }
    });
});
describe("Spending by main category", () => {
    const record = (id: string, name: string, parentId?: string) => ({ id, name, kind: "expense", archived: false, ...(parentId ? { parentId } : {}) }) as unknown as CategoryRecord;
    it("adds sub-categories up and keeps the total", () => {
        const amounts = [{ categoryId: "lunch", amountMinor: 70 }, { categoryId: "food", amountMinor: 20 }, { categoryId: "home", amountMinor: 50 }, { amountMinor: 5 }, { categoryId: "deep", amountMinor: 3 }];
        const groups = categoryGroups(amounts, [record("food", "Ăn uống"), record("lunch", "Ăn trưa", "food"), record("deep", "Phở", "lunch"), record("home", "Nhà ở")]);
        expect(groups.map(group => [group.name, group.totalMinor, group.parts.map(part => part.name)])).toEqual([["Ăn uống", 93, ["Ăn trưa", "Ăn uống", "Ăn trưa / Phở"]], ["Nhà ở", 50, []], [undefined, 5, []]]);
        expect(groups.reduce((sum, group) => sum + group.totalMinor, 0)).toBe(148);
    });
});
