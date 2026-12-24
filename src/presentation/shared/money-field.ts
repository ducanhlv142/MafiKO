import type { CurrencyCode } from "../../domain/finance/currency";
import { h } from "./dom.js";
import { currentLanguage, formatDisplayMoney } from "./localization.js";
import { groupMoneyText, likelyAmounts, moneyText, typedMoneyText } from "./money-entry.js";

/**
 * Makes an amount field easy to read and quick to fill: groups thousands while typing,
 * understands 50k and 1tr5, and offers the likely amount for a short number.
 */
export function moneyField(input: HTMLInputElement, currency: () => CurrencyCode | undefined): void {
    const language = currentLanguage(), wrap = h("span", { class: "money-field" });
    const offers = h("span", { class: "money-offers", "aria-hidden": "true", hidden: true });
    input.replaceWith(wrap); wrap.append(input, offers);
    const announce = () => { input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); };
    let writing = false;
    const write = (text: string) => { writing = true; input.value = text; writing = false; };
    const regroup = (deleting: boolean) => {
        const code = currency(); if (!code || writing) return;
        const before = input.value, grouped = typedMoneyText(before, deleting, code, language);
        if (grouped === before) return;
        const caret = input.selectionStart ?? before.length, digits = before.slice(0, caret).replace(/\D/g, "").length;
        write(grouped);
        if (document.activeElement !== input) return;
        let place = 0; for (let seen = 0; place < grouped.length && seen < digits; place++) if (/\d/.test(grouped[place])) seen++;
        try { input.setSelectionRange(place, place); } catch { /* Not a text field. */ }
    };
    const offer = () => {
        const code = currency(), amounts = code && document.activeElement === input ? likelyAmounts(input.value, code) : [];
        offers.hidden = amounts.length === 0;
        offers.replaceChildren(...amounts.map(amount => {
            const button = h("button", { type: "button", tabindex: "-1", text: formatDisplayMoney(amount, code!, language) });
            // Keep the focus in the field, so the phone keyboard stays where it is.
            button.onpointerdown = event => event.preventDefault();
            button.onclick = () => { write(moneyText(amount, code!, language)); announce(); offers.hidden = true; };
            return button;
        }));
    };
    input.addEventListener("input", event => { regroup(((event as InputEvent).inputType ?? "").startsWith("delete")); offer(); });
    input.addEventListener("focus", () => { if (input.value === "0") input.select(); offer(); });
    input.addEventListener("blur", () => {
        offers.hidden = true;
        const code = currency(); if (code) write(groupMoneyText(input.value, code, language));
    });
}
