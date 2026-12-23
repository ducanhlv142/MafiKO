import { DomainError } from "../finance/errors.js";

/**
 * Vietnamese lunisolar calendar, computed for the 105°E meridian (UTC+7).
 *
 * Independent implementation of the published rules — not a port of anyone's code:
 *  - month rules: Hồ Ngọc Đức, "Computing the Vietnamese lunar calendar"
 *    https://www.informatik.uni-leipzig.de/~duc/amlich/calrules_en.html
 *  - new moons and solar longitude: J. Meeus, Astronomical Algorithms, ch. 49 and 25.
 *
 * A Chinese calendar must never be substituted here. The two use the same rules
 * at different meridians, so a new moon near midnight falls on different dates:
 * Tết 2030 is 2 February in Vietnam and 3 February in China.
 */
export interface LunarDate { day: number; month: number; year: number; leap: boolean }

export const VIETNAM_OFFSET_HOURS = 7;
// UTC+7 has been the single nationwide basis since reunification.
export const LUNAR_MIN_YEAR = 1976;
export const LUNAR_MAX_YEAR = 2100;
const RAD = Math.PI / 180;
const sin = (degrees: number) => Math.sin(degrees * RAD);

/** Terrestrial minus universal time, in days (Espenak & Meeus polynomials). */
function deltaT(year: number): number {
    const t = year - 2000;
    const seconds = year < 1986 ? 45.45 + 1.067 * (year - 1975) - (year - 1975) ** 2 / 260
        : year < 2005 ? 63.86 + 0.3345 * t - 0.060374 * t ** 2 + 0.0017275 * t ** 3
        : year < 2050 ? 62.92 + 0.32217 * t + 0.005589 * t ** 2
        : -20 + 32 * ((year - 1820) / 100) ** 2 - 0.5628 * (2150 - year);
    return seconds / 86400;
}

/** Local Julian day number of the k-th new moon counted from January 2000. */
function newMoonDay(k: number, offsetHours: number): number {
    const T = k / 1236.85, E = 1 - 0.002516 * T - 0.0000074 * T * T;
    const M = 2.5534 + 29.1053567 * k - 0.0000014 * T * T;
    const P = 201.5643 + 385.81693528 * k + 0.0107582 * T * T;
    const F = 160.7108 + 390.67050284 * k - 0.0016118 * T * T;
    const node = 124.7746 - 1.56375588 * k + 0.0020672 * T * T;
    const mean = 2451550.09766 + 29.530588861 * k + 0.00015437 * T * T;
    const correction = -0.4072 * sin(P) + 0.17241 * E * sin(M) + 0.01608 * sin(2 * P) + 0.01039 * sin(2 * F)
        + 0.00739 * E * sin(P - M) - 0.00514 * E * sin(P + M) + 0.00208 * E * E * sin(2 * M)
        - 0.00111 * sin(P - 2 * F) - 0.00057 * sin(P + 2 * F) + 0.00056 * E * sin(2 * P + M)
        - 0.00042 * sin(3 * P) + 0.00042 * E * sin(M + 2 * F) + 0.00038 * E * sin(M - 2 * F)
        - 0.00024 * E * sin(2 * P - M) - 0.00017 * sin(node)
        + 0.000325 * sin(299.77 + 0.107408 * k - 0.009173 * T * T) + 0.000165 * sin(251.88 + 0.016321 * k);
    const universal = mean + correction - deltaT(2000 + k / 12.3685);
    return Math.floor(universal + 0.5 + offsetHours / 24);
}

/** Major solar term index 0..11 (30° sectors of apparent longitude) at local midnight. */
function solarSector(day: number, offsetHours: number): number {
    const T = (day - 0.5 - offsetHours / 24 - 2451545) / 36525;
    const L = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
    const M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
    const centre = (1.914602 - 0.004817 * T) * sin(M) + (0.019993 - 0.000101 * T) * sin(2 * M) + 0.000289 * sin(3 * M);
    const apparent = L + centre - 0.00569 - 0.00478 * sin(125.04 - 1934.136 * T);
    return Math.floor((((apparent % 360) + 360) % 360) / 30);
}

const toDayNumber = (year: number, month: number, day: number) =>
    Math.floor(Date.UTC(year, month - 1, day) / 86400000) + 2440588;
const fromDayNumber = (day: number) => new Date((day - 2440588) * 86400000).toISOString().slice(0, 10);
const roughMoon = (day: number) => Math.floor((day - 2451550.09766) / 29.530588861);

/** Index of the new moon that opens lunar month 11, the month containing the winter solstice. */
function monthEleven(year: number, tz: number): number {
    const limit = toDayNumber(year, 12, 31);
    let k = roughMoon(limit) + 1;
    while (newMoonDay(k, tz) > limit) k--;
    return solarSector(newMoonDay(k, tz), tz) >= 9 ? k - 1 : k;
}

/** Offset of the leap month after month 11, or 0 in an ordinary year. */
function leapOffset(start: number, next: number, tz: number): number {
    if (next - start === 12) return 0;
    // The leap month is the first one without a major solar term, so both of
    // its boundaries lie in the same 30° sector.
    for (let i = 1; i <= 13; i++) {
        if (solarSector(newMoonDay(start + i, tz), tz) === solarSector(newMoonDay(start + i + 1, tz), tz)) return i;
    }
    throw new DomainError("INVALID_DATE");
}

function assertYear(year: number): void {
    if (!Number.isInteger(year) || year < LUNAR_MIN_YEAR || year > LUNAR_MAX_YEAR) throw new DomainError("INVALID_DATE");
}

export function toLunarDate(year: number, month: number, day: number, offsetHours = VIETNAM_OFFSET_HOURS): LunarDate {
    assertYear(year);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) throw new DomainError("INVALID_DATE");
    const target = toDayNumber(year, month, day);
    let k = roughMoon(target) + 1;
    while (newMoonDay(k, offsetHours) > target) k--;
    let start = monthEleven(year, offsetHours), next: number, lunarYear: number;
    if (start > k) { next = start; start = monthEleven(year - 1, offsetHours); lunarYear = year; }
    else { next = monthEleven(year + 1, offsetHours); lunarYear = year + 1; }
    const offset = k - start, leapAt = leapOffset(start, next, offsetHours);
    let lunarMonth = offset + 11, leap = false;
    if (leapAt > 0 && offset >= leapAt) { lunarMonth--; leap = offset === leapAt; }
    if (lunarMonth > 12) lunarMonth -= 12;
    if (lunarMonth >= 11 && offset < 4) lunarYear--;
    return { day: target - newMoonDay(k, offsetHours) + 1, month: lunarMonth, year: lunarYear, leap };
}

/** Civil date (YYYY-MM-DD) of the first day of the lunar new year (Tết Nguyên Đán). */
export function vietnameseNewYear(year: number, offsetHours = VIETNAM_OFFSET_HOURS): string {
    assertYear(year);
    const start = monthEleven(year - 1, offsetHours);
    const leapAt = leapOffset(start, monthEleven(year, offsetHours), offsetHours);
    // Month 1 is two months after month 11, unless month 11 or 12 is repeated.
    return fromDayNumber(newMoonDay(start + 2 + (leapAt === 1 || leapAt === 2 ? 1 : 0), offsetHours));
}
