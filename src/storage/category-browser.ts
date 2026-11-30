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

    return error instanceof Error
        ? error.message
        : "Không thực hiện được thao tác.";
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

    function confirmDiscardDraft(): boolean {

        if (
            editing === null &&
            nameInput.value.trim() === ""
        ) {
            return true;
        }

        return window.confirm(
            "Bỏ nội dung đang nhập hoặc chỉnh sửa?"
        );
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
            new Option("Không có", "")
        );

        for (const row of options) {

            const label = row.record.archived

                ? `${row.path} (Đã lưu trữ)`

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
    }

    // ====================================
    // FORM MANAGEMENT
    // ====================================

    function resetForm(): void {

        editing = null;

        form.reset();

        kindSelect.disabled = false;

        title.textContent = "Thêm danh mục";

        saveButton.textContent = "Thêm danh mục";

        cancelButton.hidden = true;

        renderParents("");
    }

    function openEdit(
        record: CategoryRecord
    ): void {

        if (busy || !ready) return;

        if (!confirmDiscardDraft()) return;

        // Keep the original record for conflict detection.

        editing = { ...record };

        title.textContent = "Chỉnh sửa danh mục";

        kindSelect.value = record.kind;

        kindSelect.disabled = true;

        nameInput.value = record.name;

        saveButton.textContent = "Lưu thay đổi";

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

        for (const item of visible) {

            const record = item.record;

            const row = list.insertRow();

            if (record.archived) {

                row.className = "archived";
            }

            // Category name and hierarchy.

            const nameCell = row.insertCell();

            nameCell.style.paddingLeft =
                `${12 + Math.min(item.depth, 8) * 18}px`;

            const name = document.createElement("strong");

            name.textContent =

                item.depth > 0

                    ? `↳ ${record.name}`

                    : record.name;

            nameCell.append(name);

            if (item.depth > 0) {

                const path =
                    document.createElement("small");

                path.className = "category-path";

                path.textContent = item.path;

                nameCell.append(path);
            }

            // Category kind.

            row.insertCell().textContent =

                record.kind === "income"

                    ? "Thu nhập"

                    : "Chi phí";

            // Category status.

            const stateCell = row.insertCell();

            stateCell.textContent =

                record.archived

                    ? "Đã lưu trữ"

                    : "Đang sử dụng";

            if (!record.archived) {

                stateCell.className = "active-label";
            }

            if (isProtectedCategory(record.id)) {

                stateCell.textContent +=
                    " · Hệ thống";
            }

            // Actions.

            const actionCell = row.insertCell();

            const actions =
                document.createElement("div");

            actions.className = "category-actions";

            const edit =
                document.createElement("button");

            edit.type = "button";

            edit.textContent = "Sửa";

            edit.onclick = () => openEdit(record);

            const archive =
                document.createElement("button");

            archive.type = "button";

            archive.textContent = record.archived

                ? "Khôi phục"

                : "Lưu trữ";

            if (
                !record.archived &&
                isProtectedCategory(record.id)
            ) {

                archive.disabled = true;

                archive.title =
                    "Danh mục tự động của hệ thống.";
            }

            archive.onclick = async () => {

                if (busy || !ready) return;

                const confirmed = window.confirm(

                    record.archived

                        ? `Khôi phục danh mục "${record.name}"?`

                        : `Lưu trữ danh mục "${record.name}"?\n\n` +
                        "Giao dịch và ngân sách cũ vẫn được giữ nguyên."
                );

                if (!confirmed) return;

                if (!confirmDiscardDraft()) return;

                await runWrite(

                    () => record.archived

                        ? finance.restoreCategory(record)

                        : finance.archiveCategory(record),

                    record.archived

                        ? "Đã khôi phục danh mục."

                        : "Đã lưu trữ danh mục."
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
                "Không tìm thấy danh mục phù hợp.";
        }

        count.textContent =
            `Hiển thị ${visible.length}/${records.length} danh mục.`;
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

        showStatus("Đang lưu dữ liệu...");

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
                    "Đã lưu, nhưng chưa tải lại được dữ liệu. " +
                    errorMessage(error),
                    "error"
                );
            }

        } catch (error) {

            // Preserve the draft if the write fails.

            showStatus(
                errorMessage(error) +
                " Nếu dữ liệu đã thay đổi, hãy tải lại trang.",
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
                "Hãy nhập tên danh mục.",
                "error"
            );

            return;
        }

        const parentId =
            parentSelect.value || undefined;

        const original = editing;

        const kind = readKind();

        if (original) {

            await runWrite(

                () => finance.updateCategory(
                    original,
                    {
                        name,
                        parentId,
                    }
                ),

                "Đã cập nhật danh mục."
            );

        } else {

            await runWrite(

                () => finance.createCategory(
                    kind,
                    name,
                    parentId
                ),

                "Đã tạo danh mục."
            );
        }
    };

    cancelButton.onclick = () => {

        if (busy) return;

        if (!confirmDiscardDraft()) return;

        resetForm();

        showStatus("Đã hủy chỉnh sửa.");
    };

    kindSelect.onchange = () => {

        renderParents("");
    };

    searchInput.oninput = renderList;

    kindFilter.onchange = renderList;

    statusFilter.onchange = renderList;

    reloadButton.onclick = async () => {

        if (busy) return;

        if (!confirmDiscardDraft()) return;

        busy = true;

        syncControls();

        try {

            await refresh();

            showStatus(
                "Đã tải lại danh mục.",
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
            `Đã tải ${records.length} danh mục.`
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