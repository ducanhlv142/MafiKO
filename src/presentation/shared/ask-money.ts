import type { CurrencyCode } from "../../domain/finance/currency";
import { ask } from "./ask.js";
import type { Question } from "./ask";
import { h } from "./dom.js";
import { localizedError } from "./localization.js";
import type { MoneyInputMode } from "./money-input";
import { readMoney } from "./money-entry.js";
import { moneyField } from "./money-field.js";
import { uiText } from "./workspace-localization.js";

/** Asks for one amount. Resolves to undefined when the person changes their mind. */
export async function askMoney(question: Omit<Question, "field"> & { label: string; currency: CurrencyCode; value?: string; mode?: MoneyInputMode }): Promise<number | undefined> {
    const input = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", name: "ask-amount" }), node = h("label", {}, question.label, input);
    input.value = question.value ?? ""; moneyField(input, () => question.currency);
    const read = () => readMoney(input.value, question.currency, question.mode);
    const answer = await ask({ ...question, field: { node, focus: input, check() { try { read(); return undefined; } catch (error) { return error instanceof Error ? localizedError(error) : uiText("Số tiền không hợp lệ.", "Invalid amount."); } } } });
    return answer ? read() : undefined;
}
