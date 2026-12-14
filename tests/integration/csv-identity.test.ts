import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";
import { createLedgerCsv } from "../../src/storage/export-csv.js";
import { prepareCsvImport } from "../../src/storage/import-csv.js";
import { analyzeCsvIdentity } from "../../src/storage/csv-identity.js";
import { commitCsvImport } from "../../src/storage/commit-csv.js";
import { parseCsv } from "../../src/storage/parse-csv.js";
import { quoteCsvCell, CSV_V3_HEADER } from "../../src/storage/csv-format.js";
import { openDatabase } from "../../src/storage/database.js";
import { createBackup } from "../../src/storage/backup.js";
import { restoreBackup } from "../../src/storage/restore.js";
import type { FinanceBackup } from "../../src/storage/backup";

let db: IDBDatabase | undefined;
beforeEach(() => { vi.stubGlobal("indexedDB", new IDBFactory()); });
afterEach(() => { db?.close(); db = undefined; vi.unstubAllGlobals(); });

const serialize = (rows: string[][]) => rows.map(row => row.map(quoteCsvCell).join(",")).join("\r\n");
const preview = (csv: string, backup: FinanceBackup) => prepareCsvImport(csv, backup.accounts, backup.categories);

describe("Stable CSV identity v3", () => {
    it("exports a versioned 12-column header and original IDs", () => {
        const fixture = makeFinanceFixture();
        const rows = parseCsv(createLedgerCsv(fixture));
        expect(rows[0]).toEqual([...CSV_V3_HEADER]);
        expect(rows[1].slice(9)).toEqual(["tx-food", "wallet-jpy", ""]);
    });

    it("resolves accounts by ID after renaming and with ambiguous names", () => {
        const fixture = makeFinanceFixture();
        const csv = createLedgerCsv(fixture);
        fixture.accounts[0].name = "Renamed";
        fixture.accounts.push({ ...fixture.accounts[0], id: "another-wallet" });
        const result = preview(csv, fixture);
        expect(result.errors).toEqual([]);
        expect(result.rows[0].data).toMatchObject({ id: "tx-food", accountId: "wallet-jpy" });
    });

    it("rejects missing account IDs without falling back to names", () => {
        const fixture = makeFinanceFixture();
        const rows = parseCsv(createLedgerCsv(fixture));
        rows[1][10] = "missing-account";
        expect(preview(serialize(rows), fixture).errors).toHaveLength(1);
        rows[1][10] = "";
        expect(preview(serialize(rows), fixture).errors).toHaveLength(1);
    });

    it("preserves notes with formula prefixes, literal apostrophes, quotes and newlines", () => {
        const fixture = makeFinanceFixture();
        for (const note of ["=1+1", "'=1+1", "''literal", " @test", '\tvalue', 'a,"b"\nline']) {
            fixture.transactions[0].note = note;
            const csv = createLedgerCsv(fixture);
            if (note.startsWith("=")) expect(parseCsv(csv)[1][7]).toBe("'=1+1");
            const result = preview(csv, fixture);
            expect(result.errors).toEqual([]);
            expect(result.rows[0].data.note).toBe(note);
        }
    });

    it("preserves transfer and both account identities", () => {
        const fixture = makeFinanceFixture();
        fixture.accounts.push({ ...fixture.accounts[0], id: "bank-jpy", kind: "bank" });
        fixture.transfers.push({
            id: "transfer-1", fromAccountId: "wallet-jpy", toAccountId: "bank-jpy",
            currency: "JPY", amountMinor: 1000, date: TEST_DATE, note: "Move",
        });
        const result = preview(createLedgerCsv(fixture), fixture);
        expect(result.errors).toEqual([]);
        expect(result.rows.find(row => row.type === "transfer")?.data).toEqual(fixture.transfers[0]);
    });

    it("keeps legacy 8 and 9 column CSV imports compatible", () => {
        const fixture = makeFinanceFixture();
        for (const count of [8, 9]) {
            const csv = serialize(parseCsv(createLedgerCsv(fixture)).map(row => row.slice(0, count)));
            const result = preview(csv, fixture);
            expect(result.errors).toEqual([]);
            expect(result.rows[0].stableIdentity).toBeUndefined();
            expect(result.rows[0].data).toMatchObject({ amountMinor: 652, categoryId: "food" });
        }
    });

    it("rejects missing record IDs and unsupported precision", () => {
        const fixture = makeFinanceFixture();
        const rows = parseCsv(createLedgerCsv(fixture));
        rows[1][9] = "";
        expect(preview(serialize(rows), fixture).errors).toHaveLength(1);
        rows[1][9] = "tx-food";
        rows[1][5] = "652.1";
        expect(preview(serialize(rows), fixture).errors).toHaveLength(1);
    });

    it("does not collapse different IDs with identical financial contents", () => {
        const fixture = makeFinanceFixture();
        fixture.transactions = [
            fixture.transactions[0], { ...fixture.transactions[0], id: "another-lunch" },
        ];
        const csv = createLedgerCsv(fixture);
        const target = { ...fixture, transactions: [] };
        const result = preview(csv, target);
        const analysis = analyzeCsvIdentity(result.rows, target);
        expect(analysis.newRows).toHaveLength(2);
        expect(analysis.duplicates.size).toBe(0);
    });

    it("classifies same ID and same data as duplicate, differing category as conflict", () => {
        const fixture = makeFinanceFixture();
        const result = preview(createLedgerCsv(fixture), fixture);
        expect(analyzeCsvIdentity(result.rows, fixture).duplicates.size).toBe(2);
        fixture.transactions[0].categoryId = "transport";
        const analysis = analyzeCsvIdentity(result.rows, fixture);
        expect(analysis.conflicts.size).toBe(1);
        expect(analysis.newRows).toHaveLength(0);
    });

    it("detects conflicting repeated IDs in a single file", () => {
        const fixture = makeFinanceFixture();
        fixture.transactions.push({ ...fixture.transactions[0], amountMinor: 999 });
        const target = { ...fixture, transactions: [] };
        const result = preview(createLedgerCsv(fixture), target);
        expect(analyzeCsvIdentity(result.rows, target).conflicts.size).toBe(1);
    });

    it("commits original IDs atomically and reimport is a no-op", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const csv = createLedgerCsv(fixture);
        await restoreBackup(db, { ...fixture, transactions: [] });
        const current = await createBackup(db);
        const rows = analyzeCsvIdentity(preview(csv, current).rows, current).newRows;
        expect(await commitCsvImport(db, csv, rows)).toBe(2);
        const after = await createBackup(db);
        expect(after.transactions.map(t => t.id)).toEqual(["tx-food", "tx-transport"]);
        expect(await commitCsvImport(db, csv, [])).toBe(0);
        expect((await createBackup(db)).transactions).toEqual(after.transactions);
    });

    it("rejects a changed ID after preview with no partial writes", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const csv = createLedgerCsv(fixture);
        await restoreBackup(db, { ...fixture, transactions: [] });
        const current = await createBackup(db);
        const rows = preview(csv, current).rows;
        const changed = parseCsv(csv);
        changed[1][9] = "different-id";
        await expect(commitCsvImport(db, serialize(changed), rows)).rejects.toThrow();
        expect((await createBackup(db)).transactions).toEqual([]);
    });

    it("rejects ID conflicts introduced after preview without writing other rows", async () => {
        db = await openDatabase();
        const fixture = makeFinanceFixture();
        const csv = createLedgerCsv(fixture);
        const target = { ...fixture, transactions: [] };
        await restoreBackup(db, target);
        const rows = preview(csv, target).rows;
        const conflicting = { ...fixture.transactions[0], amountMinor: 999 };
        await restoreBackup(db, { ...fixture, transactions: [conflicting] });
        await expect(commitCsvImport(db, csv, rows)).rejects.toThrow();
        expect((await createBackup(db)).transactions).toEqual([conflicting]);
    });
});
