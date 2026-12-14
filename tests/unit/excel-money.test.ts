import { describe, expect, it } from "vitest";
import { excelMoneyCell, parseExcelAmount, readExcelAmountVersion, EXCEL_V2_AMOUNT_HEADER } from "../../src/storage/excel-money.js";

describe("Excel money boundary", () => {
    it("recognizes only matching legacy or v2 headers", () => {
        expect(readExcelAmountVersion("Số tiền", "Số tiền")).toBe("legacy");
        expect(readExcelAmountVersion(EXCEL_V2_AMOUNT_HEADER, EXCEL_V2_AMOUNT_HEADER)).toBe("v2");
        expect(() => readExcelAmountVersion(EXCEL_V2_AMOUNT_HEADER, "Số tiền")).toThrow();
        expect(() => readExcelAmountVersion("unknown", "unknown")).toThrow();
    });

    it("keeps raw amounts exact across currency precisions", () => {
        for (const [currency, minor, expected] of [
            ["VND", 1000, "1000"], ["JPY", 19, "19"], ["USD", 1999, "19.99"],
            ["EUR", 1, "0.01"], ["KWD", 1250, "1.250"],
        ] as const) {
            const cell = excelMoneyCell(minor, currency, true);
            expect(cell).toEqual({ value: expected, numFmt: "@" });
            expect(parseExcelAmount(cell.value, currency, "v2")).toBe(minor);
        }
    });

    it("keeps normal report amounts numeric with currency-specific formats", () => {
        expect(excelMoneyCell(1999, "USD")).toEqual({
            value: 19.99, numFmt: "#,##0.00;[Red]-#,##0.00;0.00",
        });
        expect(excelMoneyCell(-1250, "KWD").value).toBe(-1.25);
        expect(excelMoneyCell(1000, "JPY").value).toBe(1000);
        expect(excelMoneyCell(0, "EUR").value).toBe(0);
    });

    it("preserves MAX_SAFE_INTEGER as decimal text", () => {
        const value = Number.MAX_SAFE_INTEGER;
        const cell = excelMoneyCell(value, "USD");
        expect(cell).toEqual({ value: "90071992547409.91", numFmt: "@" });
        expect(parseExcelAmount(cell.value, "USD", "v2")).toBe(value);
        expect(excelMoneyCell(-value, "USD").value).toBe("-90071992547409.91");
    });

    it("does not confuse legacy minor units and v2 major units", () => {
        expect(parseExcelAmount(1999, "USD", "legacy")).toBe(1999);
        expect(parseExcelAmount("19.99", "USD", "v2")).toBe(1999);
        expect(parseExcelAmount(19.99, "USD", "v2")).toBe(1999);
        expect(() => parseExcelAmount("19.99", "USD", "legacy")).toThrow();
    });

    it("rejects numeric amounts exceeding the precision budget", () => {
        expect(() => parseExcelAmount(1000000000000000, "JPY", "legacy")).toThrow();
        expect(() => parseExcelAmount(10000000000000, "USD", "v2")).toThrow();
        expect(parseExcelAmount("10000000000000.00", "USD", "v2")).toBe(1000000000000000);
    });

    it("rejects formulas, invalid precision, overflow and nonpositive values", () => {
        for (const value of [null, { formula: "1+1", result: 2 }, "1e3", "1,23", "1.001", "0", "-1", "90071992547409.92", Infinity]) {
            expect(() => parseExcelAmount(value, "USD", "v2")).toThrow();
        }
    });
});
