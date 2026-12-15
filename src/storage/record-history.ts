import { isValidRecurringRule } from "../domain/finance/recurring.js";
import { isValidFinancialGoal } from "../domain/finance/goal.js";
import type { FINANCE_STORES } from "../infrastructure/indexeddb/finance-query.js";
import { isUtcTimestamp } from "../domain/finance/record-metadata.js";
import { isValidAccount } from "../domain/finance/account.js";
import { isValidTransaction } from "../domain/finance/transaction.js";
import { isValidTransfer } from "../domain/finance/transfer.js";
import { isValidBudget } from "../domain/finance/budget.js";
import { isValidLoan, isValidLoanPayment } from "../domain/finance/debt.js";
import { isValidSavingsPlan, isValidSavingsMovement } from "../domain/finance/savings.js";
import { isValidCategoryRecord } from "../domain/finance/category-catalog.js";
import { DomainError } from "../domain/finance/errors.js";
import type { RecordMetadata } from "../domain/finance/record-metadata";

export const HISTORY_STORE = "recordHistory" as const;
export type FinanceStore = typeof FINANCE_STORES[number] | "goals" | "recurringRules";
export type HistoryOperation = "create" | "update" | "delete" | "recover";
export type HistoricalRecord = RecordMetadata & { id: string };
export interface HistoryEntry {
    sequence: number;
    id: string;
    store: FinanceStore;
    recordId: string;
    operation: HistoryOperation;
    at: string;
    before: HistoricalRecord | null;
    after: HistoricalRecord | null;
}

const validators: Record<FinanceStore, (value: unknown) => boolean> = {
    accounts: isValidAccount, transactions: isValidTransaction, transfers: isValidTransfer,
    budgets: isValidBudget, loans: isValidLoan, loanPayments: isValidLoanPayment,
    savingsPlans: isValidSavingsPlan, savingsMovements: isValidSavingsMovement,
    categories: isValidCategoryRecord, goals: isValidFinancialGoal, recurringRules: isValidRecurringRule,
};

export function isValidHistoryEntry(value: unknown): value is HistoryEntry {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const e = value as HistoryEntry;
    if (!Number.isSafeInteger(e.sequence) || e.sequence < 1 ||
        typeof e.id !== "string" || !e.id.trim() ||
        typeof e.recordId !== "string" || !e.recordId.trim() ||
        typeof e.store !== "string" || !Object.hasOwn(validators, e.store) || !isUtcTimestamp(e.at)) return false;
    const valid = (record: HistoricalRecord | null) => record !== null &&
        validators[e.store](record) && record.id === e.recordId;
    switch (e.operation) {
        case "create":
        case "recover": return e.before === null && valid(e.after);
        case "update": return valid(e.before) && valid(e.after);
        case "delete": return valid(e.before) && e.after === null;
        default: return false;
    }
}

export function assertValidHistory(entries: unknown[]): asserts entries is HistoryEntry[] {
    const ids = new Set<string>();
    const sequences = new Set<number>();
    for (const entry of entries) {
        if (!isValidHistoryEntry(entry) || ids.has(entry.id) || sequences.has(entry.sequence)) {
            throw new DomainError("INVALID_BACKUP", "Lịch sử thay đổi không hợp lệ hoặc trùng ID.");
        }
        ids.add(entry.id);
        sequences.add(entry.sequence);
    }
}

function append(tx: IDBTransaction, store: FinanceStore, operation: HistoryOperation,
    before: HistoricalRecord | null, after: HistoricalRecord | null): void {
    const recordId = (after ?? before)!.id;
    // The auto-increment key orders events even for several writes in one ms.
    tx.objectStore(HISTORY_STORE).add({
        id: crypto.randomUUID(), store, operation, recordId,
        at: new Date().toISOString(), before, after,
    });
}

// These helpers must run inside the same readwrite transaction as the business validation.
export function addWithHistory(tx: IDBTransaction, store: FinanceStore, record: HistoricalRecord,
    operation: "create" | "recover" = "create"): void {
    tx.objectStore(store).add(record);
    append(tx, store, operation, null, record);
}
export function updateWithHistory(tx: IDBTransaction, store: FinanceStore, before: HistoricalRecord, after: HistoricalRecord): void {
    tx.objectStore(store).put(after);
    append(tx, store, "update", before, after);
}
export function deleteWithHistory(tx: IDBTransaction, store: FinanceStore, before: HistoricalRecord): void {
    tx.objectStore(store).delete(before.id);
    append(tx, store, "delete", before, null);
}

export function latestHistory(entries: readonly HistoryEntry[]): Map<string, HistoryEntry> {
    const map = new Map<string, HistoryEntry>();
    for (const entry of entries) {
        const key = JSON.stringify([entry.store, entry.recordId]);
        const previous = map.get(key);
        if (!previous || previous.sequence < entry.sequence) map.set(key, entry);
    }
    return map;
}

export function recoverableHistory(entries: readonly HistoryEntry[]): HistoryEntry[] {
    return [...latestHistory(entries).values()].filter(entry => entry.operation === "delete")
        .sort((a, b) => b.sequence - a.sequence);
}
