import {
    applyMode, applySeason, applySwitches, applyTheme, effectiveSeason, isMotionReduced, normalizeSeason, normalizeTheme,
    readSeason, readSwitches, readTheme, saveSeason, saveSwitches, saveTheme,
    CALM_KEY, DECOR_KEY, MOTION_KEY, SEASON_KEY, THEME_KEY,
} from "./theme.js";
import type { DisplaySwitches, SeasonPreference, ThemePreference } from "./theme";
import { themes } from "../themes/theme-catalog.js";
import { mountScene } from "../themes/theme-scenes.js";
import { h, transition } from "./dom.js";
import { uiIcon } from "./ui-icons.js";

interface Appearance { theme: ThemePreference; season: SeasonPreference; switches: DisplaySwitches }
export const APPEARANCE_EVENT = "mafiko:appearance";
const read = (): Appearance => ({ theme: readTheme(), season: readSeason(), switches: readSwitches() });

/** Reflect a set of choices on the page without saving them. */
function show(value: Appearance): void {
    applyTheme(value.theme); applyMode(value.theme); applySeason(value.season); applySwitches(value.switches);
    const color = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    if (color) document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", color);
    window.dispatchEvent(new CustomEvent(APPEARANCE_EVENT, { detail: { theme: effectiveSeason(value.season) } }));
}

/** Local display preferences only; never reads or mutates the financial ledger. */
export function mountAppearance(language: "vi" | "en"): HTMLButtonElement {
    const say = (vi: string, en: string) => language === "en" ? en : vi;
    const name = say("Giao diện", "Appearance");
    const trigger = h("button", { class: "appearance-trigger", id: "app-appearance", type: "button", "aria-label": name, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": "appearance-dialog" },
        uiIcon("appearance"), h("span", { class: "appearance-label", text: name }));
    const dialog = h("dialog", { class: "appearance-dialog", id: "appearance-dialog", "aria-labelledby": "appearance-title" });
    const close = h("button", { class: "icon-button", type: "button", "aria-label": say("Đóng, bỏ thay đổi chưa áp dụng", "Close and discard unapplied changes") }, uiIcon("close"));

    let saved = read(), draft = structuredClone(saved);
    const modeInputs = new Map<string, HTMLInputElement>(), themeInputs = new Map<string, HTMLInputElement>();
    const segmented = h("div", { class: "segmented", role: "radiogroup", "aria-labelledby": "appearance-mode-title" });
    for (const [value, text] of [["system", say("Theo hệ thống", "System")], ["light", say("Sáng", "Light")], ["dark", say("Tối", "Dark")]]) {
        const input = h("input", { type: "radio", name: "app-theme", value });
        input.onchange = () => { draft.theme = normalizeTheme(value); preview(); };
        modeInputs.set(value, input); segmented.append(h("label", {}, input, h("span", { text })));
    }
    const samples: HTMLElement[] = [];
    const grid = h("div", { class: "theme-grid", role: "radiogroup", "aria-labelledby": "appearance-theme-title" });
    const card = (value: SeasonPreference, title: string, note: string) => {
        const input = h("input", { type: "radio", name: "app-season", value });
        input.onchange = () => { draft.season = normalizeSeason(value); preview(); };
        const scene = h("span", { class: "scene" }), sample = h("span", { class: "theme-sample" }, scene, h("span", { class: "theme-swatches" }, h("i"), h("i"), h("i"), h("i")));
        const paint = () => { const theme = effectiveSeason(value); sample.dataset.season = theme; if (scene.dataset.scene !== theme) mountScene(scene, theme); };
        paint(); samples.push(sample); themeInputs.set(value, input);
        return h("label", { class: "theme-card" }, input, sample, h("span", { class: "theme-name", text: title }), h("span", { class: "theme-note", text: note }));
    };
    let built = false;
    function build(): void {
        // Ten small scenes are only worth creating once the gallery is opened.
        if (built) return; built = true;
        const today = themes.find(theme => theme.id === effectiveSeason("auto"))!;
        grid.append(card("auto", say("Tự động", "Automatic"), say("Hôm nay: ", "Today: ") + (language === "en" ? today.en : today.vi)));
        for (const theme of themes) grid.append(card(theme.id, language === "en" ? theme.en : theme.vi, language === "en" ? theme.noteEn : theme.noteVi));
    }
    const toggle = (id: string, label: string, set: (checked: boolean) => void) => {
        const input = h("input", { type: "checkbox", id });
        input.onchange = () => { set(input.checked); preview(); };
        return { input, row: h("label", { class: "check" }, input, h("span", { text: label })) };
    };
    const decor = toggle("app-decor", say("Hiện hình trang trí của chủ đề", "Show theme artwork"), checked => { draft.switches.decor = checked; });
    const motion = toggle("app-motion", say("Cho phép chuyển động (vẫn tôn trọng cài đặt giảm chuyển động của hệ thống)", "Allow motion (your system's reduced-motion setting always wins)"), checked => { draft.switches.motion = checked; });
    const state = h("p", { id: "appearance-state", role: "status" });
    const apply = h("button", { class: "primary", type: "button", id: "appearance-apply", text: say("Áp dụng", "Apply") });
    const cancel = h("button", { type: "button", id: "appearance-cancel", text: say("Hủy", "Cancel") });
    dialog.append(
        h("div", { class: "appearance-heading" }, h("h2", { id: "appearance-title", text: name }), close),
        h("div", { class: "appearance-body" },
            h("div", { class: "appearance-row" }, h("h3", { id: "appearance-mode-title", text: say("Sáng / tối", "Light / dark") }), segmented),
            h("h3", { id: "appearance-theme-title", text: say("Chủ đề", "Theme") }),
            h("p", { class: "appearance-hint", text: say("Tự động đổi theo ngày trên thiết bị: Giáng sinh, Năm mới, Tết Nguyên Đán (âm lịch Việt Nam), xuân, hè, thu.", "Automatic follows the device date: Christmas, New Year, Tết (Vietnamese lunar calendar), spring, summer and autumn.") }),
            grid, decor.row, motion.row),
        h("div", { class: "appearance-foot" }, state, cancel, apply));
    document.body.append(dialog);

    const changed = () => JSON.stringify(draft) !== JSON.stringify(saved);
    function sync(): void {
        for (const [value, input] of modeInputs) input.checked = value === draft.theme;
        for (const [value, input] of themeInputs) input.checked = value === draft.season;
        decor.input.checked = draft.switches.decor; motion.input.checked = draft.switches.motion;
        state.textContent = changed() ? say("Đang xem trước. Bấm Áp dụng để lưu.", "Previewing. Choose Apply to keep it.") : "";
        apply.disabled = !changed();
        const theme = themes.find(item => item.id === effectiveSeason(draft.season))!;
        trigger.title = name + " · " + (language === "en" ? theme.en : theme.vi);
    }
    const paint = () => { show(draft); for (const sample of samples) sample.dataset.mode = document.documentElement.dataset.mode; };
    // Controls respond at once; only the page colours cross-fade.
    const preview = () => { sync(); transition(paint, isMotionReduced()); };
    const restore = () => { saved = read(); draft = structuredClone(saved); paint(); sync(); };

    trigger.onclick = () => { build(); restore(); dialog.showModal(); trigger.setAttribute("aria-expanded", "true"); };
    close.onclick = cancel.onclick = () => dialog.close();
    apply.onclick = () => {
        // Calm Mode has its own control and may have changed meanwhile.
        draft.switches.calm = readSwitches().calm;
        saveTheme(draft.theme); saveSeason(draft.season); saveSwitches(draft.switches);
        dialog.close();
    };
    dialog.addEventListener("close", () => { restore(); trigger.setAttribute("aria-expanded", "false"); trigger.focus({ preventScroll: true }); });
    const refresh = () => { if (!dialog.open) restore(); };
    window.addEventListener("storage", event => { if (event.key === null || [THEME_KEY, SEASON_KEY, DECOR_KEY, MOTION_KEY, CALM_KEY].includes(event.key)) refresh(); });
    window.addEventListener("pageshow", refresh);
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refresh);
    // Ambient artwork rests while nobody is looking, and on low-power hardware.
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const weak = memory !== undefined && memory <= 2 || navigator.hardwareConcurrency <= 2;
    const idle = () => document.documentElement.toggleAttribute("data-idle", weak || document.hidden);
    document.addEventListener("visibilitychange", () => { idle(); if (!document.hidden) refresh(); });
    // Update the calendar if the app stays open past midnight.
    window.setInterval(() => { if (saved.season === "auto" && !document.hidden && !dialog.open) applySeason("auto"); }, 60_000);
    idle(); restore();
    return trigger;
}
