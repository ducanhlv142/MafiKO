import { describe, expect, it } from "vitest";
import { groupMoneyText, typedMoneyText, likelyAmounts, moneyText, plainMoneyText, readMoney } from "../../src/presentation/shared/money-entry.js";

describe("Everyday amounts", () => {
    it("reads grouped amounts in either style", () => {
        for (const text of ["5000000", "5.000.000", "5,000,000", "5 000 000", "5.000.000 đ", "5.000.000₫", "5.000.000 VND"]) expect(readMoney(text, "VND"), text).toBe(5_000_000);
        expect(readMoney("5.000", "VND")).toBe(5000);
        expect(readMoney("1,500", "JPY")).toBe(1500);
    });
    it("reads shorthand", () => {
        const cases: [string, number][] = [["50k", 50_000], ["50K", 50_000], ["1,5k", 1500], ["50 nghìn", 50_000], ["50 ngàn", 50_000], ["2tr", 2_000_000], ["1tr5", 1_500_000], ["1tr250", 1_250_000], ["1.5tr", 1_500_000], ["1,5 triệu", 1_500_000], ["2tỷ", 2_000_000_000], ["1tỷ2", 1_200_000_000]];
        for (const [text, amount] of cases) expect(readMoney(text, "VND"), text).toBe(amount);
    });
    it("reads decimals without guessing", () => {
        expect(readMoney("19.99", "USD")).toBe(1999);
        expect(readMoney("19,99", "USD")).toBe(1999);
        expect(readMoney("1,234.50", "USD")).toBe(123_450);
        expect(readMoney("1.234,50", "EUR")).toBe(123_450);
        expect(readMoney("1.250", "KWD")).toBe(1250);
        // One separator before three digits could mean either; the person must be clearer.
        for (const text of ["1,234", "1.234"]) expect(() => readMoney(text, "USD"), text).toThrow();
    });
    it("refuses what it cannot read", () => {
        for (const text of ["", "abc", "1.5", "5.00.000", "5.0000", "1,5tr5", "1tr2345678", "12..5", "1e3", "5-3"]) expect(() => readMoney(text, "VND"), text).toThrow();
        expect(() => readMoney("-5.000", "VND")).toThrow();
        expect(readMoney("-5.000", "VND", "signed")).toBe(-5000);
        expect(() => readMoney(undefined, "VND")).toThrow();
    });
    it("groups for reading and reads its own output back", () => {
        expect(groupMoneyText("5000000", "VND", "vi")).toBe("5.000.000");
        expect(groupMoneyText("5000000", "VND", "en")).toBe("5,000,000");
        expect(groupMoneyText("1tr5", "VND", "vi")).toBe("1.500.000");
        expect(groupMoneyText("19.9", "USD", "vi")).toBe("19.9");
        expect(groupMoneyText("abc", "VND", "vi")).toBe("abc");
        for (const amount of [1, 999, 1000, 123_456_789, 9_007_199_254_740_991]) for (const language of ["vi", "en"] as const)
            expect(readMoney(moneyText(amount, "VND", language), "VND")).toBe(amount);
        for (const amount of [1, 99, 100, 123_456]) expect(readMoney(moneyText(amount, "USD", "vi"), "USD")).toBe(amount);
    });
    it("regroups while typing and while deleting", () => {
        const type = (text: string, deleting = false) => typedMoneyText(text, deleting, "VND", "vi");
        expect(["5", "500", "5000", "5.0001", "50.0012", "1.2500.000"].map(text => type(text))).toEqual(["5", "500", "5.000", "50.001", "500.012", "12.500.000"]);
        expect(["5.00", "1.20.000", "5.", ""].map(text => type(text, true))).toEqual(["500", "120.000", "5", ""]);
        expect(["1,5", "1.", "1tr", "1,5tr"].map(text => type(text))).toEqual(["1,5", "1.", "1tr", "1,5tr"]);
        expect(typedMoneyText("1234.5", false, "USD", "vi")).toBe("1234.5");
    });
    it("suggests only for short VND numbers", () => {
        expect(likelyAmounts("45", "VND")).toEqual([45_000, 450_000, 4_500_000]);
        for (const text of ["", "0", "4500", "45k"]) expect(likelyAmounts(text, "VND")).toEqual([]);
        expect(likelyAmounts("45", "JPY")).toEqual([]);
    });
    it("leaves plain text alone", () => expect(plainMoneyText("  1200 ", "VND")).toBe("1200"));
});
