import { applyTheme, applySeason, readTheme, readSeason, saveTheme, saveSeason, normalizeTheme, normalizeSeason, THEME_KEY, SEASON_KEY } from "./theme.js";
import { uiIcon } from "./ui-icons.js";

/** Local display preferences only; never read or mutate the financial ledger. */
export function mountAppearance(language: "vi" | "en"): HTMLButtonElement {
    const say = (vi: string, en: string) => language === "en" ? en : vi;
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => {
        const node = document.createElement(tag); node.className = cls;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const trigger = make("button", "appearance-trigger");
    trigger.id = "app-appearance"; trigger.type = "button";
    trigger.setAttribute("aria-label", say("Giao diện", "Appearance"));
    trigger.setAttribute("aria-haspopup", "dialog"); trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", "appearance-dialog");
    trigger.append(uiIcon("appearance"), make("span", "appearance-label", say("Giao diện", "Appearance")));
    const dialog = make("dialog", "appearance-dialog"); dialog.id = "appearance-dialog";
    dialog.setAttribute("aria-labelledby", "appearance-title");
    const heading = make("div", "appearance-heading");
    const title = make("h2", "", say("Giao diện", "Appearance")); title.id = "appearance-title";
    const close = make("button", "icon-button"); close.type = "button";
    close.setAttribute("aria-label", say("Đóng", "Close")); close.append(uiIcon("close"));
    close.onclick = () => dialog.close(); heading.append(title, close);
    function field(id: string, label: string, options: readonly (readonly [string, string])[]) {
        const wrap = make("label", "appearance-field", label), select = make("select", "");
        select.id = id; for (const [value, text] of options) select.add(new Option(text, value));
        wrap.append(select); return { wrap, select };
    }
    const theme = field("app-theme", say("Chế độ sáng", "Color mode"), [
        ["system", say("Theo hệ thống", "System")], ["light", say("Sáng", "Light")], ["dark", say("Tối", "Dark")]
    ]);
    const season = field("app-season", say("Chủ đề", "Seasonal theme"), [
        ["auto", say("Tự động theo mùa", "Automatic")], ["classic", say("Mặc định", "Classic")], ["christmas", say("Giáng sinh", "Christmas")]
    ]);
    const hint = make("p", "appearance-hint", say("Tự động: Giáng sinh từ 15–26/12 theo ngày trên thiết bị.", "Automatic: Christmas from December 15–26, using your device’s date."));
    const preview = make("div", "appearance-preview");
    preview.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 3; i++) preview.append(make("span", ""));
    dialog.append(heading, preview, theme.wrap, season.wrap, hint);
    document.body.append(dialog);
    let selectedTheme = readTheme(), selectedSeason = readSeason();
    function render() {
        applyTheme(selectedTheme); applySeason(selectedSeason);
        theme.select.value = selectedTheme; season.select.value = selectedSeason;
        trigger.title = document.documentElement.dataset.season === "christmas" ? say("Giao diện · Giáng sinh", "Appearance · Christmas") : say("Giao diện", "Appearance");
    }
    theme.select.onchange = () => { selectedTheme = normalizeTheme(theme.select.value); saveTheme(selectedTheme); render(); };
    season.select.onchange = () => { selectedSeason = normalizeSeason(season.select.value); saveSeason(selectedSeason); render(); };
    trigger.onclick = () => { dialog.showModal(); trigger.setAttribute("aria-expanded", "true"); };
    dialog.addEventListener("close", () => { trigger.setAttribute("aria-expanded", "false"); trigger.focus({preventScroll: true}); });
    window.addEventListener("storage", e => {
        if (e.key === THEME_KEY || e.key === null) selectedTheme = readTheme();
        if (e.key === SEASON_KEY || e.key === null) selectedSeason = readSeason();
        if (e.key === THEME_KEY || e.key === SEASON_KEY || e.key === null) render();
    });
    window.addEventListener("pageshow", render);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });
    // Update the calendar if the app stays open past midnight.
    window.setInterval(() => { if (selectedSeason === "auto" && !document.hidden) render(); }, 60_000);
    render();
    return trigger;
}
