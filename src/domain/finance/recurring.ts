import type { RecordMetadata } from "./record-metadata";
import { isValidRecordMetadata } from "./record-metadata.js";
import type { SupportedCurrencyCode } from "./currency";
import { isValidCurrency } from "./currency.js";
import { isISODate, isNonEmptyString, isPositiveMinor } from "./validation.js";
import type { Account } from "./account";
import type { CategoryRecord } from "./category-catalog";
import { createCategoryCatalog, assertCategoryReference, isCategoryIdForKind } from "./category-catalog.js";
import type { Transaction } from "./transaction";
import { DomainError } from "./errors.js";

export type RecurringFrequency = "daily" | "weekly" | "monthly" | "yearly";
export interface RecurringRule extends RecordMetadata {
    id: string;
    name: string;
    accountId: string;
    currency: SupportedCurrencyCode;
    kind: Transaction["kind"];
    amountMinor: number;
    categoryId?: string;
    note: string;
    frequency: RecurringFrequency;
    startDate: string;
    endDate?: string;
    cursor: number;
    paused: boolean;
}

// Dates are civil calendar dates in UTC arithmetic, not timestamp intervals.
// Monthly/yearly occurrences retain the original day and clamp to month end.
export function occurrenceDate(rule: Pick<RecurringRule, "startDate" | "frequency">, index: number): string | undefined {
    if (!isISODate(rule.startDate) || !Number.isSafeInteger(index) || index < 0 || index > 3660000) return undefined;
    const date = new Date(rule.startDate + "T00:00:00Z");
    if (rule.frequency === "daily" || rule.frequency === "weekly") {
        date.setUTCDate(date.getUTCDate() + index * (rule.frequency === "weekly" ? 7 : 1));
    } else if (rule.frequency === "monthly" || rule.frequency === "yearly") {
        const day = date.getUTCDate();
        date.setUTCDate(1);
        date.setUTCMonth(date.getUTCMonth() + index * (rule.frequency === "yearly" ? 12 : 1));
        if (!Number.isFinite(date.getTime())) return undefined;
        const last = new Date(date);
        last.setUTCMonth(last.getUTCMonth() + 1, 0);
        date.setUTCDate(Math.min(day, last.getUTCDate()));
    } else return undefined;
    if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) return undefined;
    const result = date.toISOString().slice(0, 10);
    return isISODate(result) ? result : undefined;
}
export function nextOccurrence(rule: RecurringRule): string | undefined {
    const date = occurrenceDate(rule, rule.cursor);
    return date && (!rule.endDate || date <= rule.endDate) ? date : undefined;
}
export function isValidRecurringRule(value: unknown): value is RecurringRule {
    if (!isValidRecordMetadata(value)) return false;
    const r = value as RecurringRule;
    return isNonEmptyString(r.id) && isNonEmptyString(r.name) && r.name.length <= 100 &&
        isNonEmptyString(r.accountId) && isValidCurrency(r.currency) &&
        (r.kind === "income" || r.kind === "expense") && isPositiveMinor(r.amountMinor) &&
        typeof r.note === "string" && (r.categoryId === undefined || isCategoryIdForKind(r.categoryId, r.kind)) &&
        ["daily","weekly","monthly","yearly"].includes(r.frequency) && isISODate(r.startDate) &&
        (r.endDate === undefined || (isISODate(r.endDate) && r.endDate >= r.startDate)) &&
        Number.isSafeInteger(r.cursor) && r.cursor >= 0 && r.cursor <= 3660000 &&
        typeof r.paused === "boolean" && (r.cursor === 0 || occurrenceDate(r, r.cursor - 1) !== undefined);
}
export function assertRecurringRules(rows: readonly unknown[], accounts: readonly Account[], categories: readonly CategoryRecord[]): asserts rows is RecurringRule[] {
    const ids = new Set<string>();
    const catalog = createCategoryCatalog(categories);
    for (const r of rows) {
        if (!isValidRecurringRule(r) || ids.has(r.id)) throw new DomainError("INVALID_BACKUP", "Lịch định kỳ không hợp lệ.");
        ids.add(r.id);
        const account = accounts.find(a => a.id === r.accountId);
        if (!account || account.currency !== r.currency || r.startDate < account.openingBalanceDate)
            throw new DomainError("INVALID_ACCOUNT");
        // Archived categories remain readable; posting requires an active one.
        assertCategoryReference(catalog, r.categoryId, r.kind, true);
    }
}
export function occurrenceId(ruleId: string, date: string): string {
    return "recurring:" + JSON.stringify([ruleId, date]);
}
export function dueRules(rules: readonly RecurringRule[], asOf: string) {
    if (!isISODate(asOf)) throw new DomainError("INVALID_DATE");
    return rules.flatMap(rule => {
        const date = nextOccurrence(rule);
        return !rule.paused && date && date <= asOf ? [{ rule, date }] : [];
    }).sort((a,b) => a.date.localeCompare(b.date) || a.rule.id.localeCompare(b.rule.id));
}
