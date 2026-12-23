import { applySwitches, readSwitches, saveSwitches, CALM_KEY } from "./theme.js";
import { h } from "./dom.js";
import { uiIcon } from "./ui-icons.js";
import { reflectionQuestions } from "../../domain/mind/prompts.js";

export const CALM_EVENT = "mafiko:calm";
/**
 * Calm Mode: softens balances, pauses decoration and hides short-term movement.
 * It never hides debts, due dates, budget warnings or errors, and it never
 * prevents an action. A question appears only when the person asks for one.
 */
export function mountCalmMode(language: "vi" | "en"): HTMLButtonElement {
    const say = (vi: string, en: string) => language === "en" ? en : vi;
    const trigger = h("button", { class: "calm-trigger", id: "app-calm", type: "button" }, uiIcon("calm"));
    const bar = h("aside", { class: "calm-bar", id: "calm-bar", "aria-label": "Calm Mode" });
    const reveal = h("button", { type: "button", id: "calm-reveal" });
    const ask = h("button", { type: "button", id: "calm-ask", text: say("Hỏi tôi một câu", "Ask me a question") });
    const off = h("button", { type: "button", id: "calm-off", text: say("Tắt", "Turn off") });
    const question = h("p", { class: "calm-question", role: "status", id: "calm-question" }); question.hidden = true;
    bar.append(h("p", {}, h("strong", { text: "Calm Mode. " }), say("Số dư được làm mờ. Nợ, hạn thanh toán và cảnh báo vẫn hiện đầy đủ.", "Balances are blurred. Debts, due dates and warnings stay fully visible.")), reveal, ask, off, question);
    const root = document.documentElement;
    let asked = Math.floor(Math.random() * reflectionQuestions.length);
    function render(): void {
        const on = root.dataset.calm === "on";
        trigger.setAttribute("aria-pressed", String(on));
        trigger.setAttribute("aria-label", "Calm Mode"); trigger.title = on ? say("Tắt Calm Mode", "Turn off Calm Mode") : say("Bật Calm Mode", "Turn on Calm Mode");
        const main = document.querySelector("main");
        if (on && main && bar.parentElement !== main) main.prepend(bar);
        if (!on) { bar.remove(); question.hidden = true; }
        if (!on) delete root.dataset.reveal;
        reveal.textContent = root.dataset.reveal === undefined ? say("Hiện số dư", "Show balances") : say("Làm mờ lại", "Blur again");
    }
    function set(on: boolean): void {
        saveSwitches({ ...readSwitches(), calm: on }); render();
        window.dispatchEvent(new CustomEvent(CALM_EVENT, { detail: { on } }));
    }
    trigger.onclick = () => set(root.dataset.calm !== "on");
    off.onclick = () => { set(false); trigger.focus(); };
    reveal.onclick = () => { root.toggleAttribute("data-reveal"); render(); };
    ask.onclick = () => { asked = (asked + 1) % reflectionQuestions.length; const item = reflectionQuestions[asked]; question.textContent = language === "en" ? item.en : item.vi; question.hidden = false; };
    window.addEventListener("storage", event => { if (event.key === CALM_KEY || event.key === null) { applySwitches(readSwitches()); render(); window.dispatchEvent(new CustomEvent(CALM_EVENT, { detail: { on: root.dataset.calm === "on" } })); } });
    // The shared workspace replaces <main> while starting; mount again once it is ready.
    window.addEventListener("mafiko:ready", render);
    render();
    return trigger;
}
