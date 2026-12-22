export const THEME_KEY = "mafiko.preferences.theme";
export type ThemePreference = "system" | "light" | "dark";
export function normalizeTheme(value: unknown): ThemePreference {
    return value === "light" || value === "dark" ? value : "system";
}
export function readTheme(): ThemePreference {
    try { return normalizeTheme(globalThis.localStorage?.getItem(THEME_KEY)); }
    catch { return "system"; }
}
export function applyTheme(preference: ThemePreference, root: HTMLElement = document.documentElement): void {
    if (preference === "system") delete root.dataset.theme;
    else root.dataset.theme = preference;
}
export function saveTheme(preference: ThemePreference): void {
    applyTheme(preference);
    try { globalThis.localStorage?.setItem(THEME_KEY, preference); } catch { /* session-only appearance */ }
}

export const SEASON_KEY = "mafiko.preferences.season";
export type SeasonPreference = "auto" | "classic" | "christmas";
export function normalizeSeason(value: unknown): SeasonPreference {
    return value === "classic" || value === "christmas" ? value : "auto";
}
export function readSeason(): SeasonPreference {
    try { return normalizeSeason(globalThis.localStorage?.getItem(SEASON_KEY)); }
    catch { return "auto"; }
}
export function effectiveSeason(preference: SeasonPreference, date = new Date()): "classic" | "christmas" {
    if (preference !== "auto") return preference;
    return date.getMonth() === 11 && date.getDate() >= 15 && date.getDate() <= 26 ? "christmas" : "classic";
}
export function applySeason(preference: SeasonPreference, root: HTMLElement = document.documentElement, date = new Date()): void {
    if (effectiveSeason(preference, date) === "christmas") root.dataset.season = "christmas";
    else delete root.dataset.season;
}
export function saveSeason(preference: SeasonPreference): void {
    applySeason(preference);
    try { globalThis.localStorage?.setItem(SEASON_KEY, preference); } catch { /* session-only appearance */ }
}
