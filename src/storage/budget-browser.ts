import { minorToDecimalString } from "../domain/finance/money.js";
import { formatDisplayMoney as formatMoney } from "../presentation/shared/localization.js";
import { parseMoneyInput } from "../presentation/shared/money-input.js";
import { isValidCurrency } from "../domain/finance/currency.js";
import type { Account } from "../domain/finance/account";
import { createLedgerView } from
    "../domain/finance/ledger-view.js";
import {
    summarizeBudget,
    createBudget,
} from "../domain/finance/budget.js";

import { openDatabase } from "./database.js";
import type { Budget } from "../domain/finance/budget";
import {
    populateCurrencySelect,
} from "../presentation/shared/currency-select.js";
import { FinanceService } from
    "../application/services/finance-service.js";

import { IndexedDbFinanceRepository } from
    "../infrastructure/indexeddb/finance-repository.js";
import { createCategoryCatalog } from
    "../domain/finance/category-catalog.js";

import { populateCategorySelect } from
    "../presentation/shared/category-select.js";

import {
    safeAddMinor,
    safeSubtractMinor,
    sumMinor,
} from "../domain/finance/money.js";

const monthInput =
    document.querySelector<HTMLInputElement>("#budget-month")!;

const currencySelect =
    document.querySelector<HTMLSelectElement>("#budget-currency")!;

const totals =
    document.querySelector<HTMLElement>("#budget-totals")!;

const list =
    document.querySelector<HTMLTableSectionElement>("#budget-list")!;

const status =
    document.querySelector<HTMLElement>("#budget-status")!;

const spending =
    document.querySelector<HTMLElement>(
        "#budget-spending"
    )!;

const alerts =
    document.querySelector<HTMLUListElement>(
        "#budget-alerts"
    )!;

const statusColors = {
    normal: "var(--positive)",
    warning: "#d97706",
    reached: "var(--negative)",
    exceeded: "var(--negative)",
};

function currentMonth(): string {
    const now = new Date();

    const month = String(
        now.getMonth() + 1
    ).padStart(2, "0");

    return `${now.getFullYear()}-${month}`;
}

const statusLabels = {
    normal: "Trong hạn mức",
    warning: "Sắp vượt",
    reached: "Hết ngân sách",
    exceeded: "Vượt ngân sách",
};

async function start() {
    const db = await openDatabase();

    const finance = new FinanceService(
        new IndexedDbFinanceRepository(db)
    );

    populateCurrencySelect(currencySelect);

    monthInput.value = currentMonth();

    let refreshVersion = 0;

    const budgetForm =
        document.querySelector<HTMLFormElement>(
            "#budget-form"
        )!;

    const budgetCategory =
        document.querySelector<HTMLSelectElement>(
            "#budget-category"
        )!;

    const budgetLimit =
        document.querySelector<HTMLInputElement>(
            "#budget-limit"
        )!;

    const budgetSave =
        document.querySelector<HTMLButtonElement>(
            "#budget-save"
        )!;

    let visibleBudgets = new Map<string, Budget>();

    let writing = false;
    let ready = false;

    async function refresh() {
        const version = ++refreshVersion;

        ready = false;
        budgetSave.disabled = true;
        visibleBudgets.clear();

        const month = monthInput.value;

        const currency =
            currencySelect.value as Account["currency"];

        list.replaceChildren();
        totals.textContent = "";
        alerts.replaceChildren();
        spending.textContent = "";
        status.textContent = "Đang đọc ngân sách...";

        if (!month) {
            status.textContent = "Hãy chọn tháng.";
            return;
        }

        const backup =
            await finance.getFinanceSnapshot();

        if (version !== refreshVersion) return;

        const ledgerView =
            createLedgerView(backup);

        const reportTransactions =
            ledgerView.getReportTransactions();

        const budgets = backup.budgets.filter(
            b => b.month === month &&
                b.currency === currency
        );

        const catalog = createCategoryCatalog(
            backup.categories
        );

        for (const budget of budgets) {

            catalog.get(
                budget.categoryId,
                "expense"
            );
        }

        populateCategorySelect(
            budgetCategory,
            catalog,
            "expense",
            {
                keepArchivedIds: budgets.map(
                    budget => budget.categoryId
                ),
            }
        );

        const money = (value: number) =>
            formatMoney(value, currency);

        let totalLimit = 0;
        let totalSpent = 0;

        for (const budget of budgets) {
            const summary = summarizeBudget(
                budget,
                backup.accounts,
                reportTransactions
            );

            totalLimit = safeAddMinor(
                totalLimit,
                budget.limitMinor
            );

            totalSpent = safeAddMinor(
                totalSpent,
                summary.spentMinor
            );

            const row = list.insertRow();

            const values = [
                catalog.getLabel(budget.categoryId),
                money(budget.limitMinor),
                money(summary.spentMinor),
                money(summary.remainingMinor),
                `${summary.usagePercent.toFixed(1)}%`,
                statusLabels[summary.status],
            ];

            for (const value of values) {
                row.insertCell().textContent = value;
            }

            const progressCell = row.cells[4];

            const progress = document.createElement("div");

            progress.className = "budget-progress";

            progress.setAttribute("role", "progressbar");
            progress.setAttribute("aria-label", "Mức sử dụng ngân sách");
            progress.setAttribute("aria-valuemin", "0");
            progress.setAttribute("aria-valuemax", "100");

            progress.setAttribute(
                "aria-valuenow",
                String(Math.max(0, Math.min(100, summary.usagePercent)))
            );

            progress.setAttribute(
                "aria-valuetext",
                `${summary.usagePercent.toFixed(1)}%`
            );

            const fill = document.createElement("div");

            fill.className = "budget-progress-fill";

            fill.style.width =
                `${Math.max(0, Math.min(100, summary.usagePercent))}%`;

            fill.style.backgroundColor =
                statusColors[summary.status];

            progress.append(fill);

            progressCell.append(progress);

            row.cells[5].className =
                `budget-${summary.status}`;

            if (summary.remainingMinor < 0) {
                row.cells[3].classList.add("budget-negative");
            }

            if (summary.status !== "normal") {
                const item = document.createElement("li");

                const name =
                    catalog.getLabel(budget.categoryId);

                item.className = `budget-${summary.status}`;

                switch (summary.status) {
                    case "warning":
                        item.textContent =
                            `${name}: Đã sử dụng ` +
                            `${summary.usagePercent.toFixed(1)}%. ` +
                            `Còn ${money(summary.remainingMinor)}.`;
                        break;

                    case "reached":
                        item.textContent =
                            `${name}: Đã sử dụng hết ngân sách.`;
                        break;

                    case "exceeded":
                        item.textContent =
                            `${name}: Vượt ngân sách ` +
                            `${money(-summary.remainingMinor)}.`;
                        break;
                }

                alerts.append(item);
            }

            const actions = row.insertCell();

            const editButton = document.createElement("button");

            editButton.type = "button";
            editButton.textContent = "Sửa";
            editButton.style.color = "var(--accent)";

            editButton.onclick = () => {
                if (writing) return;

                budgetCategory.value = budget.categoryId;
                budgetLimit.value = minorToDecimalString(budget.limitMinor, budget.currency);

                budgetLimit.focus();
            };

            const deleteButton = document.createElement("button");

            deleteButton.type = "button";
            deleteButton.textContent = "Xóa";
            deleteButton.style.color = "var(--negative)";
            deleteButton.style.marginLeft = "8px";

            deleteButton.onclick = async () => {
                if (writing) return;

                const confirmed = window.confirm(
                    `Xóa ngân sách "${catalog.getLabel(budget.categoryId)}"?\n\n` +
                    `Hạn mức: ${money(budget.limitMinor)}\n\n` +
                    "Các giao dịch thu chi vẫn được giữ nguyên."
                );

                if (!confirmed) return;

                await runBudgetWrite(
                    () => finance.deleteBudget(budget),
                    "Đã xóa ngân sách."
                );
            };

            actions.append(editButton, deleteButton);
        }

        totals.textContent =
            `Hạn mức: ${money(totalLimit)} · ` +
            `Đã sử dụng: ${money(totalSpent)} · ` +
            `Còn lại: ${money(
                safeSubtractMinor(
                    totalLimit,
                    totalSpent
                )
            )}`;

        const accountIds = new Set(
            backup.accounts
                .filter(a => a.currency === currency)
                .map(a => a.id)
        );

        const allExpenses = sumMinor(

            reportTransactions
                .filter(t =>

                    t.kind === "expense" &&

                    t.date.slice(0, 7) === month &&

                    accountIds.has(t.accountId)
                )
                .map(t => t.amountMinor)
        );

        const unbudgetedSpent =
            safeSubtractMinor(
                allExpenses,
                totalSpent
            );

        spending.textContent =
            `Tổng chi thực tế: ${money(allExpenses)} · ` +
            `Chi có ngân sách: ${money(totalSpent)} · ` +
            `Chi chưa có ngân sách: ${money(unbudgetedSpent)}`;

        if (unbudgetedSpent > 0) {
            const item = document.createElement("li");

            item.className = "budget-warning";

            item.textContent =
                `Có ${money(unbudgetedSpent)} chi tiêu ` +
                `chưa được lập ngân sách.`;

            alerts.append(item);
        }

        if (alerts.children.length === 0) {
            const item = document.createElement("li");

            item.className = "budget-normal";

            item.textContent = budgets.length === 0
                ? "Chưa thiết lập hạn mức ngân sách."
                : "Tất cả ngân sách đang trong hạn mức an toàn.";

            alerts.append(item);
        }

        if (budgets.length === 0) {
            const cell = list.insertRow().insertCell();

            cell.colSpan = 7;
            cell.textContent = "Chưa thiết lập ngân sách.";
        }

        status.textContent =
            `Có ${budgets.length} ngân sách.`;

        visibleBudgets = new Map(
            budgets.map(b => [b.id, b])
        );

        ready = true;
        budgetSave.disabled = writing;
    }

    function reportError(error: unknown) {
        status.textContent =
            error instanceof Error
                ? error.message
                : "Không đọc được ngân sách.";
    }

    async function runBudgetWrite(
        action: () => Promise<void>,
        successMessage: string,
    ) {
        if (writing) return;

        writing = true;

        budgetSave.disabled = true;
        monthInput.disabled = true;
        currencySelect.disabled = true;

        status.textContent = "Đang lưu dữ liệu...";

        try {
            await action();

            budgetLimit.value = "";

            try {
                await refresh();
                status.textContent = successMessage;
            } catch {
                status.textContent =
                    "Đã lưu nhưng chưa tải lại được dữ liệu.";
            }

        } catch (error) {
            await refresh().catch(reportError);
            reportError(error);

        } finally {
            writing = false;

            monthInput.disabled = false;
            currencySelect.disabled = false;
            budgetSave.disabled = !ready;
        }
    }

    budgetForm.onsubmit = async (event) => {
        event.preventDefault();

        if (writing || !ready) return;

        try {
            const currency = currencySelect.value;
            if (!isValidCurrency(currency)) throw new Error("Tiền tệ không được hỗ trợ.");
            const budget = createBudget(
                monthInput.value,
                currency,
                budgetCategory.value,
                parseMoneyInput(budgetLimit.value, currency)
            );

            const existing = visibleBudgets.get(budget.id);

            if (existing) {
                const confirmed = window.confirm(
                    "Ngân sách này đã tồn tại.\n\n" +
                    `Hạn mức cũ: ${formatMoney(existing.limitMinor, existing.currency)}\n` +
                    `Hạn mức mới: ${formatMoney(budget.limitMinor, budget.currency)}\n\n` +
                    "Xác nhận cập nhật?"
                );

                if (!confirmed) return;
            }

            await runBudgetWrite(
                () => finance.saveBudget(budget, existing),
                existing
                    ? "Đã cập nhật ngân sách."
                    : "Đã tạo ngân sách."
            );

        } catch (error) {
            reportError(error);
        }
    };

    monthInput.onchange = () => {
        budgetLimit.value = "";
        void refresh().catch(reportError);
    };

    currencySelect.onchange = () => {
        budgetLimit.value = "";
        void refresh().catch(reportError);
    };

    window.addEventListener("focus", () => {
        if (!writing) {
            void refresh().catch(reportError);
        }
    });

    document.addEventListener("visibilitychange", () => {
        if (
            document.visibilityState === "visible" &&
            !writing
        ) {
            void refresh().catch(reportError);
        }
    });

    await refresh();
}

start().catch(error => {
    status.textContent =
        error instanceof Error
            ? error.message
            : "Không mở được database.";
});