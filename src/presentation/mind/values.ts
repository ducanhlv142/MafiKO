import { allocateToValues } from "../../domain/mind/insights.js";
import { lifeValues, LIMITS, setIndependence, setValues } from "../../domain/mind/journal.js";
import type { LifeValue, ValueChoice } from "../../domain/mind/journal";
import { arrangeChoices } from "../categories/category-choices.js";
import { h } from "../shared/dom.js";
import { formatDisplayMoney } from "../shared/localization.js";
import { uiIcon } from "../shared/ui-icons.js";
import { textField } from "./context.js";
import type { SectionView } from "./context";
import { pick, valueNames } from "./mind-words.js";

/** Links are saved one after another, so quick choices never overwrite each other. */
let queue: Promise<void> = Promise.resolve();

export const valuesSection: SectionView = context => {
    const { say, language, repository, finance } = context, journal = repository.journal;
    // Always built from the stored journal: categories may have been linked since this was drawn.
    const store = async (change: (values: ValueChoice[]) => ValueChoice[]) => {
        const draft = form.dataset.edited ? [months.value, meaning.input.value] : undefined;
        if (!await context.save(current => setValues(current, change(current.values)), say("Đã lưu.", "Saved.")) || !draft) return;
        const next = document.querySelector<HTMLFormElement>("#independence-form"); if (!next) return;
        (next.elements.namedItem("months") as HTMLInputElement).value = draft[0]; (next.elements.namedItem("meaning") as HTMLTextAreaElement).value = draft[1]; next.dataset.edited = "true";
    };
    const name = (value: LifeValue) => pick(valueNames[value], language);

    const chips = h("fieldset", { class: "chip-set", id: "value-choices" }, h("legend", { text: say("Điều gì quan trọng với bạn?", "What matters to you?") }), ...lifeValues.map(value => {
        const input = h("input", { type: "checkbox", value }); input.checked = journal.values.some(item => item.value === value);
        input.onchange = () => void store(values => input.checked ? [...values.filter(item => item.value !== value), { value, categoryIds: [] }] : values.filter(item => item.value !== value));
        return h("label", { class: "chip" }, input, h("span", { text: name(value) }));
    }));
    const ranked = h("ol", { class: "ranked", id: "value-order" }, ...journal.values.map((item, index) => {
        const move = (step: number, icon: string, label: string) => {
            const button = h("button", { type: "button", class: "icon-button", "aria-label": label + ": " + name(item.value) }, uiIcon(icon));
            button.disabled = journal.values[index + step] === undefined;
            button.onclick = () => void store(values => { const from = values.findIndex(other => other.value === item.value), next = [...values]; if (from < 0) return values; next.splice(from + step, 0, ...next.splice(from, 1)); return next; });
            return button;
        };
        return h("li", {}, h("span", { text: name(item.value) }), move(-1, "up", say("Quan trọng hơn", "More important")), move(1, "arrowdown", say("Ít quan trọng hơn", "Less important")));
    }));

    // Categories are assigned by the person; nothing is guessed from names.
    const blocks: Node[] = [];
    if (journal.values.length && finance) {
        const percent = new Intl.NumberFormat(language === "en" ? "en-US" : "vi-VN", { maximumFractionDigits: 0 });
        const money = (value: number) => formatDisplayMoney(value, finance.currency, language);
        const row = (label: string, amount: number, share: number, tone = "is-mind") => { const fill = h("i"); fill.style.width = share + "%"; return h("div", { class: "entry" }, h("div", {}, h("span", { text: label }), h("strong", { class: "num private-amount", text: money(amount) + " · " + percent.format(share) + "%" })), h("span", { class: "track " + tone, "aria-hidden": "true" }, fill)); };
        const drawShares = () => {
            const allocation = allocateToValues(repository.journal, finance.data.categories), rest = allocation.totalMinor > 0 ? allocation.unassignedMinor / allocation.totalMinor * 100 : 0;
            return allocation.totalMinor === 0 ? h("p", { class: "empty-note", text: say("Tháng này chưa có khoản chi nào.", "No expenses this month yet.") })
                : h("div", { id: "value-shares" }, ...allocation.shares.map(share => row(name(share.value), share.amountMinor, share.percent)), row(say("Chưa gắn với giá trị nào", "Not linked to a value"), allocation.unassignedMinor, rest, "is-plain"));
        };
        let shares: HTMLElement = drawShares();
        blocks.push(h("section", { class: "mind-block" }, h("h2", { text: say("Tháng này tiền đi về đâu", "Where this month's money went") }), shares,
            h("p", { class: "muted", text: say("Đây là tấm gương, không phải bảng điểm. Chi cho giải trí có thể rất đáng; tiết kiệm nhiều không tự động là tốt.", "A mirror, not a scorecard. Spending on fun can be well worth it; saving more is not automatically better.") })));
        const categories = finance.snapshot.categories.filter(category => category.kind === "expense" && !category.archived);
        const linked = (id: string) => repository.journal.values.find(item => item.categoryIds.includes(id))?.value ?? "";
        const progress = h("small", { id: "assign-progress" });
        const count = () => { const done = categories.filter(category => linked(category.id)).length; progress.textContent = say(`Đã gắn ${done}/${categories.length}`, `${done} of ${categories.length} linked`); };
        const selects = new Map<string, HTMLSelectElement>();
        /** Links several categories to one value in a single change. */
        const link = (ids: readonly string[], chosen: string, note: HTMLElement) => {
            note.textContent = "";
            queue = queue.then(async () => {
                const saved = await context.keep(current => setValues(current, current.values.map(item => ({ value: item.value, categoryIds: [...item.categoryIds.filter(other => !ids.includes(other)), ...(item.value === chosen ? ids : [])] }))));
                for (const id of ids) { const select = selects.get(id); if (select) select.value = linked(id); }
                if (!saved) return;
                note.textContent = say("Đã lưu", "Saved"); setTimeout(() => { note.textContent = ""; }, 2500);
                const next = drawShares(); shares.replaceWith(next); shares = next; count();
            });
        };
        const assign = (id: string, label: string, below: readonly string[] = []) => {
            const select = h("select", { "data-category": id }, new Option(say("Chưa gắn", "Not linked"), ""), ...journal.values.map(item => new Option(name(item.value), item.value)));
            const note = h("small", { class: "assign-note", role: "status", "data-quiet": true });
            select.value = linked(id); selects.set(id, select);
            // Saved in place: the list stays open, in position, ready for the next category.
            select.onchange = () => { link([id], select.value, note); showAll(); };
            const all = h("button", { type: "button", class: "quiet assign-all" });
            const showAll = () => {
                const chosen = select.selectedOptions[0]; all.hidden = !below.length || !select.value;
                all.textContent = say(`Dùng “${chosen?.text}” cho cả ${below.length} danh mục con`, `Use “${chosen?.text}” for all ${below.length} sub-categories`);
            };
            all.onclick = () => link([id, ...below], select.value, note); showAll();
            const field = h("label", {}, h("span", { class: "assign-label" }, label, note), select);
            return below.length ? h("div", { class: "assign-main" }, field, all) : field;
        };
        // Sub-categories sit under their main category; those without any follow.
        const arranged = arrangeChoices(categories, new Set(categories.map(category => category.id))), roots = arranged.filter(choice => choice.parentId === undefined);
        const under = (root: string) => { const from = arranged.findIndex(choice => choice.id === root); const rest = arranged.slice(from + 1), end = rest.findIndex(choice => choice.depth === 0); return end < 0 ? rest : rest.slice(0, end); };
        const groups = roots.filter(root => under(root.id).length), single = roots.filter(root => !under(root.id).length);
        const list = h("div", { class: "assign-groups" },
            ...groups.map(root => h("div", { class: "assign-group", role: "group", "aria-label": root.name }, assign(root.id, root.name, under(root.id).map(choice => choice.id)), h("div", { class: "assign-list" }, ...under(root.id).map(choice => assign(choice.id, choice.path.slice(root.path.length + 3)))))),
            single.length > 0 && h("div", { class: "assign-list" }, ...single.map(root => assign(root.id, root.name))));
        count();
        blocks.push(h("details", { class: "mind-block", id: "value-assign" }, h("summary", {}, say("Gắn danh mục chi với giá trị", "Link expense categories to values"), progress), h("p", { class: "muted", text: say("Mỗi danh mục gắn với một giá trị để không cộng trùng.", "Each category links to one value so nothing is counted twice.") }), list));
    }

    const goal = journal.independence;
    const months = h("input", { type: "number", name: "months", min: 1, max: 1200, step: 1, inputmode: "numeric" }); months.value = goal ? String(goal.targetMonths) : "";
    const meaning = textField(say("Khi đạt được, điều gì sẽ khác?", "What would be different once you get there?"), { name: "meaning", max: LIMITS.focus, value: goal?.meaning });
    const form = h("form", { class: "mind-form", id: "independence-form" }, h("label", {}, say("Số tháng muốn sống thoải mái mà không cần thu nhập", "Months you would like to live comfortably without income"), months), meaning.row,
        h("div", { class: "actions" }, h("button", { type: "submit", text: say("Lưu mục tiêu", "Save goal") }), goal ? (() => { const clear = h("button", { type: "button", class: "quiet", text: say("Bỏ mục tiêu", "Remove goal") }); clear.onclick = () => void context.save(current => setIndependence(current, undefined), say("Đã bỏ.", "Removed.")); return clear; })() : undefined));
    form.oninput = () => { form.dataset.edited = "true"; };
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
