import { ask } from "../shared/ask.js";
import { addDecision, lifeValues, LIMITS, removeEntry, reviewDecision, settleDecision, updateDecision } from "../../domain/mind/journal.js";
import type { Decision, DecisionDraft, LifeValue } from "../../domain/mind/journal";
import { needsReview, pauseState } from "../../domain/mind/insights.js";
import { pauseQuestions } from "../../domain/mind/prompts.js";
import { h, localDate } from "../shared/dom.js";
import { formatBusinessDate } from "../shared/localization.js";
import { dateTime, emotionPicker, stamp, textField } from "./context.js";
import type { MindContext, SectionView } from "./context";
import { emotionNames, pick, valueNames } from "./mind-words.js";

const HOUR = 3_600_000;
const waits = [["", "Không đặt", "No waiting time", 0], ["1h", "1 giờ", "1 hour", HOUR], ["1d", "1 ngày", "1 day", 24 * HOUR], ["3d", "3 ngày", "3 days", 72 * HOUR], ["7d", "1 tuần", "1 week", 168 * HOUR], ["30d", "30 ngày", "30 days", 720 * HOUR]] as const;
const waitSelect = (say: MindContext["say"]) => h("select", { name: "wait" }, ...waits.map(([value, vi, en]) => new Option(say(vi, en), value)));
const waitUntil = (value: string) => { const found = waits.find(item => item[0] === value); return found?.[3] ? new Date(Date.now() + found[3]).toISOString() : undefined; };

function decisionForm(context: MindContext): HTMLElement {
    const { say, language } = context;
    const title = textField(say("Bạn định làm gì?", "What are you about to do?"), { name: "title", max: LIMITS.title, required: true });
    const reason = textField(say("Vì sao?", "Why?"), { name: "reason", rows: 2, max: LIMITS.text });
    const options = textField(say("Những phương án khác đã nghĩ tới", "Other options you considered"), { name: "options", rows: 2, max: LIMITS.text });
    const risks = textField(say("Điều gì có thể không như ý?", "What could go differently?"), { name: "risks", rows: 2, max: LIMITS.text });
    const feeling = emotionPicker("decision-emotion", language, say("Cảm xúc lúc này", "Feeling right now"));
    const chosen = new Set<LifeValue>();
    const values = h("fieldset", { class: "chip-set" }, h("legend", { text: say("Phục vụ giá trị nào? (không bắt buộc)", "Which values does it serve? (optional)") }), ...lifeValues.map(value => {
        const input = h("input", { type: "checkbox", value });
        input.onchange = () => { if (input.checked) chosen.add(value); else chosen.delete(value); };
        return h("label", { class: "chip" }, input, h("span", { text: pick(valueNames[value], language) }));
    }));
    const review = h("input", { type: "date", name: "review", min: localDate() });
    const important = h("input", { type: "checkbox", id: "decision-important" }), wait = waitSelect(say);
    const answers = pauseQuestions.map(question => ({ id: question.id, ...textField(language === "en" ? question.en : question.vi, { name: "answer-" + question.id, rows: 2, max: LIMITS.text }) }));
    const pause = h("div", { class: "pause-box", id: "pause-box" }, h("label", {}, say("Cho mình thời gian suy nghĩ", "Give myself time to think"), wait), ...answers.map(answer => answer.row),
        h("p", { class: "muted", text: say("Chỉ là lời nhắc cho chính bạn. MafiKO không khóa tiền và không chặn giao dịch nào.", "Only a note to yourself. MafiKO never locks money or blocks a transaction.") }));
    pause.hidden = true;
    important.onchange = () => { pause.hidden = !important.checked; };
    const form = h("form", { class: "mind-form", id: "decision-form" }, title.row, reason.row, feeling.group,
        h("details", {}, h("summary", { text: say("Thêm phương án, rủi ro, giá trị", "Add options, risks and values") }), options.row, risks.row, values),
        h("label", { class: "check" }, important, h("span", { text: say("Đây là quyết định quan trọng với tôi", "This decision is important to me") })), pause,
        h("label", {}, say("Ngày muốn nhìn lại kết quả (không bắt buộc)", "Date to look back at the result (optional)"), review),
        h("div", { class: "actions" }, h("button", { type: "submit", text: say("Lưu vào nhật ký quyết định", "Save to decision journal") })));
    form.onsubmit = event => {
        event.preventDefault();
        const emotion = feeling.value();
        if (!title.input.value.trim() || !emotion) { context.notify(say("Cần tên quyết định và một cảm xúc.", "A title and a feeling are needed."), true); return; }
        const pauseUntil = important.checked ? waitUntil(wait.value) : undefined;
        const draft: DecisionDraft = {
            title: title.input.value, reason: reason.input.value.trim(), options: options.input.value.trim(), risks: risks.input.value.trim(), emotion, values: [...chosen], important: important.checked,
            answers: important.checked ? Object.fromEntries(answers.filter(answer => answer.input.value.trim()).map(answer => [answer.id, answer.input.value.trim()])) : {},
            ...(pauseUntil ? { pauseUntil } : {}), ...(review.value ? { reviewOn: review.value } : {}),
        };
        void context.save(journal => addDecision(journal, draft, stamp()), say("Đã lưu quyết định.", "Decision saved."));
    };
    return form;
}

function decisionCard(context: MindContext, decision: Decision): HTMLElement {
    const { say, language } = context, now = new Date(), state = pauseState(decision, now), at = () => new Date().toISOString();
    const status = decision.status === "done" ? say("Đã thực hiện", "Went ahead") : decision.status === "declined" ? say("Đã không làm", "Decided not to")
        : state === "waiting" ? say("Đang suy nghĩ đến ", "Thinking until ") + dateTime(decision.pauseUntil!, language)
        : state === "elapsed" ? say("Đã hết thời gian suy nghĩ, tùy bạn quyết định", "Thinking time is over; it is up to you") : say("Đang cân nhắc", "Considering");
    const button = (text: string, act: () => void, cls?: string) => { const node = h("button", { type: "button", text, class: cls }); node.onclick = act; return node; };
    const line = (label: string, text: string | undefined) => text ? h("div", {}, h("dt", { text: label }), h("dd", { text })) : undefined;
    const before = h("dl", { class: "decision-facts" }, line(say("Lý do", "Reason"), decision.reason), line(say("Cảm xúc", "Feeling"), pick(emotionNames[decision.emotion], language)),
        line(say("Phương án khác", "Other options"), decision.options), line(say("Rủi ro đã thấy", "Risks seen"), decision.risks),
        line(say("Giá trị", "Values"), decision.values.map(value => pick(valueNames[value], language)).join(", ")),
        ...pauseQuestions.map(question => line(language === "en" ? question.en : question.vi, decision.answers[question.id])));
    const actions = h("div", { class: "actions" });
    let after: HTMLElement | undefined;
    if (decision.status === "considering") {
        actions.append(button(say("Tôi sẽ làm", "I will do it"), () => void context.save(journal => settleDecision(journal, decision.id, "done", at()), say("Đã ghi nhận lựa chọn của bạn.", "Your choice is recorded."))),
            button(say("Tôi không làm nữa", "I will not"), () => void context.save(journal => settleDecision(journal, decision.id, "declined", at()), say("Đã ghi nhận lựa chọn của bạn.", "Your choice is recorded."))));
        const wait = waitSelect(say); wait.setAttribute("aria-label", say("Thêm thời gian suy nghĩ", "More time to think"));
        wait.options[0].text = say("Cần thêm thời gian…", "Need more time…");
        wait.onchange = () => { const pauseUntil = waitUntil(wait.value); if (pauseUntil) void context.save(journal => updateDecision(journal, decision.id, { pauseUntil, important: true }, at()), say("Đã đặt thời gian suy nghĩ.", "Thinking time set.")); };
        actions.append(wait);
    } else {
        const outcome = textField(say("Thực tế đã diễn ra thế nào?", "What actually happened?"), { name: "outcome", rows: 2, max: LIMITS.text, value: decision.outcome });
        const lesson = textField(say("Điều rút ra cho lần sau", "What you take from it"), { name: "lesson", rows: 2, max: LIMITS.text, value: decision.lesson });
        const form = h("form", { class: "mind-form" }, outcome.row, lesson.row, h("div", { class: "actions" }, h("button", { type: "submit", text: say("Lưu phần nhìn lại", "Save the look back") })));
        form.onsubmit = event => { event.preventDefault(); void context.save(journal => reviewDecision(journal, decision.id, outcome.input.value, lesson.input.value, at()), say("Đã lưu phần nhìn lại.", "Look back saved.")); };
        const editor = h("details", {}, h("summary", { text: decision.reviewedAt ? say("Sửa phần nhìn lại", "Edit the look back") : say("Nhìn lại quyết định này", "Look back at this decision") }), form);
        editor.open = needsReview(decision, localDate(now));
        after = h("div", { class: "decision-after" }, decision.reviewedAt ? h("dl", { class: "decision-facts" }, line(say("Kết quả thực tế", "Actual result"), decision.outcome), line(say("Bài học", "Lesson"), decision.lesson), line(say("Nhìn lại lúc", "Looked back on"), dateTime(decision.reviewedAt, language))) : undefined, editor);
        actions.append(button(say("Mở lại", "Reopen"), () => void context.save(journal => settleDecision(journal, decision.id, "considering", at()), say("Đã mở lại.", "Reopened.")), "quiet"));
    }
    actions.append(button(say("Xóa", "Delete"), async () => { if (await ask({title:say("Xóa quyết định này?","Delete this decision?"),action:say("Xóa quyết định","Delete decision"),text:say("Quyết định và phần nhìn lại sẽ rời khỏi nhật ký. Không thể hoàn tác.","The decision and its review leave the journal. This cannot be undone."),danger:true})) void context.save(journal => removeEntry(journal, decision.id), say("Đã xóa.", "Deleted.")); }, "quiet"));
    // Side by side: what was believed then, and what is known now.
    return h("article", { class: "decision", "data-status": decision.status, "data-id": decision.id },
        h("header", {}, h("h3", { text: decision.title }), h("p", { class: "decision-status", text: status }), h("small", { text: say("Viết lúc ", "Written ") + dateTime(decision.at, language) + (decision.reviewOn ? " · " + say("nhìn lại ngày ", "look back on ") + formatBusinessDate(decision.reviewOn, language) : "") })),
        h("div", { class: "then-now" + (after ? "" : " only-then") }, h("div", {}, after ? h("h4", { text: say("Khi đó", "Then") }) : undefined, before), after ? h("div", {}, h("h4", { text: say("Bây giờ", "Now") }), after) : undefined), actions);
}

export const decisionsSection: SectionView = context => {
    const { say, repository } = context, today = localDate();
    const order = (decision: Decision) => needsReview(decision, today) ? 0 : decision.status === "considering" ? 1 : 2;
    const list = [...repository.journal.decisions].sort((a, b) => order(a) - order(b) || b.updatedAt.localeCompare(a.updatedAt));
    const details = h("details", { class: "composer" }, h("summary", { text: say("Ghi một quyết định mới", "Write down a new decision") }), decisionForm(context));
    details.open = list.length === 0;
    return [h("section", { class: "mind-block" }, h("h2", { text: say("Nhật ký quyết định", "Decision journal") }), h("p", { class: "lead", text: say("Ghi lại lúc chưa biết kết quả, để sau này so với điều đã thật sự diễn ra.", "Write it before you know the result, then compare it with what really happened.") }), details),
        h("section", { class: "mind-block decision-list" }, ...list.map(decision => decisionCard(context, decision)), list.length ? undefined : h("p", { class: "empty-note", text: say("Chưa có quyết định nào.", "No decisions yet.") }))];
};
