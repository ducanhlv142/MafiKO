import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
    vi,
} from "vitest";

import ExcelJS from "exceljs";

import { IDBFactory } from
    "fake-indexeddb";

import {
    addCustomCategory,
    updateCategoryDefinition,
} from "../../src/domain/finance/category-catalog.js";

import {
    createLedgerCsv,
} from "../../src/storage/export-csv.js";

import {
    prepareCsvImport,
} from "../../src/storage/import-csv.js";

import {
    commitCsvImport,
} from "../../src/storage/commit-csv.js";

import {
    commitExcelImport,
} from "../../src/storage/commit-excel.js";

import {
    parseBackup,
    restoreBackup,
} from "../../src/storage/restore.js";

import {
    createBackup,
} from "../../src/storage/backup.js";

import {
    openDatabase,
} from "../../src/storage/database.js";

import {
    parseCsv,
} from "../../src/storage/parse-csv.js";

import {
    makeFinanceFixture,
} from "../fixtures/finance.fixture";

let db: IDBDatabase | undefined;

beforeEach(() => {

    vi.stubGlobal(
        "indexedDB",
        new IDBFactory()
    );

    vi.stubGlobal(
        "ExcelJS",
        ExcelJS
    );
});

afterEach(() => {

    db?.close();

    db = undefined;

    vi.unstubAllGlobals();
});

function makeCustomFixture() {

    const fixture =
        makeFinanceFixture();

    fixture.categories = addCustomCategory(
        fixture.categories,
        "expense",
        "Cà phê",
        "food"
    );

    const category = fixture.categories[
        fixture.categories.length - 1
    ];

    fixture.transactions[0].categoryId =
        category.id;

    return {
        fixture,
        categoryId: category.id,
    };
}

function serializeCsv(
    rows: string[][]
): string {

    return rows.map(
        row => row.map(
            value =>
                `"${value.replaceAll('"', '""')}"`
        ).join(",")
    ).join("\r\n");
}

describe("Dynamic Category Exchange", () => {

    it("preserves custom category IDs during CSV round trips", () => {

        const {
            fixture,
            categoryId,
        } = makeCustomFixture();

        const csv = createLedgerCsv(
            fixture
        );

        const renamed =
            updateCategoryDefinition(
                fixture.categories,
                categoryId,
                {
                    name: "Coffee",
                    parentId: "food",
                    archived: false,
                }
            );

        const result = prepareCsvImport(
            csv,
            fixture.accounts,
            renamed
        );

        expect(result.errors)
            .toEqual([]);

        const row = result.rows.find(
            row =>
                row.type === "transaction" &&
                row.data.note === "Lunch"
        );

        expect(row?.type)
            .toBe("transaction");

        if (row?.type === "transaction") {

            expect(row.data.categoryId)
                .toBe(categoryId);
        }
    });

    it("imports legacy CSV after built-in category renaming", () => {

        const fixture =
            makeFinanceFixture();

        const modern = createLedgerCsv(
            fixture
        );

        const legacy = serializeCsv(

            parseCsv(modern).map(
                row => row.slice(0, 8)
            )
        );

        const renamed =
            updateCategoryDefinition(
                fixture.categories,
                "food",
                {
                    name: "Ẩm thực",
                    archived: false,
                }
            );

        const result = prepareCsvImport(
            legacy,
            fixture.accounts,
            renamed
        );

        expect(result.errors)
            .toEqual([]);

        expect(result.rows[0].data)
            .toMatchObject({
                categoryId: "food",
            });
    });

    it("rejects unknown explicit IDs without falling back to names", () => {

        const fixture =
            makeFinanceFixture();

        const rows = parseCsv(
            createLedgerCsv(fixture)
        );

        rows[1][8] =
            `custom-${crypto.randomUUID()}`;

        const result = prepareCsvImport(
            serializeCsv(rows),
            fixture.accounts,
            fixture.categories
        );

        expect(result.errors)
            .toHaveLength(1);
    });

    it("rejects ambiguous legacy category names", () => {

        const fixture =
            makeFinanceFixture();

        const legacy = serializeCsv(

            parseCsv(
                createLedgerCsv(fixture)
            ).map(
                row => row.slice(0, 8)
            )
        );

        let records =
            updateCategoryDefinition(
                fixture.categories,
                "food",
                {
                    name: "Ẩm thực",
                    archived: false,
                }
            );

        records = addCustomCategory(
            records,
            "expense",
            "Ăn uống"
        );

        const result = prepareCsvImport(
            legacy,
            fixture.accounts,
            records
        );

        expect(result.errors)
            .toHaveLength(1);
    });

    it("commits CSV records using existing custom categories", async () => {

        db = await openDatabase();

        const {
            fixture,
            categoryId,
        } = makeCustomFixture();

        const csv = createLedgerCsv(
            fixture
        );

        await restoreBackup(
            db,
            {
                ...fixture,
                transactions: [],
            }
        );

        const current = await createBackup(
            db
        );

        const preview = prepareCsvImport(
            csv,
            current.accounts,
            current.categories
        );

        expect(preview.errors)
            .toEqual([]);

        const imported =
            await commitCsvImport(
                db,
                csv,
                preview.rows
            );

        expect(imported).toBe(2);

        const after = await createBackup(db);

        expect(
            after.transactions.some(
                t => t.categoryId === categoryId
            )
        ).toBe(true);
    });

    it("rejects CSV commits when a referenced category disappears", async () => {

        db = await openDatabase();

        const { fixture } =
            makeCustomFixture();

        const csv = createLedgerCsv(
            fixture
        );

        const preview = prepareCsvImport(
            csv,
            fixture.accounts,
            fixture.categories
        );

        expect(preview.errors)
            .toEqual([]);

        const changed =
            makeFinanceFixture();

        changed.transactions = [];

        await restoreBackup(
            db,
            changed
        );

        await expect(

            commitCsvImport(
                db,
                csv,
                preview.rows
            )

        ).rejects.toThrow();

        const after = await createBackup(db);

        expect(after.transactions)
            .toEqual([]);
    });

    it("preserves custom category IDs through Excel export and import", async () => {

        db = await openDatabase();

        const {
            fixture,
            categoryId,
        } = makeCustomFixture();

        const { createExcelWorkbook } =
            await import(
                "../../src/storage/export-excel.js"
            );

        const { prepareExcelImport } =
            await import(
                "../../src/storage/import-excel.js"
            );

        const blob =
            await createExcelWorkbook(fixture);

        const renamed =
            updateCategoryDefinition(
                fixture.categories,
                categoryId,
                {
                    name: "Coffee",
                    parentId: "food",
                    archived: false,
                }
            );

        await restoreBackup(
            db,
            {
                ...fixture,
                categories: renamed,
                transactions: [],
            }
        );

        const target =
            await createBackup(db);

        const result =
            await prepareExcelImport(
                await blob.arrayBuffer(),
                target
            );

        expect(result.conflicts.size)
            .toBe(0);

        expect(result.newRows)
            .toHaveLength(2);

        const imported =
            await commitExcelImport(
                db,
                target,
                result.newRows
            );

        expect(imported).toBe(2);

        const current = await createBackup(db);

        expect(
            current.transactions.find(
                t => t.id === "tx-food"
            )?.categoryId
        ).toBe(categoryId);
    });

    it("imports legacy Excel without category ID columns", async () => {

        const fixture =
            makeFinanceFixture();

        const { createExcelWorkbook } =
            await import(
                "../../src/storage/export-excel.js"
            );

        const { prepareExcelImport } =
            await import(
                "../../src/storage/import-excel.js"
            );

        const blob =
            await createExcelWorkbook(fixture);

        const workbook =
            new ExcelJS.Workbook();

        await workbook.xlsx.load(
            await blob.arrayBuffer()
        );

        const sheet =
            workbook.getWorksheet(
                "Transactions"
            )!;

        sheet.spliceColumns(10, 1);

        // Reconstruct the original minor-unit workbook, not just a v2
        // workbook with its category ID column removed (fixture uses JPY).
        for (const name of ["Transactions", "Transfers"]) {
            const legacySheet = workbook.getWorksheet(name)!;
            legacySheet.getRow(1).getCell(7).value = "Số tiền";
            legacySheet.eachRow((row, number) => {
                if (number !== 1) row.getCell(7).value = Number(row.getCell(7).value);
            });
        }

        const bytes = new Uint8Array(
            await workbook.xlsx.writeBuffer()
        );

        const renamed =
            updateCategoryDefinition(
                fixture.categories,
                "food",
                {
                    name: "Ẩm thực",
                    archived: false,
                }
            );

        const result =
            await prepareExcelImport(
                bytes.buffer,
                {
                    ...fixture,
                    categories: renamed,
                    transactions: [],
                }
            );

        expect(result.newRows)
            .toHaveLength(2);

        expect(result.newRows[0].data)
            .toMatchObject({
                categoryId: "food",
            });
    });

    it("restores archived category references in financial history", () => {

        const {
            fixture,
            categoryId,
        } = makeCustomFixture();

        fixture.categories =
            updateCategoryDefinition(
                fixture.categories,
                categoryId,
                {
                    name: "Cà phê",
                    parentId: "food",
                    archived: true,
                }
            );

        const parsed = parseBackup(
            JSON.stringify(fixture)
        );

        expect(
            parsed.transactions[0]
                .categoryId
        ).toBe(categoryId);

        expect(
            parsed.categories.find(
                c => c.id === categoryId
            )?.archived
        ).toBe(true);
    });

    it("rejects backups with orphan transaction categories", () => {

        const fixture =
            makeFinanceFixture();

        fixture.transactions[0].categoryId =
            `custom-${crypto.randomUUID()}`;

        expect(() =>
            parseBackup(
                JSON.stringify(fixture)
            )
        ).toThrow();
    });

    it("rejects backups with orphan budget categories", () => {

        const fixture =
            makeFinanceFixture();

        const categoryId =
            `custom-${crypto.randomUUID()}`;

        fixture.budgets[0] = {

            ...fixture.budgets[0],

            id: `2026-11:JPY:${categoryId}`,

            categoryId,
        };

        expect(() =>
            parseBackup(
                JSON.stringify(fixture)
            )
        ).toThrow();
    });
});