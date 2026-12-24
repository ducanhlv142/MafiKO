import { ask } from "../shared/ask.js";
import { addCheckIn, LIMITS, removeEntry, setFocus } from "../../domain/mind/journal.js";
import type { CheckIn } from "../../domain/mind/journal";
import { CALM_EVENT } from "../shared/calm-mode.js";
import { h } from "../shared/dom.js";
import { formatBusinessDate, formatDisplayMoney } from "../shared/localization.js";
import { dateTime, emotionPicker, stamp, textField } from "./context.js";
import type { MindContext, SectionView } from "./context";
import { emotionLine, emotionNames, pick } from "./mind-words.js";

const phases: Record<CheckIn["phase"], [string, string]> = { before: ["Trước một quyết định", "Before a decision"], after: ["Sau một quyết định", "After a decision"], general: ["Lúc này, nói chung", "Right now, in general"] };

/** Recent expenses offered for linking. Only the id is saved in the journal. */
/** A note is optional, so the category stands in for a missing one. */
const nameOf = (entry: { note: string; categoryId?: string }, categories: readonly { id: string; name: string }[]) => entry.note || (categories.find(category => category.id === entry.categoryId)?.name ?? "—");
function transactionField(context: MindContext) {
    const { finance, say, language } = context;
    if (!finance) return undefined;
    const accounts = new Map(finance.snapshot.accounts.map(account => [account.id, account]));
    const recent = finance.snapshot.transactions.filter(entry => entry.kind === "expense" && !entry.refundOfId).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40);
    if (!recent.length) return undefined;
    const select = h("select", { name: "transaction" }, new Option(say("Không liên kết", "Not linked"), ""));
    for (const entry of recent) select.add(new Option(formatBusinessDate(entry.date, language) + " · " + nameOf(entry, finance.snapshot.categories) + " · " + formatDisplayMoney(entry.amountMinor, accounts.get(entry.accountId)!.currency, language), entry.id));
    return { select, row: h("label", {}, say("Giao dịch liên quan (không bắt buộc)", "Related transaction (optional)"), select) };
}

export const todaySection: SectionView = context => {
    const { say, language, repository, finance } = context, journal = repository.journal;
    const feeling = emotionPicker("checkin-emotion", language, say("Bạn đang cảm thấy thế nào?", "How do you feel?"));
    const phase = h("div", { class: "segmented", role: "radiogroup", "aria-label": say("Thời điểm", "Timing") });
    for (const [value, [vi, en]] of Object.entries(phases)) {
        const input = h("input", { type: "radio", name: "checkin-phase", value }); input.checked = value === "general";
        phase.append(h("label", {}, input, h("span", { text: say(vi, en) })));
    }
    const note = textField(say("Ghi thêm nếu muốn", "Add a note if you like"), { name: "note", rows: 3, max: LIMITS.text });
    const linked = transactionField(context);
    const form = h("form", { class: "mind-form", id: "checkin-form" }, feeling.group, phase, note.row, linked?.row, h("div", { class: "actions" }, h("button", { type: "submit", text: say("Ghi lại", "Save check-in") })));
    form.onsubmit = event => {
        event.preventDefault();
        const emotion = feeling.value();
        if (!emotion) { context.notify(say("Chọn một cảm xúc, hoặc “Chưa xác định được”.", "Choose a feeling, or “Not sure yet”."), true); return; }
        const timing = (new FormData(form).get("checkin-phase") ?? "general") as CheckIn["phase"], transactionId = linked?.select.value;
        void context.save(current => addCheckIn(current, { phase: timing, emotion, note: note.input.value, ...(transactionId ? { transactionId } : {}) }, stamp()), say("Đã ghi vào nhật ký.", "Saved to your journal."));
    };

    // Long-term focus: the sentence Calm Mode shows instead of the chart.
    const focus = textField(say("Một câu về điều bạn hướng tới lâu dài", "One sentence about what you are building toward"), { name: "focus", max: LIMITS.focus, value: journal.longTermFocus, hint: say("Hiện trên trang tổng quan khi bật Calm Mode.", "Shown on the dashboard while Calm Mode is on.") });
    const focusForm = h("form", { class: "mind-form", id: "focus-form" }, focus.row, h("div", { class: "actions" }, h("button", { type: "submit", text: say("Lưu câu này", "Save sentence") })));
    focusForm.onsubmit = event => { event.preventDefault(); void context.save(current => setFocus(current, focus.input.value), say("Đã lưu.", "Saved.")); };
    const calm = h("button", { type: "button", id: "mind-calm" });
    const paintCalm = () => { const on = document.documentElement.dataset.calm === "on"; calm.textContent = on ? say("Tắt Calm Mode", "Turn off Calm Mode") : say("Bật Calm Mode", "Turn on Calm Mode"); };
    calm.onclick = () => document.querySelector<HTMLButtonElement>("#app-calm")?.click();
    const listener = () => { if (!calm.isConnected) { window.removeEventListener(CALM_EVENT, listener); return; } paintCalm(); };
    window.addEventListener(CALM_EVENT, listener); paintCalm();

    const notes = new Map(finance?.snapshot.transactions.map(entry => [entry.id, nameOf(entry, finance.snapshot.categories)]));
    const recent = [...journal.checkIns].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
    const list = h("ul", { class: "entry-list" }, ...recent.map(entry => {
        const remove = h("button", { type: "button", class: "quiet", text: say("Xóa", "Delete"), "aria-label": say("Xóa lần ghi lúc ", "Delete check-in from ") + dateTime(entry.at, language) });
        remove.onclick = async () => { if (await ask({title:say("Xóa lần ghi này?","Delete this check-in?"),action:say("Xóa lần ghi","Delete check-in"),text:say("Không thể hoàn tác.","This cannot be undone."),danger:true})) void context.save(current => removeEntry(current, entry.id), say("Đã xóa.", "Deleted.")); };
        const related = entry.transactionId && notes.get(entry.transactionId);
        return h("li", {}, emotionLine(entry.emotion), h("div", {}, h("strong", { text: pick(emotionNames[entry.emotion], language) }), h("small", { text: dateTime(entry.at, language) + " · " + say(...phases[entry.phase]) + (related ? " · " + related : "") }), entry.note ? h("p", { text: entry.note }) : undefined), remove);
    }));
    return [
        h("section", { class: "mind-block" }, h("h2", { text: say("Dừng lại một nhịp", "Pause for a moment") }), h("p", { class: "lead", text: say("Gọi tên cảm xúc đã là đủ. Không có câu trả lời đúng, và bạn luôn có thể bỏ qua.", "Naming the feeling is enough. There is no right answer, and you can always skip.") }), form),
        h("section", { class: "mind-block" }, h("h2", { text: say("Điều không đổi", "What stays the same") }), focusForm, h("p", {}, say("Calm Mode làm mờ số dư và tạm nghỉ biểu đồ ngắn hạn. Nợ và cảnh báo vẫn hiện. ", "Calm Mode blurs balances and rests short-term charts. Debts and warnings stay visible. ")), calm),
        h("section", { class: "mind-block" }, h("h2", { text: say("Những lần ghi gần đây", "Recent check-ins") }), recent.length ? list : h("p", { class: "empty-note", text: say("Chưa có lần ghi nào.", "No check-ins yet.") })),
    ];
};
