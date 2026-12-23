import { LUNAR_MAX_YEAR, LUNAR_MIN_YEAR, vietnameseNewYear } from "../../domain/calendar/lunar-calendar.js";

/**
 * Theme registry. A theme is an id here plus one light and one dark block in
 * frontend/styles/themes.css keyed by [data-season="<id>"]. Adding a theme means
 * adding both; tests/unit/themes.test.ts fails if either half, or the required
 * contrast, is missing. Financial meaning (negative, warning, positive) is owned
 * by the color mode and is never defined per theme.
 */
export const themes = [
    { id: "classic", vi: "MafiKO Classic", en: "MafiKO Classic", noteVi: "Xanh ngọc trầm, bản sắc gốc", noteEn: "Deep teal, the original identity" },
    { id: "midnight", vi: "Midnight", en: "Midnight", noteVi: "Đêm yên, trăng và núi", noteEn: "Quiet night, moon and ridges" },
    { id: "aurora", vi: "Aurora", en: "Aurora", noteVi: "Cực quang chuyển chậm", noteEn: "Slow northern light" },
    { id: "zen", vi: "Zen", en: "Zen", noteVi: "Đá, cát và khoảng trống", noteEn: "Stone, sand and empty space" },
    { id: "ocean", vi: "Đại dương", en: "Ocean", noteVi: "Sóng xa, nước sâu", noteEn: "Long swell over deep water" },
    { id: "sakura", vi: "Sakura", en: "Sakura", noteVi: "Cành anh đào đầu xuân", noteEn: "Cherry branch in early spring" },
    { id: "autumn", vi: "Mùa thu", en: "Autumn", noteVi: "Đồi lá đổi màu", noteEn: "Hills turning colour" },
    { id: "christmas", vi: "Giáng sinh", en: "Christmas", noteVi: "Thông xanh và ánh vàng", noteEn: "Evergreen and warm light" },
    { id: "new-year", vi: "Năm mới", en: "New Year", noteVi: "Pháo hoa đêm giao thừa", noteEn: "Fireworks at midnight" },
    { id: "tet", vi: "Tết Nguyên Đán", en: "Vietnamese Lunar New Year", noteVi: "Mai vàng, đào thắm", noteEn: "Apricot and peach blossom" },
] as const;

export type ThemeId = typeof themes[number]["id"];
const ids = new Set<string>(themes.map(theme => theme.id));
export const isThemeId = (value: unknown): value is ThemeId => typeof value === "string" && ids.has(value);

/** Eight days before Tết (around the Kitchen Gods' day) through the 7th day of the new year. */
export function isTetSeason(date: Date): boolean {
    const year = date.getFullYear();
    if (year < LUNAR_MIN_YEAR || year > LUNAR_MAX_YEAR) return false;
    const offset = (Date.UTC(year, date.getMonth(), date.getDate()) - Date.parse(vietnameseNewYear(year) + "T00:00:00Z")) / 86400000;
    return offset >= -8 && offset <= 6;
}

/** Calendar used by the automatic setting: holidays first, then seasons. Device-local date. */
export function themeForDate(date: Date): ThemeId {
    const key = (date.getMonth() + 1) * 100 + date.getDate();
    if (key >= 1215 && key <= 1226) return "christmas";
    if (key >= 1227 || key <= 105) return "new-year";
    if (isTetSeason(date)) return "tet";
    if (key >= 320 && key <= 420) return "sakura";
    if (key >= 601 && key <= 831) return "ocean";
    if (key >= 915 && key <= 1115) return "autumn";
    return "classic";
}
