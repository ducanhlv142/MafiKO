import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { IDBFactory } from "fake-indexeddb";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";
import { openDatabase } from "../../src/storage/database.js";
import { createBackup } from "../../src/storage/backup.js";
import { restoreBackup } from "../../src/storage/restore.js";
import { commitExcelImport } from "../../src/storage/commit-excel.js";
import { EXCEL_V2_AMOUNT_HEADER } from "../../src/storage/excel-money.js";
import type { FinanceBackup } from "../../src/storage/backup";

let db: IDBDatabase | undefined;
beforeEach(() => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("ExcelJS", ExcelJS);
});
afterEach(() => { db?.close(); db = undefined; vi.unstubAllGlobals(); });

async function exportWorkbook(fixture: FinanceBackup) {
    const { createExcelWorkbook } = await import("../../src/storage/export-excel.js");
    const blob = await createExcelWorkbook(fixture);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await blob.arrayBuffer());
    return workbook;
}

async function preview(workbook: ExcelJS.Workbook, backup: FinanceBackup) {
    const { prepareExcelImport } = await import("../../src/storage/import-excel.js");
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    return prepareExcelImport(bytes.buffer, backup);
}

describe("Versioned Excel exchange", () => {
    it("exports exact text in raw sheets and numeric values in reports", async () => {
        const workbook = await exportWorkbook(makeFinanceFixture());
        const transactions = workbook.getWorksheet("Transactions")!;
        expect(transactions.getRow(1).getCell(7).value).toBe(EXCEL_V2_AMOUNT_HEADER);
        expect(transactions.getRow(2).getCell(7).value).toBe("652");
        expect(transactions.getRow(2).getCell(7).numFmt).toBe("@");
        expect(workbook.getWorksheet("Accounts")!.getRow(2).getCell(5).value).toBe("5000");
        const monthly = workbook.getWorksheet("Monthly Report")!.getRow(2);
        expect(monthly.getCell(3).value).toBe(300);
        expect(monthly.getCell(4).value).toBe(11152);
        expect(monthly.getCell(5).value).toBe(-10852);
        expect(workbook.getWorksheet("Budgets")!.getRow(2).getCell(5).value).toBe(5000);
    });

    it("preserves very large amounts through an actual workbook", async () => {
        const fixture = makeFinanceFixture();
        fixture.accounts[0].openingBalanceMinor = 0;
        fixture.transactions = [{ ...fixture.transactions[0], amountMinor: Number.MAX_SAFE_INTEGER }];
        fixture.budgets = [];
        fixture.loans = [];
        fixture.loanPayments = [];
        fixture.savingsPlans = [];
        fixture.savingsMovements = [];
        const workbook = await exportWorkbook(fixture);
        expect(workbook.getWorksheet("Transactions")!.getRow(2).getCell(7).value).toBe("9007199254740991");
        expect(workbook.getWorksheet("Monthly Report")!.getRow(2).getCell(4).value).toBe("9007199254740991");
        const result = await preview(workbook, { ...fixture, transactions: [] });
        expect(result.newRows[0].data.amountMinor).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("accepts original legacy integer workbooks", async () => {
        const fixture = makeFinanceFixture();
        const workbook = await exportWorkbook(fixture);
        for (const name of ["Transactions", "Transfers"]) {
            const sheet = workbook.getWorksheet(name)!;
            sheet.getRow(1).getCell(7).value = "Số tiền";
            sheet.eachRow((row, number) => {
                if (number !== 1) row.getCell(7).value = Number(row.getCell(7).value);
            });
        }
        const result = await preview(workbook, { ...fixture, transactions: [] });
        expect(result.newRows.map(row => row.data.amountMinor)).toEqual([652, 10000]);
    });

    it("rejects inconsistent version headers and formulas in amounts", async () => {
        const fixture = makeFinanceFixture();
        const workbook = await exportWorkbook(fixture);
        const transfers = workbook.getWorksheet("Transfers")!;
        transfers.getRow(1).getCell(7).value = "Số tiền";
        await expect(preview(workbook, fixture)).rejects.toThrow();
        transfers.getRow(1).getCell(7).value = EXCEL_V2_AMOUNT_HEADER;
        workbook.getWorksheet("Transactions")!.getRow(2).getCell(7).value = { formula: "1+1", result: 2 };
        await expect(preview(workbook, fixture)).rejects.toThrow();
    });

    it("requires the category ID column in v2 to prevent name-based reassignment", async () => {
        const fixture = makeFinanceFixture();
        const workbook = await exportWorkbook(fixture);
        workbook.getWorksheet("Transactions")!.spliceColumns(10, 1);
        await expect(preview(workbook, fixture)).rejects.toThrow();
    });

    it("does not discard different IDs with identical amounts and notes", async () => {
        const fixture = makeFinanceFixture();
        const extra = { ...fixture.transactions[0], id: "another-lunch" };
        fixture.transactions.push(extra);
        const workbook = await exportWorkbook(fixture);
        const target = { ...fixture, transactions: fixture.transactions.slice(0, 2) };
        const result = await preview(workbook, target);
        expect(result.duplicates.size).toBe(2);
        expect(result.newRows.map(row => row.data.id)).toEqual(["another-lunch"]);
    });

    it("flags changed data under the same ID and requires IDs in v2", async () => {
        const fixture = makeFinanceFixture();
        const workbook = await exportWorkbook(fixture);
        const sheet = workbook.getWorksheet("Transactions")!;
        sheet.getRow(2).getCell(7).value = "653";
        const result = await preview(workbook, fixture);
        expect(result.conflicts.size).toBe(1);
        sheet.getRow(2).getCell(1).value = "";
        await expect(preview(workbook, fixture)).rejects.toThrow();
    });

    it("commits original transaction and transfer IDs then skips a reimport", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        fixture.accounts.push({ ...fixture.accounts[0], id: "bank-jpy", name: "Bank", kind: "bank" });
        fixture.transfers.push({
            id: "transfer-1", fromAccountId: "wallet-jpy", toAccountId: "bank-jpy",
            currency: "JPY", amountMinor: 100, date: TEST_DATE, note: "Move",
        });
        const workbook = await exportWorkbook(fixture);
        await restoreBackup(db, { ...fixture, transactions: [], transfers: [] });
        const current = await createBackup(db);
        const result = await preview(workbook, current);
        expect(await commitExcelImport(db, current, result.newRows)).toBe(3);
        const after = await createBackup(db);
        expect(after.transactions.map(t => t.id)).toEqual(["tx-food", "tx-transport"]);
        expect(after.transfers).toEqual(fixture.transfers.map(t => ({ ...t, createdAt: expect.any(String), updatedAt: expect.any(String), revision: 1 })));
        const repeated = await preview(workbook, after);
        expect(repeated.newRows).toEqual([]);
        expect(repeated.duplicates.size).toBe(3);
    });
});
