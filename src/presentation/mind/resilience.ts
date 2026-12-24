import { isValidCurrency, supportedCurrencies } from "../../domain/finance/currency.js";
import type { SupportedCurrencyCode } from "../../domain/finance/currency";
import { minorToDecimalString, sumMinor } from "../../domain/finance/money.js";
import { scenarioReflections } from "../../domain/mind/prompts.js";
import { scenarioKinds, simulateScenario } from "../../domain/planning/scenarios.js";
import type { ScenarioKind, ScenarioResult } from "../../domain/planning/scenarios";
import { mountSeriesChart } from "../charts/series-chart.js";
import { h, localDate } from "../shared/dom.js";
import { formatDisplayMoney, localizedError } from "../shared/localization.js";
import { moneyText, readMoney } from "../shared/money-entry.js";
import { moneyField } from "../shared/money-field.js";
import type { SectionView } from "./context";
import { pick, scenarioNames } from "./mind-words.js";

const defaults: Record<ScenarioKind, number> = { "income-drop": 30, "expense-rise": 20, "income-loss": 0, "asset-shift": 20, "income-rise": 50, windfall: 0 };
/** The last simulation of this visit; offered to the AI companion only when chosen. Never stored. */
export let lastScenario: Record<string, unknown> | undefined;
export const clearScenario = () => { lastScenario = undefined; };

export const resilienceSection: SectionView = context => {
    const { say, language, finance } = context;
    let code: SupportedCurrencyCode = finance?.currency ?? "VND", kind: ScenarioKind = "income-drop";
    const currency = h("select", { name: "currency", id: "scenario-currency" }, ...(finance?.currencies ?? supportedCurrencies).map(value => new Option(value, value)));
    currency.value = code;
    const money = (name: string, label: string, value: number | undefined) => {
        const input = h("input", { name, inputmode: "decimal", autocomplete: "off", required: true, value: value === undefined ? "" : moneyText(Math.max(0, value), code, language) });
        const row = h("label", {}, label, input); moneyField(input, () => code);
        return { input, row };
    };
    const stability = finance?.stability, health = finance?.data.health;
    const income = money("income", say("Thu nhập mỗi tháng", "Monthly income"), stability?.averageIncomeMinor), expense = money("expense", say("Chi phí mỗi tháng", "Monthly expenses"), stability?.averageExpenseMinor);
    const reserve = money("reserve", say("Tiền dùng được ngay", "Money available now"), health ? sumMinor([health.liquidNetMinor, health.savingsMinor]) : undefined), amount = money("amount", say("Khoản tiền nhận được", "Amount received"), undefined);
    const percent = h("input", { type: "number", name: "percent", min: 0, max: 1000, step: 1, inputmode: "numeric" }), months = h("input", { type: "number", name: "months", min: 1, max: 36, step: 1, value: 12, inputmode: "numeric" });
    const percentRow = h("label", {}, say("Mức thay đổi (%)", "Size of change (%)"), percent);
    const picker = h("div", { class: "scenario-picker", role: "radiogroup", "aria-label": say("Kịch bản", "Scenario") });
    for (const value of scenarioKinds) {
        const input = h("input", { type: "radio", name: "scenario", value }); input.checked = value === kind;
        input.onchange = () => { kind = value; sync(); if (output.childElementCount) run(); };
        picker.append(h("label", { class: "chip" }, input, h("span", { text: pick(scenarioNames[value], language) })));
    }
    const output = h("div", { id: "scenario-result", "aria-live": "polite" });
    function sync(): void {
        percent.value = String(defaults[kind]); percent.max = kind === "income-drop" || kind === "asset-shift" ? "100" : "1000";
        percentRow.hidden = kind === "income-loss" || kind === "windfall"; amount.row.hidden = kind !== "windfall"; amount.input.required = kind === "windfall";
    }
    function run(): void {
        const format = (value: number) => formatDisplayMoney(value, code, language);
        const digits = new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits ?? 0, short = new Intl.NumberFormat(language === "en" ? "en-US" : "vi-VN", { notation: "compact", maximumFractionDigits: 1 });
        let result: ScenarioResult;
        const inputs = () => ({ monthlyIncomeMinor: readMoney(income.input.value, code, "nonNegative"), monthlyExpenseMinor: readMoney(expense.input.value, code, "nonNegative"), reserveMinor: readMoney(reserve.input.value, code, "nonNegative"), amountMinor: kind === "windfall" ? readMoney(amount.input.value, code, "positive") : 0 });
        try { result = simulateScenario({ kind, ...inputs(), percent: Number(percent.value), months: Number(months.value), startMonth: localDate().slice(0, 7) }); }
        catch (error) { output.replaceChildren(); context.notify(localizedError(error, language), true); return; }
        const last = result.points[result.points.length - 1], question = scenarioReflections[kind];
        const monthText = (value: string) => value.slice(5) + "/" + value.slice(2, 4);
        const headline = result.shortfallMonth
            ? say(`Với giả định này, tiền dùng được sẽ cạn trong tháng ${monthText(result.shortfallMonth)}. Để đi hết ${months.value} tháng, mỗi tháng cần bớt chi hoặc có thêm khoảng ${format(result.monthlyGapMinor)}.`, `Under these assumptions, available money runs out in ${monthText(result.shortfallMonth)}. Lasting all ${months.value} months would take about ${format(result.monthlyGapMinor)} less spending or more income each month.`)
            : say(`Với giả định này, sau ${months.value} tháng bạn còn ${format(last.scenarioMinor)}.`, `Under these assumptions, ${format(last.scenarioMinor)} remains after ${months.value} months.`);
        const host = h("div");
        output.replaceChildren(h("p", { class: "assumption-tag", text: say("Kịch bản giả định, không phải dự báo", "A what-if scenario, not a forecast") }), h("p", { class: "lead", text: headline }), host,
            h("p", { class: "muted", text: say(`Cách tính: mỗi tháng cộng thu nhập ${format(result.incomeMinor)}, trừ chi phí ${format(result.expenseMinor)}, bắt đầu từ ${format(result.startingReserveMinor)}. Không tính lãi, lạm phát, thuế hay thay đổi hành vi.`, `Method: each month adds income of ${format(result.incomeMinor)} and subtracts expenses of ${format(result.expenseMinor)}, starting from ${format(result.startingReserveMinor)}. Interest, inflation, tax and behaviour changes are not included.`) }),
            h("blockquote", { text: language === "en" ? question.en : question.vi }));
        mountSeriesChart(host, { label: say("Tiền dùng được theo tháng", "Available money by month"), periods: result.points.map(point => monthText(point.month)), format, compact: value => short.format(value / 10 ** digits),
            series: [{ label: say("Nếu mọi thứ như hiện tại", "If nothing changes"), color: "var(--muted)", kind: "line", dashed: true, values: result.points.map(point => point.baselineMinor) }, { label: pick(scenarioNames[kind], language), color: "var(--mind)", kind: "line", values: result.points.map(point => point.scenarioMinor) }] });
        lastScenario = { kind, currency: code, months: Number(months.value), monthlyIncome: minorToDecimalString(result.incomeMinor, code), monthlyExpense: minorToDecimalString(result.expenseMinor, code), startingReserve: minorToDecimalString(result.startingReserveMinor, code), endingReserve: minorToDecimalString(last.scenarioMinor, code), shortfallMonth: result.shortfallMonth };
        context.notify("");
    }
    currency.onchange = () => { if (!isValidCurrency(currency.value)) return; if (finance) context.setCurrency(currency.value); else { code = currency.value; output.replaceChildren(); } };
    const form = h("form", { class: "mind-form", id: "scenario-form" }, picker, h("div", { class: "fields" }, h("label", {}, say("Tiền tệ", "Currency"), currency), income.row, expense.row, reserve.row, percentRow, amount.row, h("label", {}, say("Kéo dài (tháng)", "Duration (months)"), months)), h("div", { class: "actions" }, h("button", { type: "submit", text: say("Xem thử", "Try it") })));
    form.onsubmit = event => { event.preventDefault(); run(); };
    sync();
    return [h("section", { class: "mind-block" }, h("h2", { text: say("Sức bền tài chính", "Financial resilience") }), h("p", { class: "lead", text: say("Thử trước một kịch bản để khi nó đến, bạn đã từng nghĩ qua.", "Try a scenario now, so that if it comes you have already thought it through.") }),
        h("p", { class: "muted", text: stability ? say("Số điền sẵn là trung bình các tháng trọn vẹn trong sổ. Bạn sửa được hết.", "Prefilled with averages of complete months in your ledger. Change anything.") : say("Nhập số của bạn. Không có gì được lưu lại.", "Enter your own numbers. Nothing is saved.") }), form, output)];
};
