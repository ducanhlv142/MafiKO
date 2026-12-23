import { allocateToValues } from "../../domain/mind/insights.js";
import { lifeValues, LIMITS, setIndependence, setValues } from "../../domain/mind/journal.js";
import type { LifeValue, ValueChoice } from "../../domain/mind/journal";
import { h } from "../shared/dom.js";
import { formatDisplayMoney } from "../shared/localization.js";
import { uiIcon } from "../shared/ui-icons.js";
import { textField } from "./context.js";
import type { SectionView } from "./context";
import { pick, valueNames } from "./mind-words.js";

export const valuesSection: SectionView = context => {
    const { say, language, repository, finance } = context, journal = repository.journal;
    const store = (values: ValueChoice[], done = say("Đã lưu.", "Saved.")) => void context.save(current => setValues(current, values), done);
    const name = (value: LifeValue) => pick(valueNames[value], language);

    const chips = h("fieldset", { class: "chip-set", id: "value-choices" }, h("legend", { text: say("Điều gì quan trọng với bạn?", "What matters to you?") }), ...lifeValues.map(value => {
        const input = h("input", { type: "checkbox", value }); input.checked = journal.values.some(item => item.value === value);
        input.onchange = () => store(input.checked ? [...journal.values, { value, categoryIds: [] }] : journal.values.filter(item => item.value !== value));
        return h("label", { class: "chip" }, input, h("span", { text: name(value) }));
    }));
    const ranked = h("ol", { class: "ranked" }, ...journal.values.map((item, index) => {
        const move = (step: number, icon: string, label: string) => {
            const button = h("button", { type: "button", class: "icon-button", "aria-label": label + ": " + name(item.value) }, uiIcon(icon));
            button.disabled = journal.values[index + step] === undefined;
            button.onclick = () => { const next = [...journal.values]; next.splice(index, 1); next.splice(index + step, 0, item); store(next); };
            return button;
        };
        return h("li", {}, h("span", { text: name(item.value) }), move(-1, "up", say("Quan trọng hơn", "More important")), move(1, "arrowdown", say("Ít quan trọng hơn", "Less important")));
    }));

    // Categories are assigned by the person; nothing is guessed from names.
    const blocks: Node[] = [];
    if (journal.values.length && finance) {
        const allocation = allocateToValues(journal, finance.data.categories), percent = new Intl.NumberFormat(language === "en" ? "en-US" : "vi-VN", { maximumFractionDigits: 0 });
        const money = (value: number) => formatDisplayMoney(value, finance.currency, language);
        const row = (label: string, amount: number, share: number, tone = "is-mind") => { const fill = h("i"); fill.style.width = share + "%"; return h("div", { class: "entry" }, h("div", {}, h("span", { text: label }), h("strong", { class: "num private-amount", text: money(amount) + " · " + percent.format(share) + "%" })), h("span", { class: "track " + tone, "aria-hidden": "true" }, fill)); };
        const rest = allocation.totalMinor > 0 ? allocation.unassignedMinor / allocation.totalMinor * 100 : 0;
        blocks.push(h("section", { class: "mind-block" }, h("h2", { text: say("Tháng này tiền đi về đâu", "Where this month's money went") }),
            allocation.totalMinor === 0 ? h("p", { class: "empty-note", text: say("Tháng này chưa có khoản chi nào.", "No expenses this month yet.") })
                : h("div", { id: "value-shares" }, ...allocation.shares.map(share => row(name(share.value), share.amountMinor, share.percent)), row(say("Chưa gắn với giá trị nào", "Not linked to a value"), allocation.unassignedMinor, rest, "is-plain")),
            h("p", { class: "muted", text: say("Đây là tấm gương, không phải bảng điểm. Chi cho giải trí có thể rất đáng; tiết kiệm nhiều không tự động là tốt.", "A mirror, not a scorecard. Spending on fun can be well worth it; saving more is not automatically better.") })));
        const categories = finance.snapshot.categories.filter(category => category.kind === "expense" && !category.archived);
        const list = h("div", { class: "assign-list" }, ...categories.map(category => {
            const select = h("select", {}, new Option(say("Chưa gắn", "Not linked"), ""), ...journal.values.map(item => new Option(name(item.value), item.value)));
            select.value = journal.values.find(item => item.categoryIds.includes(category.id))?.value ?? "";
            select.onchange = () => store(journal.values.map(item => ({ value: item.value, categoryIds: [...item.categoryIds.filter(id => id !== category.id), ...(item.value === select.value ? [category.id] : [])] })));
            return h("label", {}, category.name, select);
        }));
        blocks.push(h("details", { class: "mind-block", id: "value-assign" }, h("summary", { text: say("Gắn danh mục chi với giá trị", "Link expense categories to values") }), h("p", { class: "muted", text: say("Mỗi danh mục gắn với một giá trị để không cộng trùng.", "Each category links to one value so nothing is counted twice.") }), list));
    }

    const goal = journal.independence;
    const months = h("input", { type: "number", name: "months", min: 1, max: 1200, step: 1, inputmode: "numeric" }); months.value = goal ? String(goal.targetMonths) : "";
    const meaning = textField(say("Khi đạt được, điều gì sẽ khác?", "What would be different once you get there?"), { name: "meaning", max: LIMITS.focus, value: goal?.meaning });
    const form = h("form", { class: "mind-form", id: "independence-form" }, h("label", {}, say("Số tháng muốn sống thoải mái mà không cần thu nhập", "Months you would like to live comfortably without income"), months), meaning.row,
        h("div", { class: "actions" }, h("button", { type: "submit", text: say("Lưu mục tiêu", "Save goal") }), goal ? (() => { const clear = h("button", { type: "button", class: "quiet", text: say("Bỏ mục tiêu", "Remove goal") }); clear.onclick = () => void context.save(current => setIndependence(current, undefined), say("Đã bỏ.", "Removed.")); return clear; })() : undefined));
    form.onsubmit = event => {
        event.preventDefault();
        const targetMonths = Number(months.value);
        if (!Number.isInteger(targetMonths) || targetMonths < 1 || targetMonths > 1200) { context.notify(say("Nhập số tháng từ 1 đến 1200.", "Enter between 1 and 1200 months."), true); return; }
        void context.save(current => setIndependence(current, { targetMonths, meaning: meaning.input.value.trim() }), say("Đã lưu mục tiêu.", "Goal saved."));
    };
    const covered = finance?.stability?.monthsCovered;
    return [
        h("section", { class: "mind-block" }, h("h2", { text: say("Sống theo giá trị của mình", "Live by your own values") }), h("p", { class: "lead", text: say("Chọn vài điều bạn coi trọng nhất, rồi xem tiền của bạn có đang đi cùng hướng không.", "Choose the few things you care about most, then see whether your money points the same way.") }), chips,
            journal.values.length > 1 ? h("h3", { text: say("Thứ tự ưu tiên hiện tại", "Current order") }) : undefined, journal.values.length > 1 ? ranked : undefined),
        ...blocks,
        h("section", { class: "mind-block" }, h("h2", { text: say("Mục tiêu tự chủ tài chính", "Financial independence goal") }), h("p", { class: "lead", text: say("Tự chủ là do bạn định nghĩa. Một tháng dư dả cũng đã là một bước.", "Independence is yours to define. Even one covered month is a step.") }),
            covered !== undefined && covered !== null ? h("p", { text: say("Hiện tiền sẵn có đủ chi khoảng ", "Available money currently covers about ") + new Intl.NumberFormat(language === "en" ? "en-US" : "vi-VN").format(covered) + say(" tháng, tính theo chi phí trung bình.", " months at your average spending.") }) : undefined, form),
    ];
};
