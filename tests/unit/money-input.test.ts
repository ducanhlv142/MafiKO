import { describe, it, expect } from "vitest";
import { parseMoneyInput, parsePaymentMoneyInput, assertPaymentLimit } from "../../src/presentation/shared/money-input.js";
import { minorToDecimalString } from "../../src/domain/finance/money.js";

describe("Financial Money Input", () => {
    it("preserves VND", () => expect(parseMoneyInput("100000", "VND")).toBe(100000));
    it("preserves JPY", () => expect(parseMoneyInput("1500", "JPY")).toBe(1500));
    it("converts USD and EUR decimals", () => {
        expect(parseMoneyInput("19.99", "USD")).toBe(1999);
        expect(parseMoneyInput("0.01", "EUR")).toBe(1);
    });
    it("supports KWD precision", () => expect(parseMoneyInput("1.250", "KWD")).toBe(1250));
    it("allows signed balances", () => {
        expect(parseMoneyInput("-19.99", "USD", "signed")).toBe(-1999);
        expect(parseMoneyInput("0", "JPY", "signed")).toBe(0);
    });
    it("rejects nonpositive amounts", () => {
        for (const input of ["0", "-1"]) expect(() => parseMoneyInput(input, "JPY")).toThrow();
    });
    it("supports nonnegative components", () => {
        expect(parseMoneyInput("0", "USD", "nonNegative")).toBe(0);
        expect(parseMoneyInput("0.50", "USD", "nonNegative")).toBe(50);
        expect(() => parseMoneyInput("-0.01", "USD", "nonNegative")).toThrow();
    });
    it("rejects excess precision", () => {
        expect(() => parseMoneyInput("1.5", "JPY")).toThrow();
        expect(() => parseMoneyInput("19.999", "USD")).toThrow();
    });
    it("rejects ambiguous or invalid input", () => {
        for (const input of ["", " ", "1,000", "19,99", "1e3", "Infinity", null, undefined, 100]) {
            expect(() => parseMoneyInput(input, "USD")).toThrow();
        }
    });
    it("preserves exact edit round trips", () => {
        const cases = [
            ["JPY", 1500], ["VND", 100000], ["USD", 1999], ["EUR", 2550], ["KWD", 1250],
            ["USD", Number.MAX_SAFE_INTEGER], ["USD", -1],
        ] as const;
        for (const [currency, minor] of cases) {
            expect(parseMoneyInput(minorToDecimalString(minor, currency), currency, "signed")).toBe(minor);
        }
    });
});

describe("Decimal-aware Loan Payments", () => {
    const payment = (principal: string, interest = "0", fee = "0") =>
        parsePaymentMoneyInput({ principal, interest, fee }, "USD");

    it("parses all components exactly", () => {
        expect(payment("100.25", "2.50", "0.75")).toEqual({
            principalMinor: 10025, interestMinor: 250, feeMinor: 75, totalMinor: 10350,
        });
    });
    it("supports interest-only payments", () => {
        const parsed = payment("0", "2.50");
        expect(parsed.totalMinor).toBe(250);
        expect(() => assertPaymentLimit(parsed, 0)).not.toThrow();
    });
    it("rejects negative components", () => expect(() => payment("100", "-0.01")).toThrow());
    it("rejects invalid precision", () => {
        expect(() => parsePaymentMoneyInput({ principal: "100.5", interest: "0", fee: "0" }, "JPY")).toThrow();
    });
    it("rejects total overflow", () => {
        expect(() => parsePaymentMoneyInput({ principal: "9007199254740991", interest: "1", fee: "0" }, "JPY")).toThrow();
    });
    it("rejects zero payments", () => expect(() => assertPaymentLimit(payment("0"), 10000)).toThrow());
    it("rejects overpayment", () => expect(() => assertPaymentLimit(payment("100.01"), 10000)).toThrow());
    it("accepts exact remaining principal", () => expect(() => assertPaymentLimit(payment("100.25", "1.50"), 10025)).not.toThrow());
});
