import type { DashboardSnapshot, buildDashboard } from "../../application/queries/dashboard";
import type { Emotion, MindJournal } from "../../domain/mind/journal";
import { emotions } from "../../domain/mind/journal.js";
import type { SupportedCurrencyCode } from "../../domain/finance/currency";
import type { MonthlyFlow, Stability } from "../../domain/planning/cash-flow";
import type { MindRepository } from "../../infrastructure/indexeddb/mind-repository";
import { h } from "../shared/dom.js";
import { emotionLine, emotionNames, pick } from "./mind-words.js";

/** Read-only view of the browser ledger. Undefined in account mode or when the ledger is empty. */
export interface FinanceView {
    snapshot: DashboardSnapshot;
    currency: SupportedCurrencyCode;
    currencies: readonly SupportedCurrencyCode[];
    data: ReturnType<typeof buildDashboard>;
    history: MonthlyFlow[];
    stability: Stability | null;
}
export interface MindContext {
    language: "vi" | "en";
    say(vi: string, en: string): string;
    repository: MindRepository;
    finance: FinanceView | undefined;
    /** Saves a change without redrawing, for controls that already show their new value. Errors are reported. */
    keep(update: (journal: MindJournal) => MindJournal): Promise<boolean>;
    /** Saves a change, reports the outcome in the section's status line and redraws. Resolves to success. */
    save(update: (journal: MindJournal) => MindJournal, done: string): Promise<boolean>;
    notify(text: string, error?: boolean): void;
    refresh(): void;
    setCurrency(currency: SupportedCurrencyCode): void;
}
export type SectionView = (context: MindContext) => Node[];

export const stamp = () => ({ id: crypto.randomUUID(), at: new Date().toISOString() });
export function dateTime(instant: string, language: "vi" | "en"): string {
    return new Intl.DateTimeFormat(language === "en" ? "en-US" : "vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(instant));
}

/** Radio group of feelings. Nothing is preselected: naming a feeling is the person's move. */
export function emotionPicker(name: string, language: "vi" | "en", legend: string, selected?: Emotion) {
    const group = h("fieldset", { class: "emotion-picker" }, h("legend", { text: legend }));
    const row = h("div", { class: "emotion-row" });
    const inputs = emotions.map(emotion => {
        const input = h("input", { type: "radio", name, value: emotion });
        input.checked = emotion === selected;
        row.append(h("label", { class: "emotion-button", "data-emotion": emotion }, input, emotionLine(emotion), h("span", { text: pick(emotionNames[emotion], language) })));
        return input;
    });
    group.append(row);
    return { group, value: () => inputs.find(input => input.checked)?.value as Emotion | undefined };
}
export function textField(label: string, options: { name: string; rows?: number; max: number; value?: string; hint?: string; required?: boolean }) {
    const input = options.rows
        ? h("textarea", { name: options.name, rows: options.rows, maxlength: options.max })
        : h("input", { name: options.name, type: "text", maxlength: options.max, autocomplete: "off" });
    input.value = options.value ?? "";
    input.required = options.required ?? false;
    return { row: h("label", {}, label, input, options.hint !== undefined && h("small", { class: "field-hint", text: options.hint })), input };
}
