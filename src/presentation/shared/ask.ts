import { h } from "./dom.js";
import { currentLanguage } from "./localization.js";
import { uiIcon } from "./ui-icons.js";

export interface Question {
    /** What is about to happen, as a question. */
    title: string;
    /** Consequences the person should know, one paragraph each. */
    text?: string | string[];
    /** The record concerned: label and value. */
    details?: [string, string][];
    /** Names the action itself, never just "OK". */
    action: string;
    cancel?: string;
    /** Removes or replaces something. */
    danger?: boolean;
    /** A control to fill in as part of the answer; "check" returns what is still wrong with it. */
    field?: { node: HTMLElement; focus: HTMLElement; check(): string | undefined };
}
/**
 * Asks before an important step. Resolves to true only when the action button is
 * pressed; Escape, the backdrop, Android back and a second question all mean no.
 */
export function ask(question: Question): Promise<boolean> {
    if (document.getElementById("ask-dialog")) return Promise.resolve(false);
    const english = currentLanguage() === "en", previous = document.activeElement;
    const yes = h("button", { type: "button", class: question.danger ? "ask-yes danger-solid" : "ask-yes primary", text: question.action });
    const no = h("button", { type: "button", class: "ask-no", text: question.cancel ?? (question.danger ? english ? "Keep it" : "Giữ lại" : english ? "Go back" : "Quay lại") });
    const paragraphs = [question.text ?? []].flat().map(text => h("p", { text }));
    const about = h("div", { id: "ask-text", class: "ask-text" }, ...paragraphs);
    if (question.details?.length) about.append(h("dl", { class: "ask-details" }, ...question.details.map(([label, value]) => h("div", {}, h("dt", { text: label }), h("dd", { text: value })))));
    const wrong = h("p", { class: "ask-wrong", role: "alert" });
    const dialog = h("dialog", { id: "ask-dialog", class: "ask-dialog", role: "alertdialog", "aria-labelledby": "ask-title", "aria-describedby": "ask-text", "data-tone": question.danger ? "danger" : "calm" },
        h("span", { class: "ask-mark", "aria-hidden": "true" }, uiIcon(question.danger ? "alert" : "help")), h("h2", { id: "ask-title", text: question.title }), about, question.field && h("div", { class: "ask-field" }, question.field.node, wrong), h("div", { class: "ask-actions" }, no, yes));
    document.body.append(dialog);
    return new Promise(resolve => {
        let answer = false;
        yes.onclick = () => {
            const problem = question.field?.check();
            if (problem) { wrong.textContent = problem; question.field!.focus.focus(); return; }
            answer = true; dialog.close();
        };
        question.field?.node.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); yes.click(); } });
        no.onclick = () => dialog.close();
        dialog.addEventListener("click", event => {
            const box = dialog.getBoundingClientRect();
            if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) dialog.close();
        });
        dialog.addEventListener("close", () => {
            dialog.remove();
            if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
            resolve(answer);
        }, { once: true });
        dialog.showModal();
        // A stray Enter must never delete anything.
        (question.field?.focus ?? (question.danger ? no : yes)).focus();
    });
}
