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
