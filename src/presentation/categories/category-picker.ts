import type { CategoryRecord } from "../../domain/finance/category-catalog";
import { h } from "../shared/dom.js";
import { localizedError } from "../shared/localization.js";
import { uiIcon } from "../shared/ui-icons.js";
import { uiText } from "../shared/workspace-localization.js";
import { arrangeChoices, searchChoices, visibleChoices } from "./category-choices.js";
import type { CategoryChoice } from "./category-choices";

type Creator = (name: string) => Promise<string>;
const creators = new WeakMap<HTMLSelectElement, Creator>();
/** Lets a form add a missing category from the search box. The callback saves it, refills the select and returns its id. */
export function allowNewCategory(select: HTMLSelectElement, create: Creator): void { creators.set(select, create); }

const covers = new WeakMap<HTMLSelectElement, HTMLButtonElement>();
/** Searching only helps once a list no longer fits in one look. */
const SEARCH_FROM = 9;

/**
 * Turns a filled category select into a picker that shows main categories first
 * and opens sub-categories on demand. The select keeps the value, validation and
 * change events, so every form goes on working with it.
 */
export function asCategoryTree(select: HTMLSelectElement, records: readonly CategoryRecord[], paths = false): void {
    const options = Array.from(select.options), byId = new Map(options.map(option => [option.value, option]));
    const selected = select.value, arranged = arrangeChoices(records, new Set(byId.keys()));
    const names = new Map<string, number>();
    for (const choice of arranged) names.set(choice.name, (names.get(choice.name) ?? 0) + 1);
    for (const choice of arranged) {
        const option = byId.get(choice.id)!, archived = choice.archived ? uiText(" (Đã lưu trữ)", " (Archived)") : "";
        option.dataset.name = choice.name + archived;
        option.text = (paths || names.get(choice.name)! > 1 ? choice.path : choice.name) + archived;
        if (choice.parentId === undefined) delete option.dataset.parent; else option.dataset.parent = choice.parentId;
        select.append(option);
    }
    select.value = selected;
    if (covers.has(select)) describe(select);
    // A select made in code is placed in the page right after it is filled.
    else if (select.parentNode) mount(select); else queueMicrotask(() => { if (select.parentNode && !covers.has(select)) mount(select); });
}

function mount(select: HTMLSelectElement): void {
    const button = h("button", { type: "button", class: "category-open", "aria-haspopup": "dialog", "aria-expanded": "false" });
    const wrap = h("span", { class: "category-pick" });
    select.replaceWith(wrap); wrap.append(select, button);
    covers.set(select, button);
    // The button takes over for pointer, keyboard and screen readers; the select below still shows the value.
    select.tabIndex = -1; select.setAttribute("aria-hidden", "true");
    button.onclick = () => openPicker(select, button);
    button.onfocus = () => describe(select);
    select.addEventListener("change", () => describe(select));
    select.addEventListener("keydown", event => {
        if (!["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) return;
        event.preventDefault(); openPicker(select, button);
    });
    for (const label of select.labels) label.addEventListener("click", event => {
        if (wrap.contains(event.target as Node)) return;
        event.preventDefault(); button.focus();
    });
    describe(select);
}
function labelOf(select: HTMLSelectElement): string {
    const own = select.getAttribute("aria-label"), label = select.labels[0];
    if (own || !label) return own ?? uiText("Danh mục", "Category");
    const copy = label.cloneNode(true) as HTMLElement;
    for (const control of copy.querySelectorAll(".category-pick,select")) control.remove();
    return copy.textContent?.trim() || uiText("Danh mục", "Category");
}
function describe(select: HTMLSelectElement): void {
    const value = select.selectedOptions[0]?.text ?? "";
    covers.get(select)?.setAttribute("aria-label", labelOf(select) + (value ? ": " + value : ""));
}
function choicesOf(select: HTMLSelectElement): CategoryChoice[] {
    const choices: CategoryChoice[] = [], paths = new Map<string, string>(), depths = new Map<string, number>();
    for (const option of select.options) {
        if (option.disabled) continue;
        const parentId = option.dataset.parent, name = option.dataset.name ?? option.text;
        const depth = parentId === undefined ? 0 : (depths.get(parentId) ?? 0) + 1;
        const path = parentId === undefined ? name : (paths.get(parentId) ?? "") + " / " + name;
        paths.set(option.value, path); depths.set(option.value, depth);
        choices.push({ id: option.value, name, path, depth, archived: false, ...(parentId === undefined ? {} : { parentId }) });
    }
    return choices;
}

function openPicker(select: HTMLSelectElement, button: HTMLButtonElement): void {
    if (select.matches(":disabled") || document.getElementById("category-dialog")) return;
    const choices = choicesOf(select), byId = new Map(choices.map(choice => [choice.id, choice]));
    const expanded = new Set<string>([select.value]);
    for (let parent = byId.get(select.value)?.parentId; parent !== undefined; parent = byId.get(parent)?.parentId) expanded.add(parent);

    const title = labelOf(select), search = h("input", { type: "search", class: "category-search", placeholder: uiText("Tìm danh mục", "Search categories"), "aria-label": uiText("Tìm danh mục", "Search categories"), autocomplete: "off", enterkeyhint: "search" });
    const tree = h("div", { role: "tree", class: "category-tree", "aria-label": title });
    const empty = h("p", { class: "category-none", role: "status", hidden: true, text: uiText("Không có danh mục phù hợp.", "No matching categories.") });
    const create = creators.get(select), add = h("button", { type: "button", class: "quiet category-add", hidden: true });
    add.onclick = async () => {
        add.disabled = true;
        try { const id = await create!(search.value.trim()); dialog.close(); select.value = id; select.dispatchEvent(new Event("change", { bubbles: true })); }
        catch (error) { empty.hidden = false; empty.textContent = localizedError(error); add.disabled = false; }
    };
    const close = h("button", { type: "button", class: "category-close", "aria-label": uiText("Đóng", "Close") }, uiIcon("close"));
    const dialog = h("dialog", { id: "category-dialog", class: "category-dialog", "aria-label": title },
        h("div", { class: "category-head" }, h("strong", { text: title }), close), (choices.length >= SEARCH_FROM || creators.has(select)) && search, tree, empty, add);

    const pick = (id: string) => {
        dialog.close();
        if (select.value === id) return;
        select.value = id;
        select.dispatchEvent(new Event("input", { bubbles: true })); select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const items = () => Array.from(tree.querySelectorAll<HTMLElement>("[role=treeitem]"));
    const focus = (item: HTMLElement | undefined) => {
        if (!item) return;
        for (const other of items()) other.tabIndex = other === item ? 0 : -1;
        item.focus({ preventScroll: true }); item.scrollIntoView({ block: "nearest" });
    };
    const toggle = (id: string, open = !expanded.has(id)) => {
        if (open) expanded.add(id); else expanded.delete(id);
        draw(); focus(items().find(item => item.dataset.group === id));
    };
    function draw(): void {
        const query = search.value.trim(), rows = query ? searchChoices(choices, query) : visibleChoices(choices, expanded);
        tree.replaceChildren(...rows.map(row => {
            const { choice } = row, chosen = !row.group && choice.id === select.value;
            const text = h("span", { class: "category-name" }, row.whole ? uiText(`Chọn “${choice.name}”`, `Choose “${choice.name}”`) : choice.name,
                Boolean(query) && choice.parentId !== undefined && h("small", { text: choice.path }));
            const item = h("div", {
                role: "treeitem", tabindex: "-1", class: "category-row", "aria-level": String(row.level + 1), "aria-selected": String(chosen),
                "aria-expanded": row.group ? String(expanded.has(choice.id)) : undefined, "data-id": row.group ? undefined : choice.id, "data-group": row.group ? choice.id : undefined,
            }, row.group !== undefined && uiIcon("chevron"), text, row.group !== undefined && h("span", { class: "category-children", text: String(row.group), "aria-hidden": "true" }), chosen && uiIcon("check"));
            item.style.setProperty("--level", String(Math.min(row.level, 6)));
            item.onclick = () => row.group ? toggle(choice.id) : pick(choice.id);
            return item;
        }));
        empty.hidden = rows.length > 0; empty.textContent = uiText("Không có danh mục phù hợp.", "No matching categories.");
        // Offered only when that exact name does not exist yet.
        add.hidden = !create || !query || choices.some(choice => choice.name.toLocaleLowerCase("vi") === query.toLocaleLowerCase("vi")); add.disabled = false; add.textContent = uiText(`Tạo danh mục “${query}”`, `Create category “${query}”`);
        const first = items().find(item => item.getAttribute("aria-selected") === "true") ?? items()[0];
        if (first) first.tabIndex = 0;
    }
    search.oninput = draw;
    dialog.addEventListener("keydown", event => {
        const list = items(), at = list.indexOf(document.activeElement as HTMLElement), item = list[at];
        if (event.target === search) {
            if (event.key === "ArrowDown") { event.preventDefault(); focus(list[0]); }
            if (event.key === "Enter") { event.preventDefault(); if (search.value.trim()) (list[0] ?? (add.hidden ? undefined : add))?.click(); }
            return;
        }
        if (!item) return;
        const group = item.dataset.group, parent = byId.get(item.dataset.id ?? group ?? "")?.parentId;
        const moves: Record<string, () => void> = {
            ArrowDown: () => focus(list[at + 1]), ArrowUp: () => at === 0 && search.isConnected ? search.focus() : focus(list[at - 1]),
            Home: () => focus(list[0]), End: () => focus(list[list.length - 1]), Enter: () => item.click(), " ": () => item.click(),
            ArrowRight: () => { if (group === undefined) return; if (expanded.has(group)) focus(list[at + 1]); else toggle(group, true); },
            ArrowLeft: () => {
                if (group !== undefined && expanded.has(group)) { toggle(group, false); return; }
                const level = Number(item.getAttribute("aria-level"));
                if (parent !== undefined || level > 1) focus(list.slice(0, at).reverse().find(other => Number(other.getAttribute("aria-level")) < level));
            },
        };
        if (moves[event.key]) { event.preventDefault(); moves[event.key](); }
        // Typing goes straight to the search box.
        else if (search.isConnected && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) search.focus();
    });
    const place = () => {
        const anchor = button.getBoundingClientRect(), below = innerHeight - anchor.bottom - 14, above = anchor.top - 14, up = below < 260 && above > below;
        const width = Math.min(Math.max(anchor.width, 300), innerWidth - 24);
        dialog.style.setProperty("--pick-width", width + "px");
        dialog.style.setProperty("--pick-left", Math.max(12, Math.min(anchor.left, innerWidth - width - 12)) + "px");
        dialog.style.setProperty("--pick-top", up ? "auto" : anchor.bottom + 6 + "px");
        dialog.style.setProperty("--pick-bottom", up ? innerHeight - anchor.top + 6 + "px" : "auto");
        dialog.style.setProperty("--pick-height", Math.min(440, Math.max(up ? above : below, 200)) + "px");
    };
    close.onclick = () => dialog.close();
    dialog.addEventListener("click", event => {
        const box = dialog.getBoundingClientRect();
        if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) dialog.close();
    });
    dialog.addEventListener("close", () => {
        window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true);
        dialog.remove(); button.setAttribute("aria-expanded", "false"); describe(select);
        if (button.isConnected) button.focus({ preventScroll: true });
    }, { once: true });
    window.addEventListener("resize", place); window.addEventListener("scroll", place, true);
    draw(); place(); document.body.append(dialog); button.setAttribute("aria-expanded", "true"); dialog.showModal();
    focus(items().find(item => item.tabIndex === 0));
}
