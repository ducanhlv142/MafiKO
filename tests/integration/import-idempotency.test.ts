import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { IDBFactory } from "fake-indexeddb";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";
import type { FinanceBackup } from "../../src/storage/backup";
import type { ImportRow } from "../../src/storage/import-csv";
import { createBackup } from "../../src/storage/backup.js";
import { restoreBackup } from "../../src/storage/restore.js";
import { openDatabase } from "../../src/storage/database.js";
import { createLedgerCsv } from "../../src/storage/export-csv.js";
import { parseCsv } from "../../src/storage/parse-csv.js";
import { quoteCsvCell } from "../../src/storage/csv-format.js";
import { prepareCsvImport } from "../../src/storage/import-csv.js";
import { commitCsvImport } from "../../src/storage/commit-csv.js";
import { commitExcelImport } from "../../src/storage/commit-excel.js";
import { analyzeImportIdentity } from "../../src/storage/csv-identity.js";

let db: IDBDatabase | undefined;
beforeEach(() => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("ExcelJS", ExcelJS);
});
afterEach(() => { db?.close(); db = undefined; vi.unstubAllGlobals(); });

function legacyCsv(backup: FinanceBackup) {
    return parseCsv(createLedgerCsv(backup)).map(row => row.slice(0, 9).map(quoteCsvCell).join(",")).join("\r\n");
}
function csvPreview(content: string, backup: FinanceBackup) {
    const result = prepareCsvImport(content, backup.accounts, backup.categories);
    expect(result.errors).toEqual([]);
    return analyzeImportIdentity(result.rows, backup);
}
function repeatedFixture() {
    const fixture = makeFinanceFixture();
    const first = fixture.transactions[0];
    fixture.transactions = [first, { ...first, id: "same-content" }];
    return fixture;
}
async function workbookOf(backup: FinanceBackup) {
    const { createExcelWorkbook } = await import("../../src/storage/export-excel.js");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await (await createExcelWorkbook(backup)).arrayBuffer());
    return workbook;
}
async function excelPreview(workbook: ExcelJS.Workbook, backup: FinanceBackup) {
    const { prepareExcelImport } = await import("../../src/storage/import-excel.js");
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    return prepareExcelImport(bytes.buffer, backup);
}

describe("Shared import identity", () => {
    it("preserves repeated legacy CSV rows and skips the same complete file on reimport", async () => {
        db = await openDatabase();
        const fixture = repeatedFixture();
        const content = legacyCsv(fixture);
        await restoreBackup(db, { ...fixture, transactions: [] });
        const before = await createBackup(db);
        const preview = csvPreview(content, before);
        expect(preview.newRows).toHaveLength(2);
        expect(await commitCsvImport(db, content, preview.newRows, before)).toBe(2);
        const after = await createBackup(db);
        const again = csvPreview(content, after);
        expect(again.duplicates.size).toBe(2);
        expect(again.newRows).toEqual([]);
        expect(await commitCsvImport(db, content, [], after)).toBe(0);
    });

    it("matches only the number of existing legacy occurrences", () => {
        const fixture = repeatedFixture();
        const result = csvPreview(legacyCsv(fixture), { ...fixture, transactions: [fixture.transactions[0]] });
        expect(result.duplicates.size).toBe(1);
        expect(result.newRows).toHaveLength(1);
    });

    it("does not match different categories in legacy imports", () => {
        const fixture = repeatedFixture();
        const existing = { ...fixture.transactions[0], categoryId: "transport" };
        const result = csvPreview(legacyCsv(fixture), { ...fixture, transactions: [existing] });
        expect(result.duplicates.size).toBe(0);
        expect(result.newRows).toHaveLength(2);
    });

    it("reserves existing stable matches before legacy occurrence matching", () => {
        const fixture = repeatedFixture();
        const original = fixture.transactions[0];
        const rows: ImportRow[] = [
            { rowNumber: 1, type: "transaction", data: { ...original, id: "legacy-generated" } },
            { rowNumber: 2, type: "transaction", data: original, stableIdentity: true },
        ];
        const result = analyzeImportIdentity(rows, { ...fixture, transactions: [original] });
        expect([...result.duplicates.keys()]).toEqual([2]);
        expect(result.newRows.map(row => row.rowNumber)).toEqual([1]);
    });

    it("keeps equal transaction and transfer IDs in separate namespaces", () => {
        const fixture = makeFinanceFixture();
        const t = fixture.transactions[0];
        const transfer = { id: t.id, fromAccountId: t.accountId, toAccountId: "other", currency: "JPY" as const, amountMinor: 1, date: TEST_DATE, note: "" };
        const rows: ImportRow[] = [
            { rowNumber: 1, type: "transaction", data: t, stableIdentity: true },
            { rowNumber: 2, type: "transfer", data: transfer, stableIdentity: true },
        ];
        const result = analyzeImportIdentity(rows, fixture);
        expect(result.duplicates.has(1)).toBe(true);
        expect(result.conflicts.size).toBe(0);
        expect(result.newRows.map(row => row.type)).toEqual(["transfer"]);
    });

    it("classifies repeated Excel IDs with equal content instead of rejecting the workbook", async () => {
        const fixture = makeFinanceFixture();
        fixture.transactions = [fixture.transactions[0]];
        const workbook = await workbookOf(fixture);
        const sheet = workbook.getWorksheet("Transactions")!;
        sheet.addRow(sheet.getRow(2).values);
        const result = await excelPreview(workbook, { ...fixture, transactions: [] });
        expect(result.newRows).toHaveLength(1);
        expect(result.duplicates.size).toBe(1);
        expect(result.conflicts.size).toBe(0);
    });

    it("classifies conflicting repeated Excel IDs", async () => {
        const fixture = makeFinanceFixture();
        const workbook = await workbookOf(fixture);
        const sheet = workbook.getWorksheet("Transactions")!;
        const added = sheet.addRow(sheet.getRow(2).values);
        added.getCell(7).value = "999";
        const result = await excelPreview(workbook, { ...fixture, transactions: [] });
        expect(result.conflicts.size).toBe(1);
        expect(result.duplicates.size).toBe(0);
    });

    it("commits additional legacy Excel occurrences after preview matching", async () => {
        db = await openDatabase();
        const fixture = repeatedFixture();
        const workbook = await workbookOf(fixture);
        for (const name of ["Transactions", "Transfers"]) {
            const sheet = workbook.getWorksheet(name)!;
            sheet.getRow(1).getCell(7).value = "Số tiền";
            sheet.eachRow((row, number) => {
                if (number === 1) return;
                row.getCell(1).value = "";
                row.getCell(7).value = Number(row.getCell(7).value);
            });
        }
        await restoreBackup(db, { ...fixture, transactions: [fixture.transactions[0]] });
        const before = await createBackup(db);
        const result = await excelPreview(workbook, before);
        expect(result.duplicates.size).toBe(1);
        expect(result.newRows).toHaveLength(1);
        expect(await commitExcelImport(db, before, result.newRows)).toBe(1);
        const again = await excelPreview(workbook, await createBackup(db));
        expect(again.duplicates.size).toBe(2);
        expect(again.newRows).toEqual([]);
    });

    it("rejects stale CSV preview snapshots even if proposed rows did not change", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const content = createLedgerCsv(fixture);
        await restoreBackup(db, { ...fixture, transactions: [] });
        const before = await createBackup(db);
        const result = csvPreview(content, before);
        const changed = { ...before, accounts: before.accounts.map(account => ({ ...account, name: "Changed" })) };
        await restoreBackup(db, changed);
        await expect(commitCsvImport(db, content, result.newRows, before)).rejects.toMatchObject({ code: "RECORD_CONFLICT" });
        expect((await createBackup(db)).transactions).toEqual([]);
    });

    it("freezes Excel approved rows before asynchronous writes", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const workbook = await workbookOf(fixture);
        await restoreBackup(db, { ...fixture, transactions: [] });
        const before = await createBackup(db);
        const result = await excelPreview(workbook, before);
        const pending = commitExcelImport(db, before, result.newRows);
        result.newRows[0].data.amountMinor = 999;
        await pending;
        expect((await createBackup(db)).transactions[0].amountMinor).toBe(652);
    });

    it("rejects stale Excel snapshots without partial writes", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const workbook = await workbookOf(fixture);
        await restoreBackup(db, { ...fixture, transactions: [] });
        const before = await createBackup(db);
        const result = await excelPreview(workbook, before);
        await restoreBackup(db, { ...before, transactions: [fixture.transactions[0]] });
        await expect(commitExcelImport(db, before, result.newRows)).rejects.toMatchObject({ code: "RECORD_CONFLICT" });
        expect((await createBackup(db)).transactions).toEqual([fixture.transactions[0]]);
    });

    it("recognizes stable records imported through CSV when previewing Excel", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const content = createLedgerCsv(fixture);
        const workbook = await workbookOf(fixture);
        await restoreBackup(db, { ...fixture, transactions: [] });
        const before = await createBackup(db);
        await commitCsvImport(db, content, csvPreview(content, before).newRows, before);
        const after = await createBackup(db);
        const result = await excelPreview(workbook, after);
        expect(result.duplicates.size).toBe(2);
        expect(result.conflicts.size).toBe(0);
        expect(result.newRows).toEqual([]);
    });

    it("serializes concurrent imports from the same preview without double insertion", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const content = createLedgerCsv(fixture);
        await restoreBackup(db, { ...fixture, transactions: [] });
        const before = await createBackup(db);
        const rows = csvPreview(content, before).newRows;
        const other = await openDatabase();
        try {
            const results = await Promise.allSettled([
                commitCsvImport(db, content, rows, before),
                commitCsvImport(other, content, rows, before),
            ]);
            expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
            expect(results.find(result => result.status === "rejected")).toMatchObject({
                status: "rejected", reason: { code: "RECORD_CONFLICT" },
            });
            expect((await createBackup(db)).transactions.map(t => t.id)).toEqual(["tx-food", "tx-transport"]);
        } finally {
            other.close();
        }
    });
});
