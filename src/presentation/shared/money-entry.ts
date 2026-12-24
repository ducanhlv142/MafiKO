import { getCurrencyDecimals } from "../../domain/finance/currency.js";
import type { CurrencyCode } from "../../domain/finance/currency";
import { minorToDecimalString } from "../../domain/finance/money.js";
import type { Language } from "./localization";
import { parseMoneyInput } from "./money-input.js";
import type { MoneyInputMode } from "./money-input";

/** Everyday ways to write an amount. The strict parser stays the only judge of the result. */
const units: Record<string, number> = { k: 3, n: 3, ng: 3, "nghin": 3, "ngan": 3, tr: 6, trieu: 6, m: 6, ty: 9, ti: 9, b: 9 };
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();

/**
 * Rewrites "5.000.000", "5,000,000", "50k", "1tr5" or "1.250.000 đ" as plain digits.
 * Anything it cannot read with certainty is returned unchanged, so the parser rejects it.
 */
export function plainMoneyText(input: string, currency: CurrencyCode): string {
    const original = input.trim(), decimals = getCurrencyDecimals(currency);
    let text = plain(original).replace(/[\s\u00a0\u202f_]/g, "").replace(/(vnd|dong|jpy|d|₫|¥|\$|€)$/u, "");
    const sign = /^[+-]/.exec(text)?.[0] ?? ""; text = text.slice(sign.length);

    const short = /^(\d+)(?:[.,](\d+))?(k|nghin|ngan|ng|n|trieu|tr|m|ty|ti|b)(\d*)$/.exec(text);
    if (short) {
        const [, whole, fraction = "", unit, rest] = short, power = units[unit];
        // "1tr5" is 1.5 million; "1tr250" is 1.25 million. Both a decimal and a tail would be unclear.
        const tail = fraction || rest;
        if ((fraction && rest) || tail.length > power) return original;
        return sign + (whole + tail.padEnd(power, "0")).replace(/^0+(?=\d)/, "");
    }
    // One kind of separator between groups of three: thousands.
    for (const separator of [".", ","]) {
        const other = separator === "." ? "," : ".", mark = separator === "." ? "\\." : ",";
        const groups = new RegExp(`^\\d{1,3}(${mark}\\d{3})+$`).test(text), count = text.split(separator).length - 1;
        if (groups && (decimals === 0 || count > 1)) return sign + text.split(separator).join("");
        if (decimals > 0) {
            const mixed = new RegExp(`^\\d{1,3}(${mark}\\d{3})+\\${other}(\\d{1,${decimals}})$`).test(text);
            if (mixed) return sign + text.split(separator).join("").replace(other, ".");
        }
    }
    // "19,99": a comma can only be the decimal mark here.
    if (decimals > 0 && new RegExp(`^\\d+,\\d{1,${Math.min(decimals, 2)}}$`).test(text)) return sign + text.replace(",", ".");
    return /^\d+(\.\d+)?$/.test(text) ? sign + text : original;
}
export const readMoney = (value: unknown, currency: CurrencyCode, mode?: MoneyInputMode): number =>
    parseMoneyInput(typeof value === "string" ? plainMoneyText(value, currency) : value, currency, mode);

/** Groups digits for reading while typing. Currencies with decimals stay as typed. */
export function groupMoneyText(input: string, currency: CurrencyCode, language: Language): string {
    if (getCurrencyDecimals(currency) !== 0) return input;
    const text = plainMoneyText(input, currency);
    if (!/^[+-]?\d+$/.test(text)) return input;
    return text.replace(/\B(?=(\d{3})+(?!\d))/g, language === "en" ? "," : ".");
}
/**
 * Regroups while typing. "1,5" stays, since "1,5tr" may follow; a deletion or an
 * overfull group means the marks are only leftovers from grouping.
 */
export function typedMoneyText(input: string, deleting: boolean, currency: CurrencyCode, language: Language): string {
    if (getCurrencyDecimals(currency) !== 0 || !/^[+-]?\d[\d.,]*$/.test(input)) return input;
    const groups = input.split(/[.,]/).slice(1);
    if (!deleting && groups.some(group => group.length < 3) && !groups.some(group => group.length > 3)) return input;
    return groupMoneyText(input.replace(/[.,]/g, ""), currency, language);
}
export const moneyText = (amountMinor: number, currency: CurrencyCode, language: Language): string =>
    groupMoneyText(minorToDecimalString(amountMinor, currency), currency, language);

/** Likely amounts for a short number: 45 suggests 45.000, 450.000 and 4.500.000. */
export function likelyAmounts(input: string, currency: CurrencyCode): number[] {
    if (currency !== "VND" || !/^[1-9]\d{0,2}$/.test(input.trim())) return [];
    const value = Number(input.trim());
    return [1_000, 10_000, 100_000].map(step => value * step);
}
