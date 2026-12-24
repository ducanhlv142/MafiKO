import { ask } from "../shared/ask.js";
import { reviewMonth, summarizeEmotions } from "../../domain/mind/insights.js";
import { addReflection, emotions, LIMITS, removeEntry } from "../../domain/mind/journal.js";
import { reflectionQuestions } from "../../domain/mind/prompts.js";
import { addMonths } from "../../domain/planning/cash-flow.js";
import { h, localDate } from "../shared/dom.js";
import { dateTime, stamp } from "./context.js";
import type { SectionView } from "./context";
import { emotionNames, pick } from "./mind-words.js";

let question = Math.floor(Date.now() / 86400000) % reflectionQuestions.length;

export const reflectionSection: SectionView = context => {
    const { say, language, repository, finance } = context, journal = repository.journal, locale = language === "en" ? "en-US" : "vi-VN";
    const prompt = h("p", { class: "prompt", id: "reflection-prompt" }), text = h("textarea", { name: "reflection", rows: 8, maxlength: LIMITS.reflection, "aria-labelledby": "reflection-prompt", placeholder: say("Viết tự do. Chỉ mình bạn đọc.", "Write freely. Only you will read this.") });
    let guided = true;
    const paint = () => { prompt.textContent = guided ? pick(reflectionQuestions[question], language) : say("Hôm nay bạn muốn viết gì?", "What would you like to write today?"); };
    const other = h("button", { type: "button", class: "quiet", text: say("Câu khác", "Another question") }), free = h("button", { type: "button", class: "quiet", text: say("Viết tự do", "Write freely") });
    other.onclick = () => { guided = true; question = (question + 1) % reflectionQuestions.length; paint(); };
    free.onclick = () => { guided = false; paint(); text.focus(); };
    paint();
    const form = h("form", { class: "mind-form", id: "reflection-form" }, prompt, h("div", { class: "actions prompt-actions" }, other, free), text, h("div", { class: "actions" }, h("button", { type: "submit", text: say("Cất vào nhật ký", "Keep in journal") })));
    form.onsubmit = event => {
        event.preventDefault();
        if (!text.value.trim()) { context.notify(say("Chưa có gì để lưu.", "There is nothing to save yet."), true); return; }
        void context.save(current => addReflection(current, { text: text.value, ...(guided ? { promptId: reflectionQuestions[question].id } : {}) }, stamp()), say("Đã cất vào nhật ký.", "Kept in your journal."));
    };

    // Month review: plain counts and the person's own words.
    const now = localDate().slice(0, 7), months = Array.from({ length: 12 }, (_, index) => addMonths(now, -index));
    const name = (month: string) => new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month + "-01T00:00:00Z"));
    const select = h("select", { id: "review-month", "aria-label": say("Tháng", "Month") }, ...months.map(month => new Option(name(month), month))), summary = h("div", { id: "month-review" });
    const drawReview = () => {
        const review = reviewMonth(journal, select.value), { decisions } = review;
        if (!review.checkIns && !review.reflections && !decisions.opened && !decisions.done && !decisions.declined && !decisions.reviewed) { summary.replaceChildren(h("p", { class: "empty-note", text: say("Tháng này chưa có ghi chép.", "Nothing was written this month.") })); return; }
        const fact = (label: string, value: number) => h("div", {}, h("dt", { text: label }), h("dd", { class: "num", text: String(value) }));
        const felt = summarizeEmotions(journal, finance?.snapshot.transactions ?? [], finance?.snapshot.accounts ?? [], select.value);
        summary.replaceChildren(h("dl", { class: "facts" }, fact(say("Lần ghi cảm xúc", "Check-ins"), review.checkIns), fact(say("Quyết định mở ra", "Decisions opened"), decisions.opened), fact(say("Có dành thời gian suy nghĩ", "Given time to think"), decisions.paused), fact(say("Đã làm", "Went ahead"), decisions.done), fact(say("Đã thôi", "Decided not to"), decisions.declined), fact(say("Đã nhìn lại", "Looked back on"), decisions.reviewed)),
            ...(felt.length ? [h("p", { text: say("Cảm xúc đã ghi: ", "Feelings noted: ") + felt.map(item => pick(emotionNames[item.emotion], language).toLocaleLowerCase(locale) + " (" + item.count + ")").join(", ") + "." })] : []),
            ...(review.lessons.length ? [h("h3", { text: say("Bài học bạn đã viết", "Lessons you wrote") }), h("ul", { class: "plain-list" }, ...review.lessons.map(item => h("li", {}, h("span", { text: item.lesson }), h("small", { text: item.title }))))] : []));
    };
    select.onchange = drawReview; drawReview();

    // Six months of feelings as a table of dots: change over time without a trend line or score.
    const span = Array.from({ length: 6 }, (_, index) => addMonths(now, index - 5));
    const counts = span.map(month => new Map(summarizeEmotions(journal, [], [], month).map(item => [item.emotion, item.count])));
    const used = emotions.filter(emotion => counts.some(month => month.has(emotion)));
    const grid = h("table", { id: "feeling-months" }, h("thead", {}, h("tr", {}, h("th", { scope: "col", text: say("Cảm xúc", "Feeling") }), ...span.map(month => h("th", { scope: "col", text: month.slice(5) + "/" + month.slice(2, 4) })))),
        h("tbody", {}, ...used.map(emotion => h("tr", {}, h("th", { scope: "row", text: pick(emotionNames[emotion], language) }), ...counts.map(month => {
            const count = month.get(emotion) ?? 0, dot = h("i", { class: "dot", "aria-hidden": "true" });
            dot.style.setProperty("--size", Math.min(26, count ? 7 + Math.sqrt(count) * 5 : 0) + "px");
            return h("td", {}, dot, h("span", { class: "num", text: count ? String(count) : "–" }));
        })))));

    const entries = [...journal.reflections].sort((a, b) => b.at.localeCompare(a.at));
    return [
        h("section", { class: "mind-block quiet-space" }, h("h2", { text: say("Không gian phản tư", "Reflection space") }), form),
        h("section", { class: "mind-block" }, h("div", { class: "workspace-heading" }, h("h2", { text: say("Nhìn lại một tháng", "Look back at a month") }), select), summary),
        used.length ? h("section", { class: "mind-block" }, h("h2", { text: say("Sáu tháng gần đây", "The last six months") }), h("div", { class: "table-scroll", tabindex: 0 }, grid), h("p", { class: "muted", text: say("Số lần bạn đã ghi. Không phải thước đo sức khỏe tinh thần.", "How often you wrote each one down. Not a measure of mental health.") })) : h("span", { hidden: true }),
        h("section", { class: "mind-block" }, h("h2", { text: say("Những trang đã viết", "Earlier pages") }), entries.length ? h("div", { class: "pages" }, ...entries.map(entry => {
            const asked = reflectionQuestions.find(item => item.id === entry.promptId), remove = h("button", { type: "button", class: "quiet", text: say("Xóa trang này", "Delete this page") });
            remove.onclick = async () => { if (await ask({title:say("Xóa trang này?","Delete this page?"),action:say("Xóa trang","Delete page"),text:say("Không thể hoàn tác.","This cannot be undone."),danger:true})) void context.save(current => removeEntry(current, entry.id), say("Đã xóa.", "Deleted.")); };
            return h("details", {}, h("summary", {}, dateTime(entry.at, language), h("small", { text: " · " + (asked ? pick(asked, language) : entry.text.slice(0, 60)) })), h("p", { class: "page-text", text: entry.text }), remove);
        })) : h("p", { class: "empty-note", text: say("Chưa có trang nào.", "No pages yet.") })),
    ];
};
