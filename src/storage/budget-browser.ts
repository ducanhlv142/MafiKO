import { localizedError } from "../presentation/shared/localization.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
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
    normal: uiText("Trong hạn mức","Within limit"),
    warning: uiText("Sắp vượt","Near limit"),
    reached: uiText("Hết ngân sách","Limit reached"),
    exceeded: uiText("Vượt ngân sách","Over limit"),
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
        status.textContent = uiText("Đang đọc ngân sách...","Reading budgets...");

        if (!month) {
            status.textContent = uiText("Hãy chọn tháng.","Select a month.");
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
            progress.setAttribute("aria-label", uiText("Mức sử dụng ngân sách","Budget usage"));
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
                            uiText(`${name}: Đã sử dụng ${summary.usagePercent.toFixed(1)}%. Còn ${money(summary.remainingMinor)}.`, `${name}: ${summary.usagePercent.toFixed(1)}% used. ${money(summary.remainingMinor)} remaining.`);
                        break;

                    case "reached":
                        item.textContent =
                            uiText(`${name}: Đã sử dụng hết ngân sách.`, `${name}: Budget fully used.`);
                        break;

                    case "exceeded":
                        item.textContent =
                            uiText(`${name}: Vượt ngân sách ${money(-summary.remainingMinor)}.`, `${name}: Over budget by ${money(-summary.remainingMinor)}.`);
                        break;
                }

                alerts.append(item);
            }

            const actions = row.insertCell();

            const editButton = document.createElement("button");

            editButton.type = "button";
            editButton.textContent = uiText("Sửa","Edit");
            editButton.style.color = "var(--accent)";

            editButton.onclick = () => {
                if (writing) return;

                budgetCategory.value = budget.categoryId;
                budgetLimit.value = minorToDecimalString(budget.limitMinor, budget.currency);

                budgetLimit.focus();
            };

            const deleteButton = document.createElement("button");

            deleteButton.type = "button";
            deleteButton.textContent = uiText("Xóa","Delete");
            deleteButton.style.color = "var(--negative)";
            deleteButton.style.marginLeft = "8px";

            deleteButton.onclick = async () => {
                if (writing) return;

                const confirmed = window.confirm(
                    uiText(`Xóa ngân sách "${catalog.getLabel(budget.categoryId)}"?\n\n`, `Delete budget "${catalog.getLabel(budget.categoryId)}"?\n\n`) +
                    uiText(`Hạn mức: ${money(budget.limitMinor)}\n\n`, `Limit: ${money(budget.limitMinor)}\n\n`) +
                    uiText("Các giao dịch thu chi vẫn được giữ nguyên.","Existing transactions are retained.")
                );

                if (!confirmed) return;

                await runBudgetWrite(
                    () => finance.deleteBudget(budget),
                    uiText("Đã xóa ngân sách.","Budget deleted.")
                );
            };

            actions.append(editButton, deleteButton);
        }

        totals.textContent =
            uiText(`Hạn mức: ${money(totalLimit)} · `, `Limit: ${money(totalLimit)} · `) +
            uiText(`Đã sử dụng: ${money(totalSpent)} · `, `Used: ${money(totalSpent)} · `) +
            `${uiText("Còn lại","Remaining")}: ${money(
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
            uiText(`Tổng chi thực tế: ${money(allExpenses)} · `, `Actual spending: ${money(allExpenses)} · `) +
            uiText(`Chi có ngân sách: ${money(totalSpent)} · `, `Budgeted spending: ${money(totalSpent)} · `) +
            uiText(`Chi chưa có ngân sách: ${money(unbudgetedSpent)}`, `Unbudgeted spending: ${money(unbudgetedSpent)}`);

        if (unbudgetedSpent > 0) {
            const item = document.createElement("li");

            item.className = "budget-warning";

            item.textContent =
                uiText(`Có ${money(unbudgetedSpent)} chi tiêu chưa được lập ngân sách.`, `${money(unbudgetedSpent)} in unbudgeted spending.`);

            alerts.append(item);
        }

        if (alerts.children.length === 0) {
            const item = document.createElement("li");

            item.className = "budget-normal";

            item.textContent = budgets.length === 0
                ? uiText("Chưa thiết lập hạn mức ngân sách.", "No budget limits set.")
                : uiText("Tất cả ngân sách đang trong hạn mức an toàn.","All budgets are within safe limits.");

            alerts.append(item);
        }

        if (budgets.length === 0) {
            const cell = list.insertRow().insertCell();

            cell.colSpan = 7;
            cell.textContent = uiText("Chưa thiết lập ngân sách.","No budgets yet.");
        }

        status.textContent =
            uiText(`Có ${budgets.length} ngân sách.`, `${budgets.length} budget${budgets.length===1?"":"s"}.`);

        visibleBudgets = new Map(
            budgets.map(b => [b.id, b])
        );

        ready = true;
        budgetSave.disabled = writing;
    }

    function reportError(error: unknown) {
        status.textContent =
            error instanceof Error ? localizedError(error) : uiText("Không đọc được ngân sách.","Could not read budgets.");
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

        status.textContent = uiText("Đang lưu dữ liệu...","Saving data...");

        try {
            await action();

            budgetLimit.value = "";

            try {
                await refresh();
                status.textContent = successMessage;
            } catch {
                status.textContent =
                    uiText("Đã lưu nhưng chưa tải lại được dữ liệu.","Saved, but data refresh failed.");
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
            if (!isValidCurrency(currency)) throw new Error(uiText("Tiền tệ không được hỗ trợ.","Unsupported currency."));
            const budget = createBudget(
                monthInput.value,
                currency,
                budgetCategory.value,
                parseMoneyInput(budgetLimit.value, currency)
            );

            const existing = visibleBudgets.get(budget.id);

            if (existing) {
                const confirmed = window.confirm(
                    uiText("Ngân sách này đã tồn tại.\n\n", "This budget already exists.\n\n") +
                    uiText(`Hạn mức cũ: ${formatMoney(existing.limitMinor, existing.currency)}\n`, `Previous limit: ${formatMoney(existing.limitMinor, existing.currency)}\n`) +
                    uiText(`Hạn mức mới: ${formatMoney(budget.limitMinor, budget.currency)}\n\n`, `New limit: ${formatMoney(budget.limitMinor, budget.currency)}\n\n`) +
                    uiText("Xác nhận cập nhật?","Confirm update?")
                );

                if (!confirmed) return;
            }

            await runBudgetWrite(
                () => finance.saveBudget(budget, existing),
                existing
                    ? uiText("Đã cập nhật ngân sách.","Budget updated.")
                    : uiText("Đã tạo ngân sách.","Budget created.")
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
        error instanceof Error ? localizedError(error) : uiText("Không mở được database.","Could not open database.");
});