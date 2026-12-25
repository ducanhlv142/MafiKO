import { planCategoryPreset } from "../domain/finance/category-preset.js";
import { ask } from "../presentation/shared/ask.js";
import { localizedError } from "../presentation/shared/localization.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { openDatabase } from "./database.js";

import { FinanceService } from
    "../application/services/finance-service.js";

import { IndexedDbFinanceRepository } from
    "../infrastructure/indexeddb/finance-repository.js";

import type {
    CategoryRecord,
    CategoryKind,
} from "../domain/finance/category-catalog";

import {
    isProtectedCategory,
} from "../domain/finance/category-catalog.js";

import {
    buildCategoryTree,
    filterCategoryTree,
    getParentOptions,
} from "../presentation/categories/category-tree.js";

import { asCategoryTree } from "../presentation/categories/category-picker.js";
import { uiIcon } from "../presentation/shared/ui-icons.js";

import type {
    CategoryTreeRow,
    CategoryKindFilter,
    CategoryStatusFilter,
} from "../presentation/categories/category-tree";

const status = document.querySelector<HTMLElement>(
    "#category-status"
)!;

function showStatus(
    message: string,
    state: "normal" | "success" | "error" = "normal"
): void {

    status.textContent = message;

    status.className =

        state === "error"
            ? "status-error"

            : state === "success"
                ? "status-success"
                : "";
}

function errorMessage(error: unknown): string {

    return error instanceof Error ? localizedError(error) : uiText("Không thực hiện được thao tác.","The operation could not be completed.");
}

async function start() {

    const db = await openDatabase();

    const finance = new FinanceService(
        new IndexedDbFinanceRepository(db)
    );

    const controls =
        document.querySelector<HTMLFieldSetElement>(
            "#category-controls"
        )!;

    const form =
        document.querySelector<HTMLFormElement>(
            "#category-form"
        )!;

    const title =
        document.querySelector<HTMLElement>(
            "#category-form-title"
        )!;

    const kindSelect =
        document.querySelector<HTMLSelectElement>(
            "#category-kind"
        )!;

    const nameInput =
        document.querySelector<HTMLInputElement>(
            "#category-name"
        )!;

    const parentSelect =
        document.querySelector<HTMLSelectElement>(
            "#category-parent"
        )!;

    const saveButton =
        document.querySelector<HTMLButtonElement>(
            "#category-save"
        )!;

    const cancelButton =
        document.querySelector<HTMLButtonElement>(
            "#category-cancel"
        )!;

    const reloadButton =
        document.querySelector<HTMLButtonElement>(
            "#category-reload"
        )!;

    const searchInput =
        document.querySelector<HTMLInputElement>(
            "#category-search"
        )!;

    const kindFilter =
        document.querySelector<HTMLSelectElement>(
            "#category-filter-kind"
        )!;

    const statusFilter =
        document.querySelector<HTMLSelectElement>(
            "#category-filter-status"
        )!;

    const list =
        document.querySelector<HTMLTableSectionElement>(
            "#category-list"
        )!;

    const count =
        document.querySelector<HTMLElement>(
            "#category-count"
        )!;

    const totalStat =
        document.querySelector<HTMLElement>(
            "#category-total"
        )!;

    const activeStat =
        document.querySelector<HTMLElement>(
            "#category-active"
        )!;

    const archivedStat =
        document.querySelector<HTMLElement>(
            "#category-archived"
        )!;

    // ====================================
    // STATE
    // ====================================

    let records: CategoryRecord[] = [];

    let tree: CategoryTreeRow[] = [];

    /** Main categories whose children are showing. */
    const open = new Set<string>();

    const expandAll =
        document.querySelector<HTMLButtonElement>(
            "#category-expand"
        )!;

    let editing: CategoryRecord | null = null;

    let ready = false;

    let busy = false;

    function syncControls(): void {

        controls.disabled =
            busy || !ready;

        reloadButton.disabled = busy;
    }

    function readKind(): CategoryKind {

        return kindSelect.value === "income"
            ? "income"
            : "expense";
    }

    async function confirmDiscardDraft(): Promise<boolean> {

        if (
            editing === null &&
            nameInput.value.trim() === ""
        ) {
            return true;
        }

        return await ask({title:uiText("Bỏ phần đang nhập?","Discard what you typed?"),action:uiText("Bỏ","Discard"),text:uiText("Nội dung chưa lưu sẽ mất.","Unsaved content will be lost."),cancel:uiText("Tiếp tục sửa","Keep editing"),danger:true});
    }

    // ====================================
    // PARENT SELECT
    // ====================================

    function renderParents(
        selectedId = parentSelect.value
    ): void {

        const options = getParentOptions(

            tree,

            readKind(),

            editing ?? undefined
        );

        parentSelect.replaceChildren(
            new Option(uiText("Không có","None"), "")
        );

        for (const row of options) {

            const label = row.record.archived

                ? uiText(`${row.path} (Đã lưu trữ)`, `${row.path} (Archived)`)

                : row.path;

            parentSelect.add(
                new Option(
                    label,
                    row.record.id
                )
            );
        }

        if (
            options.some(
                row => row.record.id === selectedId
            )
        ) {
            parentSelect.value = selectedId;
        } else {
            parentSelect.value = "";
        }

        asCategoryTree(parentSelect, records, true);
    }

    // ====================================
    // FORM MANAGEMENT
    // ====================================

    function resetForm(): void {

        editing = null;

        form.reset();

        kindSelect.disabled = false;

        title.textContent = uiText("Thêm danh mục","Add category");

        saveButton.textContent = uiText("Thêm danh mục","Add category");

        cancelButton.hidden = true;

        renderParents("");
    }

    async function openEdit(
        record: CategoryRecord
    ): Promise<void> {

        if (busy || !ready) return;

        if (!await confirmDiscardDraft()) return;

        // Keep the original record for conflict detection.

        editing = { ...record };

        title.textContent = uiText("Chỉnh sửa danh mục","Edit category");

        kindSelect.value = record.kind;

        kindSelect.disabled = true;

        nameInput.value = record.name;

        saveButton.textContent = uiText("Lưu thay đổi","Save changes");

        cancelButton.hidden = false;

        renderParents(
            record.parentId ?? ""
        );

        nameInput.focus();
    }

    // ====================================
    // STATISTICS
    // ====================================

    function renderStats(): void {

        const archived = records.filter(
            record => record.archived
        ).length;

        totalStat.textContent =
            String(records.length);

        activeStat.textContent =
            String(records.length - archived);

        archivedStat.textContent =
            String(archived);
    }

    // ====================================
    // CATEGORY LIST
    // ====================================

    function renderList(): void {

        list.replaceChildren();

        const visible = filterCategoryTree(

            tree,

            kindFilter.value as CategoryKindFilter,

            statusFilter.value as CategoryStatusFilter,

            searchInput.value
        );

        const matched = new Set(visible.map(row => row.record.id));

        const children = new Map<string, number>();

        for (const { record } of visible) if (record.parentId !== undefined)
            children.set(record.parentId, (children.get(record.parentId) ?? 0) + 1);

        // Search results are never hidden inside a closed group.

        const searching = searchInput.value.trim() !== "";

        const shown = new Set<string>();

        const groups = visible.filter(row => children.has(row.record.id));

        expandAll.hidden = searching || groups.length === 0;

        const allOpen = groups.every(row => open.has(row.record.id));

        expandAll.textContent = allOpen ? uiText("Thu gọn hết","Collapse all") : uiText("Mở hết","Expand all");

        expandAll.onclick = () => {

            for (const row of groups) if (allOpen) open.delete(row.record.id); else open.add(row.record.id);

            renderList();
        };

        for (const item of visible) {

            const record = item.record;

            // A child sits under its parent only when the parent is listed too.

            const nested = record.parentId !== undefined && matched.has(record.parentId);

            if (nested && !searching && !(shown.has(record.parentId!) && open.has(record.parentId!))) continue;

            shown.add(record.id);

            const row = list.insertRow();

            if (record.archived) {

                row.className = "archived";
            }

            // Category name and hierarchy.

            const nameCell = row.insertCell();

            const line = document.createElement("div");

            line.className = "category-line";

            line.style.setProperty("--level", String(nested ? Math.min(item.depth, 8) : 0));

            const name = document.createElement("strong");

            name.textContent = record.name;

            const count = children.get(record.id);

            if (count && !searching) {

                const expanded = open.has(record.id);

                const toggle = document.createElement("button");

                toggle.type = "button";

                toggle.className = "category-toggle";

                toggle.dataset.group = record.id;

                toggle.setAttribute("aria-expanded", String(expanded));

                const badge = document.createElement("span");

                badge.className = "category-children";

                badge.textContent = String(count);

                badge.title = uiText(`${count} danh mục con`, `${count} sub-categories`);

                toggle.append(uiIcon("chevron"), name, badge);

                toggle.onclick = () => {

                    if (expanded) open.delete(record.id); else open.add(record.id);

                    renderList();

                    list.querySelector<HTMLElement>(`[data-group="${CSS.escape(record.id)}"]`)?.focus();
                };

                line.append(toggle);

            } else line.append(name);

            nameCell.append(line);

            if (record.parentId !== undefined && !nested) {

                const path =
                    document.createElement("small");

                path.className = "category-path";

                path.textContent = item.path;

                nameCell.append(path);
            }

            if (record.archived || isProtectedCategory(record.id)) {

                // Stands in for the status column on narrow screens.

                const note = document.createElement("small");

                note.className = "category-note";

                note.textContent = record.archived ? uiText("Đã lưu trữ","Archived") : uiText("Hệ thống","System");

                nameCell.append(note);
            }

            // Category kind.

            const kindCell = row.insertCell();

            kindCell.className = "category-kind-cell";

            kindCell.textContent =

                record.kind === "income"

                    ? uiText("Thu nhập","Income")

                    : uiText("Chi phí","Expense");

            // Category status.

            const stateCell = row.insertCell();

            stateCell.classList.add("category-state-cell");

            stateCell.textContent =

                record.archived

                    ? uiText("Đã lưu trữ","Archived")

                    : uiText("Đang sử dụng","Active");

            if (!record.archived) {

                stateCell.classList.add("active-label");
            }

            if (isProtectedCategory(record.id)) {

                stateCell.textContent +=
                    uiText(" · Hệ thống"," · System");
            }

            // Actions.

            const actionCell = row.insertCell();

            const actions =
                document.createElement("div");

            actions.className = "category-actions";

            const edit =
                document.createElement("button");

            edit.type = "button";

            edit.textContent = uiText("Sửa","Edit");

            edit.onclick = () => openEdit(record);

            const archive =
                document.createElement("button");

            archive.type = "button";

            archive.textContent = record.archived

                ? uiText("Khôi phục","Restore")

                : uiText("Lưu trữ","Archive");

            if (
                !record.archived &&
                isProtectedCategory(record.id)
            ) {

                archive.disabled = true;

                archive.title =
                    uiText("Danh mục tự động của hệ thống.","System category.");
            }

            archive.onclick = async () => {

                if (busy || !ready) return;

                const confirmed = await ask(record.archived?{title:uiText("Dùng lại danh mục này?","Restore this category?"),details:[[uiText("Danh mục","Category"),record.name]],action:uiText("Dùng lại","Restore")}:{title:uiText("Lưu trữ danh mục này?","Archive this category?"),text:uiText("Danh mục không còn hiện khi ghi mới. Giao dịch và ngân sách cũ vẫn giữ nguyên.","It no longer appears for new records. Existing transactions and budgets are kept."),details:[[uiText("Danh mục","Category"),record.name]],action:uiText("Lưu trữ","Archive")});

                if (!confirmed) return;

                if (!await confirmDiscardDraft()) return;

                await runWrite(

                    () => record.archived

                        ? finance.restoreCategory(record)

                        : finance.archiveCategory(record),

                    record.archived

                        ? uiText("Đã khôi phục danh mục.", "Category restored.")

                        : uiText("Đã lưu trữ danh mục.","Category archived.")
                );
            };

            actions.append(edit, archive);

            actionCell.append(actions);
        }

        if (visible.length === 0) {

            const cell =
                list.insertRow().insertCell();

            cell.colSpan = 4;

            cell.textContent =
                uiText("Không tìm thấy danh mục phù hợp.","No matching categories.");
        }

        count.textContent =
            uiText(`Hiển thị ${visible.length}/${records.length} danh mục.`, `Showing ${visible.length}/${records.length} categories.`);
    }

    // ====================================
    // READ ENGINE
    // ====================================

    async function refresh(): Promise<void> {

        ready = false;

        syncControls();

        const next = await finance.listCategories();

        const nextTree = buildCategoryTree(next);

        records = next;

        tree = nextTree;

        resetForm();

        renderStats();

        renderList();

        ready = true;

        syncControls();
    }

    // ====================================
    // ATOMIC WRITE ENGINE
    // ====================================

    async function runWrite(
        action: () => Promise<void>,
        successMessage: string
    ): Promise<void> {

        if (busy || !ready) return;

        busy = true;

        syncControls();

        showStatus(uiText("Đang lưu dữ liệu...","Saving data..."));

        try {

            await action();

            // Write has committed successfully.

            try {

                await refresh();

                showStatus(
                    successMessage,
                    "success"
                );

            } catch (error) {

                ready = false;

                showStatus(
                    uiText("Đã lưu, nhưng chưa tải lại được dữ liệu. ","Saved, but data refresh failed. ") +
                    errorMessage(error),
                    "error"
                );
            }

        } catch (error) {

            // Preserve the draft if the write fails.

            showStatus(
                errorMessage(error) +
                uiText(" Nếu dữ liệu đã thay đổi, hãy tải lại trang."," If data changed, reload the page."),
                "error"
            );

        } finally {

            busy = false;

            syncControls();
        }
    }

    // ====================================
    // FORM SUBMISSION
    // ====================================

    form.onsubmit = async event => {

        event.preventDefault();

        if (busy || !ready) return;

        const name = nameInput.value.trim();

        if (!name) {

            showStatus(
                uiText("Hãy nhập tên danh mục.","Enter category name."),
                "error"
            );

            return;
        }

        const parentId =
            parentSelect.value || undefined;

        const original = editing;

        const kind = readKind();

        // Show where the category went.

        for (let id = parentId; id !== undefined; id = records.find(record => record.id === id)?.parentId) open.add(id);

        if (original) {

            await runWrite(

                () => finance.updateCategory(
                    original,
                    {
                        name,
                        parentId,
                    }
                ),

                uiText("Đã cập nhật danh mục.","Category updated.")
            );

        } else {

            await runWrite(

                () => finance.createCategory(
                    kind,
                    name,
                    parentId
                ),

                uiText("Đã tạo danh mục.","Category created.")
            );
        }
    };

    document.querySelector<HTMLButtonElement>("#category-preset")!.onclick = async () => {
        if (busy || !ready) return;
        try {
            const expected = records.map(record => ({ ...record }));
            const plan = planCategoryPreset(expected);
            const expense = plan.created.filter(record => record.kind === "expense").length;
            const income = plan.created.length - expense;
            const skipped = (plan.archived || plan.blocked)
                ? uiText(` Giữ nguyên ${plan.archived} mục đã lưu trữ; bỏ qua ${plan.blocked} mục con của nhóm đã lưu trữ.`,
                    ` Kept ${plan.archived} archived categories; skipped ${plan.blocked} children of archived groups.`)
                : "";
            if (!plan.created.length) {
                showStatus(uiText("Không có danh mục mới cần thêm.", "No new categories to add.") + skipped, "success");
                return;
            }
            if (!await confirmDiscardDraft()) return;
            if (!await ask({
                title: uiText("Thêm bộ danh mục đầy đủ?", "Apply complete category preset?"),
                text: uiText(
                    "Chỉ thêm mục còn thiếu vào sổ hiện tại. Không thay đổi tên, nhóm cha, trạng thái hay lịch sử của mục đã có. Bộ danh mục bằng tiếng Việt.",
                    "Only missing categories are added to this ledger. Existing names, parents, status and history stay unchanged. The preset uses Vietnamese names."),
                details: [
                    [uiText("Chi phí mới", "New expense categories"), String(expense)],
                    [uiText("Thu nhập mới", "New income categories"), String(income)],
                    [uiText("Đang có", "Already present"), String(plan.existing)],
                    [uiText("Đã lưu trữ (giữ nguyên)", "Archived (unchanged)"), String(plan.archived)],
                    [uiText("Bỏ qua do nhóm đã lưu trữ", "Skipped under archived groups"), String(plan.blocked)],
                ],
                action: uiText(`Thêm ${plan.created.length} danh mục`, `Add ${plan.created.length} categories`),
                cancel: uiText("Hủy", "Cancel"),
            })) return;
            await runWrite(
                () => finance.applyCategoryPreset(expected),
                uiText(`Đã thêm ${plan.created.length} danh mục mới.`, `Added ${plan.created.length} new categories.`) + skipped
            );
        } catch (error) {
            showStatus(errorMessage(error), "error");
        }
    };

    cancelButton.onclick = async () => {

        if (busy) return;

        if (!await confirmDiscardDraft()) return;

        resetForm();

        showStatus(uiText("Đã hủy chỉnh sửa.","Editing canceled."));
    };

    kindSelect.onchange = () => {

        renderParents("");
    };

    searchInput.oninput = renderList;

    kindFilter.onchange = renderList;

    statusFilter.onchange = renderList;

    reloadButton.onclick = async () => {

        if (busy) return;

        if (!await confirmDiscardDraft()) return;

        busy = true;

        syncControls();

        try {

            await refresh();

            showStatus(
                uiText("Đã tải lại danh mục.","Categories refreshed."),
                "success"
            );

        } catch (error) {

            showStatus(
                errorMessage(error),
                "error"
            );

        } finally {

            busy = false;

            syncControls();
        }
    };

    // ====================================
    // INITIAL LOAD
    // ====================================

    busy = true;

    syncControls();

    try {

        await refresh();

        showStatus(
            uiText(`Đã tải ${records.length} danh mục.`, `Loaded ${records.length} categories.`)
        );

    } catch (error) {

        showStatus(
            errorMessage(error),
            "error"
        );

    } finally {

        busy = false;

        syncControls();
    }
}

void start().catch(error => {

    showStatus(
        errorMessage(error),
        "error"
    );
});