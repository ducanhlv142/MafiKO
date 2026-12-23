import { describe, it, expect } from "vitest";
import { toLunarDate, vietnameseNewYear } from "../../src/domain/calendar/lunar-calendar.js";

describe("Vietnamese lunar calendar (UTC+7)", () => {
    // Published civil dates of Tết Nguyên Đán.
    it.each([
        [2007, "2007-02-17"], [2020, "2020-01-25"], [2021, "2021-02-12"], [2022, "2022-02-01"], [2023, "2023-01-22"],
        [2024, "2024-02-10"], [2025, "2025-01-29"], [2026, "2026-02-17"], [2027, "2027-02-06"],
        [2028, "2028-01-26"], [2029, "2029-02-13"], [2030, "2030-02-02"],
    ])("places Tết %i on %s", (year, expected) => expect(vietnameseNewYear(year)).toBe(expected));

    it("differs from the Chinese calendar where the meridian matters", () => {
        // Same rules evaluated at UTC+8 give the Chinese date, one day later.
        expect(vietnameseNewYear(2007, 8)).toBe("2007-02-18");
        expect(vietnameseNewYear(2030, 8)).toBe("2030-02-03");
        // 1985: a whole month apart, because the leap months differ.
        expect(vietnameseNewYear(1985)).toBe("1985-01-21");
        expect(vietnameseNewYear(1985, 8)).toBe("1985-02-20");
    });

    it("identifies month, day and leap months", () => {
        expect(toLunarDate(2027, 2, 6)).toEqual({ day: 1, month: 1, year: 2027, leap: false });
        expect(toLunarDate(2027, 1, 30)).toEqual({ day: 23, month: 12, year: 2026, leap: false });
        expect(toLunarDate(2023, 3, 22)).toEqual({ day: 1, month: 2, year: 2023, leap: true });
        expect(toLunarDate(2025, 7, 25)).toEqual({ day: 1, month: 6, year: 2025, leap: true });
        expect(toLunarDate(2026, 9, 25)).toEqual({ day: 15, month: 8, year: 2026, leap: false });
    });

    it("agrees with the ICU Chinese calendar at UTC+8 outside its known near-midnight errors", () => {
        // Independent oracle for the shared rules: every day of 1990–2050. ICU uses
        // lower-precision astronomy and misplaces new moons within minutes of
        // midnight. In each month below the published calendar matches this module
        // (e.g. Chinese New Year 2027-02-06 and 2030-02-03). Newer ICU may fix them.
        const known = ["1999-01-17", "2012-08-17", "2018-11-07", "2027-02-06", "2030-02-02"];
        const icu = new Intl.DateTimeFormat("en-u-ca-chinese", { timeZone: "UTC", month: "numeric", day: "numeric" });
        const starts: string[] = [];
        let previous = 0;
        for (let t = Date.UTC(1990, 0, 1); t <= Date.UTC(2050, 11, 31); t += 86400000) {
            const date = new Date(t), parts = Object.fromEntries(icu.formatToParts(date).map(p => [p.type, p.value]));
            const own = toLunarDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), 8);
            if (parts.month === own.month + (own.leap ? "bis" : "") && Number(parts.day) === own.day) continue;
            if (t - previous > 86400000) starts.push(date.toISOString().slice(0, 10));
            previous = t;
        }
        expect(starts.filter(day => !known.includes(day))).toEqual([]);
    });

    it("rejects invalid or unsupported dates", () => {
        expect(() => toLunarDate(2026, 2, 30)).toThrow();
        expect(() => toLunarDate(1900, 1, 1)).toThrow();
        expect(() => vietnameseNewYear(2101)).toThrow();
    });
});
