import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import ExcelJS from "exceljs";
import type { Account } from "../../src/domain/finance/account";
import type { FinanceBackup } from "../../src/storage/backup";
import type { SupportedCurrencyCode } from "../../src/domain/finance/currency";
import { listSupportedCurrencies, getCurrencyDecimals } from "../../src/domain/finance/currency.js";
import { minorToDecimalString } from "../../src/domain/finance/money.js";
import { parseMoneyInput } from "../../src/presentation/shared/money-input.js";
import { createTransfer } from "../../src/domain/finance/transfer.js";
import { createBudget, summarizeBudget } from "../../src/domain/finance/budget.js";
import { summarizeLoan } from "../../src/domain/finance/debt.js";
import { summarizeMonth } from "../../src/domain/finance/monthly-summary.js";
import { buildFinanceOverview } from "../../src/domain/finance/finance-overview.js";
import { createLedgerView } from "../../src/domain/finance/ledger-view.js";
import { FinanceService } from "../../src/application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../../src/infrastructure/indexeddb/finance-repository.js";
import { openDatabase } from "../../src/storage/database.js";
import { createBackup, FINANCE_STORES } from "../../src/storage/backup.js";
import { parseBackup, restoreBackup } from "../../src/storage/restore.js";
import { createLedgerCsv } from "../../src/storage/export-csv.js";
import { prepareCsvImport } from "../../src/storage/import-csv.js";
import { analyzeImportIdentity } from "../../src/storage/csv-identity.js";
import { commitCsvImport } from "../../src/storage/commit-csv.js";
import { commitExcelImport } from "../../src/storage/commit-excel.js";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";

let db: IDBDatabase | undefined;
beforeEach(() => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("ExcelJS", ExcelJS);
});
afterEach(() => {
    db?.close();
    db = undefined;
    vi.unstubAllGlobals();
});

function account(id: string, currency: SupportedCurrencyCode, openingBalanceMinor: number): Account {
    return { id, name: id, kind: "cash", currency, openingBalanceMinor, openingBalanceDate: TEST_DATE };
}

// Preserve every reference while constructing independent ledgers in different currencies.
function mixedFixture(): FinanceBackup {
    const target = makeFinanceFixture();
    target.accounts = [];
    target.transactions = [];
    target.transfers = [];
    target.budgets = [];
    target.loans = [];
    target.loanPayments = [];
    target.savingsPlans = [];
    target.savingsMovements = [];
    for (const currency of ["VND", "JPY", "USD", "EUR", "KWD"] as const) {
        const fixture = makeFinanceFixture();
        const id = (value: string) => currency + "-" + value;
        target.accounts.push(...fixture.accounts.map(a => ({ ...a, id: id(a.id), currency })));
        target.transactions.push(...fixture.transactions.map(t => ({ ...t, id: id(t.id), accountId: id(t.accountId) })));
        target.budgets.push(...fixture.budgets.map(b => createBudget(b.month, currency, b.categoryId, b.limitMinor)));
        target.loans.push(...fixture.loans.map(l => ({ ...l, id: id(l.id), accountId: id(l.accountId), currency })));
        target.loanPayments.push(...fixture.loanPayments.map(p => ({ ...p, id: id(p.id), loanId: id(p.loanId), accountId: id(p.accountId) })));
        target.savingsPlans.push(...fixture.savingsPlans.map(s => ({ ...s, id: id(s.id), accountId: id(s.accountId), currency })));
        target.savingsMovements.push(...fixture.savingsMovements.map(m => ({ ...m, id: id(m.id), savingsId: id(m.savingsId), accountId: id(m.accountId) })));
        const wallet = target.accounts.find(a => a.id === id("wallet-jpy"))!;
        const bank = account(id("bank"), currency, 0);
        target.accounts.push(bank);
        target.transfers.push({
            ...createTransfer(wallet, bank, 123, TEST_DATE, "Internal transfer"),
            id: id("transfer"),
        });
    }
    return target;
}

describe("Activated multi-currency pipeline", () => {
    it.each(listSupportedCurrencies())("writes and reports exact minor units for %s", async currency => {
        db = await openDatabase();
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        const from = account("wallet", currency, 10000);
        const to = account("bank", currency, 0);
        await finance.createAccount(from, TEST_DATE);
        await finance.createAccount(to, TEST_DATE);

        const input = minorToDecimalString(1999, currency);
        const amountMinor = parseMoneyInput(input, currency);
        expect(amountMinor).toBe(1999);
        expect(input.includes(".") ? input.split(".")[1].length : 0).toBe(getCurrencyDecimals(currency));

        await finance.createTransaction({
            id: "expense", accountId: from.id, kind: "expense", categoryId: "food",
            amountMinor, date: TEST_DATE, note: "Food",
        }, currency, TEST_DATE);
        await finance.createTransfer(createTransfer(from, to, 500, TEST_DATE, ""), TEST_DATE);
        const budget = createBudget("2026-11", currency, "food", 5000);
        await finance.saveBudget(budget);
        const loan = {
            id: "loan", direction: "borrowed" as const, counterparty: "Lender",
            accountId: from.id, currency, principalMinor: 3000,
            startDate: TEST_DATE, annualRateBps: 500, note: "",
        };
        await finance.saveLoan(loan, TEST_DATE);
        await finance.saveLoanPayment({
            id: "payment", loanId: loan.id, accountId: from.id,
            principalMinor: 1000, interestMinor: 50, feeMinor: 25,
            date: TEST_DATE, note: "",
        }, (await finance.getDebtSnapshot()).loans.find(l => l.id === loan.id)!, TEST_DATE);

        const backup = await createBackup(db);
        const ledger = createLedgerView(backup);
        expect(ledger.getAccountBalance(from.id)).toBe(9426);
        expect(ledger.getAccountBalance(to.id)).toBe(500);
        expect(summarizeLoan(loan, backup.loanPayments).remainingPrincipalMinor).toBe(2000);
        expect(summarizeBudget(budget, backup.accounts, ledger.getReportTransactions()).spentMinor).toBe(1999);
        expect(summarizeMonth(ledger.getReportTransactions(), from.id, "2026-11").expense).toBe(2074);
        expect(buildFinanceOverview(backup).currencyTotals).toEqual([
            { currency, assetsMinor: 9926, liabilitiesMinor: 2000, netWorthMinor: 7926 },
        ]);
        expect(parseBackup(JSON.stringify(backup))).toEqual(backup);
    });

    it("keeps complete mixed-currency backup and savings values separate", async () => {
        db = await openDatabase();
        const fixture = mixedFixture();
        await restoreBackup(db, parseBackup(JSON.stringify(fixture)));
        const backup = await createBackup(db);
        for (const key of FINANCE_STORES) {
            expect(backup[key]).toHaveLength(fixture[key].length);
        }
        const overview = buildFinanceOverview(backup);
        expect(overview.currencyTotals).toHaveLength(5);
        for (const total of overview.currencyTotals) expect(total.netWorthMinor).toBe(-5852);
        const savings = overview.positions.filter(p => p.kind === "savings");
        expect(savings).toHaveLength(5);
        for (const saving of savings) expect(saving.netMinor).toBe(3550);
        expect(parseBackup(JSON.stringify(backup))).toEqual(backup);
    });

    it("round-trips mixed currencies through CSV v3 and prevents reimport duplication", async () => {
        db = await openDatabase();
        const fixture = mixedFixture();
        const csv = createLedgerCsv(fixture);
        await restoreBackup(db, { ...fixture, transactions: [], transfers: [] });
        const before = await createBackup(db);
        const parsed = prepareCsvImport(csv, before.accounts, before.categories);
        expect(parsed.errors).toEqual([]);
        const preview = analyzeImportIdentity(parsed.rows, before);
        expect(preview.newRows).toHaveLength(15);
        expect(await commitCsvImport(db, csv, preview.newRows, before)).toBe(15);
        const after = await createBackup(db);
        for (const entry of fixture.transactions) {
            expect(after.transactions.find(t => t.id === entry.id)).toEqual({ ...entry, createdAt: expect.any(String), updatedAt: expect.any(String), revision: 1 });
        }
        for (const transfer of fixture.transfers) {
            expect(after.transfers.find(t => t.id === transfer.id)).toEqual({ ...transfer, createdAt: expect.any(String), updatedAt: expect.any(String), revision: 1 });
        }
        const again = analyzeImportIdentity(prepareCsvImport(csv, after.accounts, after.categories).rows, after);
        expect(again.newRows).toEqual([]);
        expect(again.duplicates.size).toBe(15);
    });

    it("round-trips mixed currencies through Excel v2 with correct report units", async () => {
        db = await openDatabase();
        const fixture = mixedFixture();
        const { createExcelWorkbook } = await import("../../src/storage/export-excel.js");
        const { prepareExcelImport } = await import("../../src/storage/import-excel.js");
        const bytes = await (await createExcelWorkbook(fixture)).arrayBuffer();
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(bytes);

        const report = workbook.getWorksheet("Monthly Report")!;
        const raw = workbook.getWorksheet("Transactions")!;
        const expectedExpense = new Map([["VND", 11152], ["JPY", 11152], ["USD", 111.52], ["EUR", 111.52], ["KWD", 11.152]]);
        report.eachRow((row, number) => {
            if (number === 1) return;
            expect(row.getCell(4).value).toBe(expectedExpense.get(String(row.getCell(2).value)));
        });
        expect(report.rowCount).toBe(6);
        raw.eachRow((row, number) => {
            if (number === 1) return;
            const entry = fixture.transactions.find(t => t.id === row.getCell(1).value)!;
            const currency = fixture.accounts.find(a => a.id === entry.accountId)!.currency;
            expect(row.getCell(7).value).toBe(minorToDecimalString(entry.amountMinor, currency));
            expect(row.getCell(7).numFmt).toBe("@");
        });
        await restoreBackup(db, { ...fixture, transactions: [], transfers: [] });
        const before = await createBackup(db);
        const preview = await prepareExcelImport(bytes, before);
        expect(preview.conflicts.size).toBe(0);
        expect(preview.newRows).toHaveLength(15);
        expect(await commitExcelImport(db, before, preview.newRows)).toBe(15);
        const after = await createBackup(db);
        for (const entry of fixture.transactions) expect(after.transactions.find(t => t.id === entry.id)).toEqual({ ...entry, createdAt: expect.any(String), updatedAt: expect.any(String), revision: 1 });
        for (const transfer of fixture.transfers) expect(after.transfers.find(t => t.id === transfer.id)).toEqual({ ...transfer, createdAt: expect.any(String), updatedAt: expect.any(String), revision: 1 });
        expect((await prepareExcelImport(bytes, after)).duplicates.size).toBe(15);
    });

    it("does not implicitly convert between currencies", async () => {
        db = await openDatabase();
        const finance = new FinanceService(new IndexedDbFinanceRepository(db));
        const usd = account("usd", "USD", 10000);
        const kwd = account("kwd", "KWD", 10000);
        await finance.createAccount(usd, TEST_DATE);
        await finance.createAccount(kwd, TEST_DATE);
        expect(() => createTransfer(usd, kwd, 100, TEST_DATE, "")).toThrow();
        await expect(finance.createTransfer({
            id: "invalid", fromAccountId: usd.id, toAccountId: kwd.id,
            currency: "USD", amountMinor: 100, date: TEST_DATE, note: "",
        }, TEST_DATE)).rejects.toThrow();
        expect((await createBackup(db)).transfers).toEqual([]);
    });
});
