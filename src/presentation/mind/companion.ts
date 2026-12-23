import { buildCompanionPrompt, companionModes, deliverPrompt, grantConsent, manualHandoff, modeDefinitions, personalScopes } from "../../application/assistant/companion.js";
import type { CompanionConsent, CompanionMode, CompanionPrompt, CompanionScope, ScopeData } from "../../application/assistant/companion";
import { minorToDecimalString } from "../../domain/finance/money.js";
import { summarizeEmotions } from "../../domain/mind/insights.js";
import type { Bilingual } from "../../domain/mind/prompts";
import { h } from "../shared/dom.js";
import type { MindContext, SectionView } from "./context";
import { pick } from "./mind-words.js";
import { lastScenario } from "./resilience.js";

const scopeNames: Record<CompanionScope, Bilingual> = {
    totals: { vi: "Tổng tài sản, nợ và tài sản ròng", en: "Total assets, liabilities and net worth" },
    flows: { vi: "Tổng thu chi các tháng trọn vẹn", en: "Income and expense totals of complete months" },
    stability: { vi: "Các con số ổn định (trung bình, số tháng đủ chi)", en: "Stability figures (averages, months covered)" },
    scenario: { vi: "Kịch bản vừa thử", en: "The scenario you just tried" },
    emotions: { vi: "Số lần ghi từng cảm xúc", en: "How often each feeling was noted" },
    decisions: { vi: "10 quyết định gần nhất, gồm lý do và bài học bạn viết", en: "Your 10 latest decisions, including reasons and lessons you wrote" },
    values: { vi: "Các giá trị bạn đã chọn", en: "The values you chose" },
    focus: { vi: "Câu hướng tới lâu dài", en: "Your long-term sentence" },
};
/** Aggregates and authored text only: no account names, transaction notes or record ids. */
function collect(context: MindContext): ScopeData {
    const { finance, repository } = context, journal = repository.journal;
    const money = (value: number) => minorToDecimalString(value, finance!.currency);
    return {
        ...(finance ? {
            totals: { currency: finance.currency, assets: money(finance.data.total.assetsMinor), liabilities: money(finance.data.total.liabilitiesMinor), netWorth: money(finance.data.total.netWorthMinor), asOf: finance.data.asOf },
            flows: finance.history.map(flow => ({ month: flow.month, income: money(flow.incomeMinor), expense: money(flow.expenseMinor) })),
            stability: finance.stability ? { basisMonths: finance.stability.months, monthsCovered: finance.stability.monthsCovered, averageIncome: money(finance.stability.averageIncomeMinor), averageExpense: money(finance.stability.averageExpenseMinor), monthsWithSurplus: finance.stability.positiveMonths } : undefined,
        } : {}),
        scenario: lastScenario,
        emotions: summarizeEmotions(journal, [], []).map(({ emotion, count }) => ({ emotion, count })),
        decisions: journal.decisions.slice(-10).map(({ title, reason, emotion, options, risks, values, status, answers, outcome, lesson, at }) => ({ date: at.slice(0, 10), title, reason, emotion, options, risks, values, status, answers, outcome, lesson })),
        values: journal.values.map(item => item.value), focus: journal.longTermFocus,
    };
}

export const companionSection: SectionView = context => {
    const { say, language } = context;
    let mode: CompanionMode = "reflection", prompt: CompanionPrompt | undefined, consent: CompanionConsent | undefined, version = 0;
    const picker = h("div", { class: "mode-picker", role: "radiogroup", "aria-label": say("Chế độ", "Mode") }), scopes = h("fieldset", { class: "scope-list" });
    const question = h("textarea", { rows: 2, maxlength: 2000, name: "question" }), preview = h("textarea", { id: "companion-preview", readonly: true, rows: 14, "aria-label": say("Toàn bộ nội dung sẽ rời khỏi thiết bị nếu bạn dán đi", "The full text that would leave this device if you paste it") });
    const agree = h("input", { type: "checkbox", id: "companion-consent" }), copy = h("button", { type: "button", class: "primary", id: "companion-copy", text: say("Sao chép", "Copy") });
    const result = h("div", { class: "companion-result", hidden: true }, h("h3", { text: say("Đọc trước khi chia sẻ", "Read before sharing") }), preview, h("label", { class: "check" }, agree, h("span", { text: say("Tôi đã đọc và đồng ý sao chép đúng nội dung này để tự chia sẻ.", "I have read this exact text and agree to copy it to share myself.") })), h("div", { class: "actions" }, copy));
    const invalidate = () => { version++; prompt = undefined; consent = undefined; agree.checked = false; copy.disabled = true; result.hidden = true; preview.value = ""; };
    function drawScopes(): void {
        invalidate();
        const data = collect(context);
        scopes.replaceChildren(h("legend", { text: say("Chọn dữ liệu cho phép dùng", "Choose the data to allow") }), ...modeDefinitions[mode].scopes.map(scope => {
            const value = data[scope], missing = value === undefined || value === "" || Array.isArray(value) && !value.length;
            const input = h("input", { type: "checkbox", value: scope }); input.disabled = missing; input.onchange = invalidate;
            return h("label", { class: "check" }, input, h("span", {}, pick(scopeNames[scope], language), missing ? h("small", { text: " · " + say("chưa có", "not available") }) : personalScopes.includes(scope) ? h("small", { text: " · " + say("riêng tư", "private") }) : undefined));
        }));
    }
    for (const value of companionModes) {
        const input = h("input", { type: "radio", name: "companion-mode", value }), definition = modeDefinitions[value]; input.checked = value === mode;
        input.onchange = () => { mode = value; drawScopes(); };
        picker.append(h("label", { class: "mode-card" }, input, h("span", {}, h("strong", { text: pick(definition.name, language) }), h("small", { text: pick(definition.purpose, language) }))));
    }
    const form = h("form", { class: "mind-form", id: "companion-form" }, picker, scopes, h("label", {}, say("Điều bạn muốn hỏi (không bắt buộc)", "What you want to ask (optional)"), question), h("div", { class: "actions" }, h("button", { type: "submit", text: say("Xem trước nội dung", "Preview the text") })));
    question.oninput = invalidate;
    form.onsubmit = event => {
        event.preventDefault(); invalidate();
        const selected = [...scopes.querySelectorAll<HTMLInputElement>("input:checked")].map(input => input.value as CompanionScope);
        prompt = buildCompanionPrompt({ mode, language, scopes: selected, data: collect(context), question: question.value });
        preview.value = prompt.text; result.hidden = false; preview.focus({ preventScroll: true }); result.scrollIntoView({ block: "nearest" });
    };
    agree.onchange = async () => {
        consent = undefined; copy.disabled = true;
        const current = version, reviewed = prompt;
        if (!agree.checked || !reviewed) return;
        const granted = await grantConsent(reviewed, new Date().toISOString());
        if (current === version && agree.checked) { consent = granted; copy.disabled = false; }
    };
    const provider = manualHandoff(text => navigator.clipboard.writeText(text));
    copy.onclick = async () => {
        if (!prompt) return;
        try { await deliverPrompt(provider, prompt, consent); context.notify(say("Đã sao chép. Bạn tự dán vào trợ lý AI mình tin dùng.", "Copied. Paste it into an AI assistant you trust.")); }
        catch { preview.focus(); preview.select(); context.notify(say("Trình duyệt không cho sao chép tự động. Nội dung đã được chọn sẵn để bạn tự sao chép.", "Automatic copy is unavailable. The text is selected so you can copy it yourself."), true); }
    };
    drawScopes();
    return [h("section", { class: "mind-block" }, h("h2", { text: say("Người đồng hành phản biện", "A critical companion") }), h("p", { class: "lead", text: say("AI đặt câu hỏi, bạn quyết định. MafiKO không gửi gì đi: bạn chọn dữ liệu, đọc toàn bộ nội dung, rồi tự dán vào nơi mình muốn.", "The AI asks, you decide. MafiKO sends nothing: you choose the data, read the full text, then paste it wherever you like.") }), form, result)];
};
