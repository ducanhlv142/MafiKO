import { h } from "./dom.js";

export interface RecordCard {
    title: string;
    /** Short facts under the title: kind, wallet, term. */
    about?: string;
    badge?: { text: string; tone?: "good" | "warn" | "bad" };
    /** The one number that matters most, with its label. */
    main?: { label: string; value: string };
    progress?: { percent: number; label: string; tone?: "good" | "warn" | "bad" };
    facts?: [label: string, value: string][];
    note?: string;
    actions?: HTMLElement[];
}
/** One record as a card: readable at any width, unlike a table with many columns. */
export function recordCard(card: RecordCard): HTMLElement {
    const track = card.progress && h("div", { class: "card-progress", role: "progressbar", "aria-label": card.progress.label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": Math.round(Math.max(0, Math.min(100, card.progress.percent))), "aria-valuetext": card.progress.percent.toFixed(1) + "%", "data-tone": card.progress.tone }, h("i"));
    if (track) (track.firstChild as HTMLElement).style.width = Math.max(0, Math.min(100, card.progress!.percent)) + "%";
    return h("article", { class: "record-card" },
        h("div", { class: "card-top" }, h("h3", { text: card.title }), card.badge && h("span", { class: "card-badge", "data-tone": card.badge.tone, text: card.badge.text })),
        card.about && h("small", { class: "card-about", text: card.about }),
        card.main && h("p", { class: "card-main" }, h("small", { text: card.main.label }), h("strong", { class: "num private-amount", text: card.main.value })),
        track, card.facts?.length ? h("dl", { class: "card-facts" }, ...card.facts.map(([label, value]) => h("div", {}, h("dt", { text: label }), h("dd", { class: "num", text: value })))) : undefined,
        card.note && h("p", { class: "card-note", text: card.note }), card.actions?.length ? h("div", { class: "card-actions" }, ...card.actions) : undefined);
}
export function cardButton(text: string, act: () => void, options: { tone?: "main" | "danger"; disabled?: boolean; label?: string } = {}): HTMLButtonElement {
    const button = h("button", { type: "button", class: options.tone === "danger" ? "quiet danger" : options.tone === "main" ? "card-primary" : "quiet", text, "aria-label": options.label });
    button.disabled = options.disabled ?? false; button.onclick = act;
    return button;
}
