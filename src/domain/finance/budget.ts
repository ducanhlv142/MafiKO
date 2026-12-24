import type { RecordMetadata } from "./record-metadata";
import { isValidRecordMetadata } from "./record-metadata.js";
import type { Account } from "./account";
import type { CategoryRecord } from "./category-catalog";
import type { Transaction } from "./transaction";
import { isValidCurrency } from "./currency.js";
import {
    safeAddMinor,
    safeSubtractMinor,
} from "./money.js";
import {
    isISOMonth,
    isPositiveMinor,
} from "./validation.js";

import { DomainError } from "./errors.js";

import {
    isCategoryIdForKind,
} from "./category-catalog.js";

export interface Budget extends RecordMetadata {
    id: string;
    month: string;
    currency: Account["currency"];
    categoryId: string;
    limitMinor: number;
    /**
     * Spending in sub-categories counts too. Budgets saved before this option existed
     * stay as they were: only the category itself.
     */
    includeChildren?: true;
}

export type BudgetStatus =
    | "normal"
    | "warning"
    | "reached"
    | "exceeded";

export interface BudgetSummary {
    budget: Budget;
    spentMinor: number;
    remainingMinor: number;
    usagePercent: number;
    status: BudgetStatus;
}

export function budgetId(
    month: string,
    currency: Account["currency"],
    categoryId: string,
): string {
    return `${month}:${currency}:${categoryId}`;
}

export function isValidBudget(value: unknown): value is Budget {
    if (!isValidRecordMetadata(value)) {
        return false;
    }

    const b = value as Budget;

    return (
        isISOMonth(b.month) &&
        isValidCurrency(b.currency) &&
        isCategoryIdForKind(
            b.categoryId,
            "expense"
        ) &&
        isPositiveMinor(b.limitMinor) &&
        (b.includeChildren === undefined || b.includeChildren === true) &&
        b.id === budgetId(
            b.month,
            b.currency,
            b.categoryId
        )
    );
}

export function createBudget(
    month: string,
    currency: Account["currency"],
    categoryId: string,
    limitMinor: number,
    includeChildren = false,
): Budget {
    const budget: Budget = {
        id: budgetId(month, currency, categoryId),
        month,
        currency,
        categoryId,
        limitMinor,
        ...(includeChildren ? { includeChildren: true as const } : {}),
    };

    if (!isValidBudget(budget)) {
        throw new DomainError("INVALID_BUDGET");
    }

    return budget;
}

/** The categories a budget covers: its own, and everything below it when asked to. */
export function budgetCategories(budget: Budget, categories: readonly CategoryRecord[]): Set<string> {
    const covered = new Set([budget.categoryId]);
    if (!budget.includeChildren) return covered;
    for (let size = 0; size !== covered.size;) {
        size = covered.size;
        for (const record of categories) if (record.parentId !== undefined && covered.has(record.parentId)) covered.add(record.id);
    }
    return covered;
}
/** Budgets already inside a wider one. Adding both would count the same money twice. */
export function nestedBudgets(budgets: readonly Budget[], categories: readonly CategoryRecord[]): Set<string> {
    const nested = new Set<string>();
    for (const wide of budgets) {
        if (!wide.includeChildren) continue;
        const covered = budgetCategories(wide, categories);
        for (const budget of budgets) if (budget.id !== wide.id && budget.month === wide.month && budget.currency === wide.currency && covered.has(budget.categoryId)) nested.add(budget.id);
    }
    return nested;
}

export function summarizeBudget(
    budget: Budget,
    accounts: readonly Account[],
    transactions: readonly Transaction[],
    categories: readonly CategoryRecord[] = [],
): BudgetSummary {
    if (!isValidBudget(budget)) {
        throw new DomainError("INVALID_BUDGET");
    }

    const accountIds = new Set(
        accounts
            .filter(a => a.currency === budget.currency)
            .map(a => a.id)
    );

    // Without the category tree the total would be silently too low.
    if (budget.includeChildren && !categories.length) throw new DomainError("INVALID_CATEGORY");
    const covered = budgetCategories(budget, categories);

    let spentMinor = 0;

    for (const t of transactions) {
        if (
            t.kind !== "expense" ||
            t.date.slice(0, 7) !== budget.month ||
            t.categoryId === undefined || !covered.has(t.categoryId) ||
            !accountIds.has(t.accountId)
        ) {
            continue;
        }

        spentMinor = safeAddMinor(
            spentMinor,
            t.amountMinor
        );
    }

    const remainingMinor = safeSubtractMinor(
        budget.limitMinor,
        spentMinor
    );

    const usagePercent =
        spentMinor / budget.limitMinor * 100;

    let status: BudgetStatus = "normal";

    if (spentMinor > budget.limitMinor) {
        status = "exceeded";
    } else if (spentMinor === budget.limitMinor) {
        status = "reached";
    } else if (
        BigInt(spentMinor) * 100n >=
        BigInt(budget.limitMinor) * 80n
    ) {
        status = "warning";
    }

    return {
        budget,
        spentMinor,
        remainingMinor,
        usagePercent,
        status,
    };
}