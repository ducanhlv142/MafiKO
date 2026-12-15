import type { CurrencyCode } from "../domain/finance/currency";
import { getCurrencyDecimals } from "../domain/finance/currency.js";
import { minorToDecimalString, parseMoney } from "../domain/finance/money.js";

export const EXCEL_LEGACY_AMOUNT_HEADER = "Số tiền";
export const EXCEL_V2_AMOUNT_HEADER = "Số tiền (Excel v2)";
export const EXCEL_V3_AMOUNT_HEADER = "Số tiền (Excel v3)";
export type ExcelAmountVersion = "legacy" | "v2" | "v3";

// Conservatively bound numeric cells to 15 digits in minor units.
// Larger amounts remain exact text rather than risk Excel rounding.
const MAX_EXCEL_NUMERIC_MINOR = 999_999_999_999_999;

export function readExcelAmountVersion(transactionHeader: unknown, transferHeader: unknown): ExcelAmountVersion {
    if (transactionHeader === EXCEL_V3_AMOUNT_HEADER && transferHeader === EXCEL_V3_AMOUNT_HEADER) return "v3";
    if (transactionHeader === EXCEL_V2_AMOUNT_HEADER && transferHeader === EXCEL_V2_AMOUNT_HEADER) {
        return "v2";
    }
    if (transactionHeader === EXCEL_LEGACY_AMOUNT_HEADER && transferHeader === EXCEL_LEGACY_AMOUNT_HEADER) {
        return "legacy";
    }
    throw new Error("Phiên bản số tiền của Transactions và Transfers không hợp lệ hoặc không đồng nhất.");
}

export function parseExcelAmount(value: unknown, currency: CurrencyCode, version: ExcelAmountVersion): number {
    let minor: number;

    if (version === "legacy") {
        // The old format stores numeric minor units, never major units.
        if (typeof value !== "number" || !Number.isSafeInteger(value)) {
            throw new Error("Excel cũ yêu cầu số nguyên minor units.");
        }
        minor = value;
    } else {
        if (typeof value !== "string" && typeof value !== "number") {
            throw new Error("Số tiền Excel phải là văn bản thập phân hoặc ô số an toàn.");
        }
        if (typeof value === "number" && !Number.isFinite(value)) {
            throw new Error("Số tiền Excel không hợp lệ.");
        }
        minor = parseMoney(String(value), currency);
    }

    if (minor <= 0) throw new Error("Số tiền phải lớn hơn 0.");

    if (typeof value === "number" && minor > MAX_EXCEL_NUMERIC_MINOR) {
        throw new Error("Ô số Excel vượt giới hạn bảo toàn 15 chữ số. Hãy dùng CSV v3 hoặc JSON backup; Excel v2 hỗ trợ số tiền dạng văn bản.");
    }
    return minor;
}

export function excelMoneyCell(amountMinor: number, currency: CurrencyCode, exactText = false): {
    value: string | number;
    numFmt: string;
} {
    const decimal = minorToDecimalString(amountMinor, currency);
    if (exactText || Math.abs(amountMinor) > MAX_EXCEL_NUMERIC_MINOR) {
        return { value: decimal, numFmt: "@" };
    }
    const numeric = Number(decimal);
    // Guard conversion independently of Excel's digit limit.
    if (parseMoney(String(numeric), currency) !== amountMinor) {
        return { value: decimal, numFmt: "@" };
    }
    const decimals = getCurrencyDecimals(currency);
    const fraction = decimals === 0 ? "" : "." + "0".repeat(decimals);
    const pattern = "#,##0" + fraction;
    return { value: numeric, numFmt: pattern + ";[Red]-" + pattern + ";0" + fraction };
}
