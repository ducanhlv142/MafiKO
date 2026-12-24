import { ask } from "../presentation/shared/ask.js";
import { currentLanguage, localizedError } from "../presentation/shared/localization.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { formatDisplayMoney as formatMoney } from "../presentation/shared/localization.js";
import { moneyText, readMoney } from "../presentation/shared/money-entry.js";
import { moneyField } from "../presentation/shared/money-field.js";
import { cardButton, recordCard } from "../presentation/shared/record-card.js";
import { h } from "../presentation/shared/dom.js";
import type { CategoryRecord } from "../domain/finance/category-catalog";
import { isValidCurrency } from "../domain/finance/currency.js";
import type { Account } from "../domain/finance/account";
import { createLedgerView } from
    "../domain/finance/ledger-view.js";
import {
    budgetCategories,
    nestedBudgets,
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

    const budgetChildren = document.querySelector<HTMLInputElement>("#budget-children")!, childrenLabel = document.querySelector<HTMLElement>("#budget-children-label")!, budgetCopy = document.querySelector<HTMLButtonElement>("#budget-copy")!;
    let records: readonly CategoryRecord[] = [], shownFor: string | undefined;
    const previousMonth = (month: string) => { const [year, number] = month.split("-").map(Number); return number === 1 ? `${String(year - 1).padStart(4, "0")}-12` : `${String(year).padStart(4, "0")}-${String(number - 1).padStart(2, "0")}`; };

    /** Only a category with something below it needs the choice. New budgets start with everything included. */
    function showChildrenOption() {
        const id = budgetCategory.value, existing = [...visibleBudgets.values()].find(budget => budget.categoryId === id);
        childrenLabel.hidden = !records.some(record => record.parentId === id && !record.archived);
        // Re-reading the page must not undo a choice made for the same category.
        if (shownFor !== id) budgetChildren.checked = existing ? existing.includeChildren === true : true;
        shownFor = id;
    }
    budgetCategory.addEventListener("change", showChildrenOption);
    moneyField(budgetLimit, () => isValidCurrency(currencySelect.value) ? currencySelect.value : undefined);

    function editBudget(budget: Budget) {
        budgetCategory.value = budget.categoryId; budgetCategory.dispatchEvent(new Event("change"));
        budgetLimit.value = moneyText(budget.limitMinor, budget.currency, currentLanguage());
        budgetForm.scrollIntoView({ block: "center" }); budgetLimit.focus({ preventScroll: true }); budgetLimit.select();
    }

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
        const nested = nestedBudgets(budgets, backup.categories), budgeted = new Set<string>();

        for (const budget of budgets) {
            const summary = summarizeBudget(budget, backup.accounts, reportTransactions, backup.categories);
            const inside = nested.has(budget.id), name = catalog.getLabel(budget.categoryId);
            if (!inside) totalLimit = safeAddMinor(totalLimit, budget.limitMinor);
            for (const id of budgetCategories(budget, backup.categories)) budgeted.add(id);

            // What the sub-categories spent is shown even when the budget leaves it out.
            const below = budget.includeChildren ? 0 : summarizeBudget({ ...budget, includeChildren: true }, backup.accounts, reportTransactions, backup.categories).spentMinor - summary.spentMinor;
            const facts: [string, string][] = [[uiText("Hạn mức","Limit"), money(budget.limitMinor)], [uiText("Đã chi","Spent"), `${money(summary.spentMinor)} (${summary.usagePercent.toFixed(1)}%)`]];
            if (below !== 0) facts.push([uiText("Danh mục con (chưa tính)","Sub-categories (not counted)"), money(below)]);

            const remove = async () => {
                if (writing || !await ask({title:uiText("Xóa ngân sách này?","Delete this budget?"),action:uiText("Xóa ngân sách","Delete budget"),text:uiText("Các giao dịch thu chi vẫn được giữ nguyên.","Your transactions are kept."),details:[[uiText("Danh mục","Category"),name],[uiText("Hạn mức","Limit"),money(budget.limitMinor)]],danger:true})) return;
                await runBudgetWrite(() => finance.deleteBudget(budget), uiText("Đã xóa ngân sách.","Budget deleted."));
            };
            const over = summary.remainingMinor < 0;
            list.append(recordCard({
                title: name,
                about: [budget.includeChildren ? uiText("Gồm danh mục con","Includes sub-categories") : "", inside ? uiText("Nằm trong ngân sách của danh mục lớn","Inside the main category's budget") : ""].filter(Boolean).join(" · ") || undefined,
                badge: { text: statusLabels[summary.status], tone: summary.status === "normal" ? "good" : summary.status === "warning" ? "warn" : "bad" },
                main: { label: over ? uiText("Vượt","Over by") : uiText("Còn lại","Left"), value: money(Math.abs(summary.remainingMinor)) },
                progress: { percent: summary.usagePercent, label: uiText("Mức sử dụng ngân sách","Budget usage"), tone: summary.status === "normal" ? "good" : summary.status === "warning" ? "warn" : "bad" },
                facts,
                actions: [
                    ...(below !== 0 ? [cardButton(uiText("Tính cả danh mục con","Count sub-categories"), () => { if (!writing) void runBudgetWrite(() => finance.saveBudget({ ...budget, includeChildren: true }, budget), uiText("Đã tính cả danh mục con.","Sub-categories are now counted.")); })] : []),
                    cardButton(uiText("Xem khoản chi","Show spending"), () => { location.href = "./transactions.html?month=" + month + "&category=" + encodeURIComponent(budget.categoryId); }),
                    cardButton(uiText("Sửa","Edit"), () => { if (!writing) editBudget(budget); }),
                    cardButton(uiText("Xóa","Delete"), () => void remove(), { tone: "danger" }),
                ],
            }));

            if (summary.status !== "normal" && !inside) {
                const item = document.createElement("li"); item.className = `budget-${summary.status}`;
                item.textContent = summary.status === "warning" ? uiText(`${name}: Đã sử dụng ${summary.usagePercent.toFixed(1)}%. Còn ${money(summary.remainingMinor)}.`, `${name}: ${summary.usagePercent.toFixed(1)}% used. ${money(summary.remainingMinor)} remaining.`)
                    : summary.status === "reached" ? uiText(`${name}: Đã sử dụng hết ngân sách.`, `${name}: Budget fully used.`) : uiText(`${name}: Vượt ngân sách ${money(-summary.remainingMinor)}.`, `${name}: Over budget by ${money(-summary.remainingMinor)}.`);
                alerts.append(item);
            }
        }

        const accountIds = new Set(backup.accounts.filter(a => a.currency === currency).map(a => a.id));
        const expenses = reportTransactions.filter(t => t.kind === "expense" && t.date.slice(0, 7) === month && accountIds.has(t.accountId));
        // Each expense counts once, however many budgets watch it.
        const totalSpent = sumMinor(expenses.filter(t => t.categoryId !== undefined && budgeted.has(t.categoryId)).map(t => t.amountMinor));

        totals.textContent =
            uiText(`Hạn mức: ${money(totalLimit)} · `, `Limit: ${money(totalLimit)} · `) +
            uiText(`Đã sử dụng: ${money(totalSpent)} · `, `Used: ${money(totalSpent)} · `) +
            `${uiText("Còn lại","Remaining")}: ${money(
                safeSubtractMinor(
                    totalLimit,
                    totalSpent
                )
            )}`;

        const allExpenses = sumMinor(expenses.map(t => t.amountMinor));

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
list.append(h("p", { class: "muted", text: uiText("Chưa thiết lập ngân sách.","No budgets yet.") }));
        }

        status.textContent = "";

        visibleBudgets = new Map(
            budgets.map(b => [b.id, b])
        );
        showChildrenOption();

        records = backup.categories; showChildrenOption();
        const earlier = previousMonth(month), missing = backup.budgets.filter(b => b.month === earlier && b.currency === currency && !budgets.some(item => item.categoryId === b.categoryId) && !catalog.get(b.categoryId, "expense")?.archived);
        budgetCopy.hidden = missing.length === 0;
        budgetCopy.textContent = uiText(`Chép ${missing.length} ngân sách từ tháng trước`, `Copy ${missing.length} budget${missing.length === 1 ? "" : "s"} from last month`);
        budgetCopy.onclick = () => void runBudgetWrite(async () => { for (const b of missing) await finance.saveBudget(createBudget(month, b.currency, b.categoryId, b.limitMinor, b.includeChildren)); }, uiText(`Đã chép ${missing.length} ngân sách. Sửa từng khoản nếu tháng này khác.`, `Copied ${missing.length} budgets. Adjust any that differ this month.`));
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
            shownFor = undefined;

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
                readMoney(budgetLimit.value, currency),
                !childrenLabel.hidden && budgetChildren.checked
            );

            const existing = visibleBudgets.get(budget.id);

            if (existing) {
                const confirmed = await ask({title:uiText("Ngân sách này đã có. Cập nhật?","This budget exists. Update it?"),action:uiText("Cập nhật","Update"),details:[[uiText("Hạn mức cũ","Previous limit"),formatMoney(existing.limitMinor, existing.currency)],[uiText("Hạn mức mới","New limit"),formatMoney(budget.limitMinor, budget.currency)]]});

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