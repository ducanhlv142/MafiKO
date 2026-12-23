import { isThemeId, themeForDate } from "../themes/theme-catalog.js";
import type { ThemeId } from "../themes/theme-catalog";

// ---- Color mode: light / dark, independent of the theme ----
export const THEME_KEY = "mafiko.preferences.theme";
export type ThemePreference = "system" | "light" | "dark";
export function normalizeTheme(value: unknown): ThemePreference {
    return value === "light" || value === "dark" ? value : "system";
}
function read(key: string): string | null {
    try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}
function write(key: string, value: string): void {
    try { globalThis.localStorage?.setItem(key, value); } catch { /* session-only appearance */ }
}
export const readTheme = (): ThemePreference => normalizeTheme(read(THEME_KEY));
export function applyTheme(preference: ThemePreference, root: HTMLElement = document.documentElement): void {
    if (preference === "system") delete root.dataset.theme;
    else root.dataset.theme = preference;
}
export function saveTheme(preference: ThemePreference): void {
    applyTheme(preference);
    write(THEME_KEY, preference);
}
/** Resolved mode consumed by themes.css, so each palette is written once per mode. */
export function applyMode(preference: ThemePreference, root: HTMLElement = document.documentElement,
    systemDark = globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false): void {
    root.dataset.mode = preference === "system" ? (systemDark ? "dark" : "light") : preference;
}

// ---- Theme. The storage key and attribute keep the name "season" used since v1.0.0-rc.1 ----
export const SEASON_KEY = "mafiko.preferences.season";
export type SeasonPreference = "auto" | ThemeId;
export const normalizeSeason = (value: unknown): SeasonPreference => isThemeId(value) ? value : "auto";
export const readSeason = (): SeasonPreference => normalizeSeason(read(SEASON_KEY));
export function effectiveSeason(preference: SeasonPreference, date = new Date()): ThemeId {
    return preference === "auto" ? themeForDate(date) : preference;
}
export function applySeason(preference: SeasonPreference, root: HTMLElement = document.documentElement, date = new Date()): void {
    const theme = effectiveSeason(preference, date);
    if (theme === "classic") delete root.dataset.season;
    else root.dataset.season = theme;
}
export function saveSeason(preference: SeasonPreference): void {
    applySeason(preference);
    write(SEASON_KEY, preference);
}

// ---- On/off display switches, stored only when they differ from the default ----
export const DECOR_KEY = "mafiko.preferences.decor";
export const MOTION_KEY = "mafiko.preferences.motion";
export const CALM_KEY = "mafiko.preferences.calm";
export interface DisplaySwitches { decor: boolean; motion: boolean; calm: boolean }
export const readSwitches = (): DisplaySwitches => ({
    decor: read(DECOR_KEY) !== "off", motion: read(MOTION_KEY) !== "reduced", calm: read(CALM_KEY) === "on",
});
export function applySwitches(value: DisplaySwitches, root: HTMLElement = document.documentElement): void {
    if (value.decor) delete root.dataset.decor; else root.dataset.decor = "off";
    if (value.motion) delete root.dataset.motion; else root.dataset.motion = "reduced";
    if (value.calm) root.dataset.calm = "on"; else delete root.dataset.calm;
}
export function saveSwitches(value: DisplaySwitches): void {
    applySwitches(value);
    write(DECOR_KEY, value.decor ? "on" : "off");
    write(MOTION_KEY, value.motion ? "system" : "reduced");
    write(CALM_KEY, value.calm ? "on" : "off");
}
export function isMotionReduced(root: HTMLElement = document.documentElement): boolean {
    return root.dataset.motion === "reduced" || root.dataset.calm === "on" ||
        (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
}
