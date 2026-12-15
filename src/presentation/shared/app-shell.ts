import { currentLanguage, readLanguagePreference, saveLanguagePreference, translate } from "./localization.js";
import type { Language, MessageKey } from "./localization";

const links: readonly [MessageKey, string][] = [
    ["home", "index.html"], ["accounts", "account-demo.html"], ["transactions", "transactions.html"],
    ["budgets", "budgets.html"], ["loans", "loans.html"], ["savings", "savings.html"], ["goals", "goals.html"], ["recurring", "recurring.html"], ["adjustments", "adjustments.html"], ["categories", "categories.html"],
    ["integrity", "integrity.html"], ["history", "history.html"],
];
const language = currentLanguage();
const nav = document.querySelector<HTMLElement>("#app-nav");
if (nav) {
    nav.lang = language;
    nav.classList.add("app-nav");
    const current = location.pathname.split("/").pop() || "index.html";
    for (const [key, href] of links) {
        const link = document.createElement("a");
        link.href = "./" + href;
        link.textContent = translate(key, language);
        if (current === href) link.setAttribute("aria-current", "page");
        nav.append(link);
    }
    const label = document.createElement("label");
    label.textContent = translate("language", language) + " ";
    const select = document.createElement("select");
    for (const [value, text] of [["auto", translate("auto", language)], ["vi", "Tiếng Việt"], ["en", "English"]]) {
        select.add(new Option(text, value));
    }
    select.value = readLanguagePreference();
    select.onchange = () => {
        saveLanguagePreference(select.value as Language | "auto");
        location.reload();
    };
    label.append(select);
    nav.append(label);
}
if (document.body.hasAttribute("data-localized-page")) document.documentElement.lang = language;
for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = node.dataset.i18n as MessageKey | undefined;
    if (key) node.textContent = translate(key, language);
}
