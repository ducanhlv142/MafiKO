import { describe, expect, it } from "vitest";
import type { FinanceSnapshot } from "../../src/application/queries/finance-snapshot";
import type { Account } from "../../src/domain/finance/account";
import { createDefaultCategories } from "../../src/domain/finance/category-catalog";
import { decodeText, readDelimited } from "../../src/presentation/import/table-file";
import { dateOrder, guessTable, readDate } from "../../src/presentation/import/table-guess";
import type { Table } from "../../src/presentation/import/table-guess";
import { readAmount, readTable } from "../../src/presentation/import/table-rows";

const account: Account = { id: "bank", name: "Ngân hàng", kind: "bank", currency: "VND", openingBalanceMinor: 0, openingBalanceDate: "2026-01-01" };
const empty: FinanceSnapshot = { accounts: [account], transactions: [], transfers: [], budgets: [], loans: [], loanPayments: [], savingsPlans: [], savingsMovements: [], categories: createDefaultCategories() };
const read = (table: Table, snapshot = empty, change = {}) => { const guess = guessTable(table); return { guess, ...readTable(table, { ...guess, account, today: "2026-12-25", ...change }, snapshot) }; };

describe("reading dates", () => {
    it("reads the forms statements and people use", () => {
        for (const text of ["24/12/2026", "24-12-2026", "24.12.26", "2026-12-24", "20261224", "24/12/2026 14:32:10", "14:32 24/12/2026", "2026-12-24T07:00:00Z", "24 Dec 2026", "24-Dec-26", "Dec 24, 2026", "24 thg 12, 2026", "24 tháng 12 năm 2026", "T5, 24/12/2026"])
            expect(readDate(text, "dmy"), text).toBe("2026-12-24");
        expect(readDate(new Date(Date.UTC(2026, 11, 24)), "dmy")).toBe("2026-12-24");
        expect(readDate(46_380, "dmy")).toBe("2026-12-24");
    });
    it("never invents a date", () => {
        for (const text of ["31/02/2026", "24/12", "hôm qua", "", "45.000", 45_000_000, null]) expect(readDate(text, "dmy")).toBeNull();
    });
    it("sees month-first columns only when a value proves it", () => {
        expect(dateOrder(["01/02/2026", "12/24/2026"])).toBe("mdy");
        expect(dateOrder(["01/02/2026", "03/04/2026"])).toBe("dmy");
        expect(readDate("12/24/2026", "mdy")).toBe("2026-12-24");
    });
});

describe("reading amounts", () => {
    it("keeps sign and size in every common form", () => {
        const cases: [string | number, number][] = [["-50.000", -50_000], ["+2,000,000 VND", 2_000_000], ["1,250,000.00", 1_250_000], ["1.250.000,00", 1_250_000], ["(75,000)", -75_000], ["75.000-", -75_000], ["45k", 45_000], ["1tr5", 1_500_000], ["− 20.000đ", -20_000], ["300,000 DR", -300_000], ["VND 12.000", 12_000], [-64000, -64_000], ["0", 0]];
        for (const [text, amount] of cases) expect(readAmount(text, "VND"), String(text)).toBe(amount);
        expect(readAmount("-1,234.56", "USD")).toBe(-123_456); expect(readAmount(19.99, "USD")).toBe(1_999);
    });
    it("tells an empty cell from an unreadable one", () => {
        expect(readAmount("", "VND")).toBeNull(); expect(readAmount("-", "VND")).toBeNull(); expect(readAmount(null, "VND")).toBeNull();
        for (const text of ["miễn phí", "12.34.5", 10.5]) expect(readAmount(text, "VND"), String(text)).toBeUndefined();
    });
});

describe("whole tables", () => {
    it("reads a bank statement with titles, two money columns, a balance and a total", () => {
        const { guess, rows, skipped } = read([
            ["NGÂN HÀNG THỬ NGHIỆM"], ["Số tài khoản: 000 111"], ["Từ ngày 01/12/2026 đến 24/12/2026"],
            ["STT", "Ngày giao dịch", "Số tham chiếu", "Số tiền ghi nợ", "Số tiền ghi có", "Số dư", "Nội dung chi tiết"],
            [1, "05/12/2026 08:00:00", "FT1", "150,000", null, "9,850,000", "THANH TOAN QR"], [2, "06/12/2026", "FT2", null, "20,000,000", "29,850,000", "LUONG T12"],
            ["Tổng cộng", null, null, "150,000", "20,000,000", null, null],
        ]);
        expect(guess).toMatchObject({ header: 3, columns: { date: 1, out: 3, in: 4, amount: -1, note: 6 } });
        expect(rows).toMatchObject([{ line: 5, date: "2026-12-05", kind: "expense", amountMinor: 150_000, note: "THANH TOAN QR" }, { line: 6, kind: "income", amountMinor: 20_000_000 }]);
        expect(rows.every(row => !row.problem)).toBe(true); expect(skipped).toBe(1);
    });
    it("reads bilingual heads and one signed column", () => {
        const { guess, rows } = read([["Ngày/Date", "Diễn giải/Description", "Số tiền/Amount (VND)", "Số dư/Balance"], ["01/12/2026", "Cafe", "-45.000", "955.000"], ["02/12/2026", "Hoàn", "+10.000", "965.000"]]);
        expect(guess.plus).toBe("in"); expect(rows.map(row => [row.kind, row.amountMinor])).toEqual([["expense", 45_000], ["income", 10_000]]);
    });
    it("reads a handwritten sheet: no header, dates written once per day, plus means spending", () => {
        const { guess, rows, skipped } = read([["1/12/2026", "Ăn sáng", "35k"], [null, "Đổ xăng", "80k"], [null, "Công ty mời trà", "20k"], ["2/12/2026", "Chợ", "250k"], [null, "Tổng", "385k"]]);
        expect(guess).toMatchObject({ header: -1, plus: "out", columns: { date: 0, amount: 2, note: 1 } });
        expect(rows.map(row => [row.date, row.note, row.kind, row.amountMinor, row.carriedDate ?? false])).toEqual([["2026-12-01", "Ăn sáng", "expense", 35_000, false], ["2026-12-01", "Đổ xăng", "expense", 80_000, true], ["2026-12-01", "Công ty mời trà", "expense", 20_000, true], ["2026-12-02", "Chợ", "expense", 250_000, false]]);
        expect(skipped).toBe(1);
    });
    it("uses a written direction and category, and names a category that does not exist", () => {
        const { rows } = read([["Ngày", "Loại", "Danh mục", "Số tiền", "Ghi chú"], ["01/12/2026", "Thu", "Lương", "10.000.000", ""], ["01/12/2026", "Chi", "Cà phê chó", "45.000", "Nâu đá"]]);
        expect(rows[0]).toMatchObject({ kind: "income", categoryId: "salary" }); expect(rows[1]).toMatchObject({ kind: "expense", missingCategory: "Cà phê chó" }); expect(rows[1].categoryId).toBeUndefined();
    });
    it("explains each row it cannot save instead of dropping it", () => {
        const { rows } = read([["Ngày", "Tiền ra", "Tiền vào", "Nội dung"], ["32/12/2026", "1.000", null, "a"], ["01/12/2026", "abc", null, "b"], ["01/12/2026", "1.000", "2.000", "c"], ["31/12/2025", "1.000", null, "d"], ["26/12/2026", "1.000", null, "e"]]);
        expect(rows.map(row => row.problem)).toEqual(["date", "amount", "both-sides", "before-opening", "future"]); expect(rows[0].found).toBe("32/12/2026");
    });
    it("marks a record once per existing one and learns categories from earlier notes", () => {
        const snapshot: FinanceSnapshot = { ...empty, transactions: [{ id: "a", accountId: "bank", kind: "expense", amountMinor: 45_000, date: "2026-12-01", note: "Cà phê", categoryId: "food" }],
            transfers: [{ id: "t", fromAccountId: "bank", toAccountId: "cash", currency: "VND", amountMinor: 500_000, date: "2026-12-02", note: "" }] };
        const { rows } = read([["Ngày", "Số tiền", "Nội dung"], ["01/12/2026", "-45.000", "QR 123"], ["01/12/2026", "-45.000", "cà phê"], ["02/12/2026", "-500.000", "Rút tiền"], ["03/12/2026", "45.000", "Cà phê"]], snapshot);
        expect(rows.map(row => row.duplicate)).toEqual(["transaction", undefined, "transfer", undefined]);
        expect(rows[1].categoryId).toBe("food"); expect(rows[3].categoryId).toBeUndefined();
    });
});

describe("text files", () => {
    it("finds the separator and keeps quoted commas and line breaks", () => {
        expect(readDelimited('\uFEFFNgày;Số tiền;Nội dung\r\n01/12/2026;1,5;"a; b\nc ""d"""\r\n')).toEqual([["Ngày", "Số tiền", "Nội dung"], ["01/12/2026", "1,5", 'a; b\nc "d"']]);
        expect(readDelimited("01/12/2026\tCà phê, bánh\t45.000")).toEqual([["01/12/2026", "Cà phê, bánh", "45.000"]]);
        expect(readDelimited('Date,Amount\n01/12/2026,"1,250,000"')[1]).toEqual(["01/12/2026", "1,250,000"]);
    });
    it("decodes Windows and UTF-16 files", () => {
        expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0, 0xc7, 0x1e]))).toBe("\uFEFFAệ".slice(1));
        expect(decodeText(new Uint8Array([0x43, 0xe0]))).toBe("Cà");
    });
});
