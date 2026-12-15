import type { Transaction, TransactionAllocation } from "./transaction";
import { isValidTransaction } from "./transaction.js";
import { DomainError } from "./errors.js";
import { safeSubtractMinor } from "./money.js";
import type { CategoryCatalog } from "./category-catalog";
import { assertCategoryReference } from "./category-catalog.js";

export function transactionAllocations(entry: Transaction): readonly TransactionAllocation[] {
    return entry.allocations ?? [{ categoryId: entry.categoryId, amountMinor: entry.amountMinor }];
}

export function assertTransactionCategories(entry: Transaction, catalog: CategoryCatalog, allowArchived: boolean): void {
    for (const part of transactionAllocations(entry)) {
        assertCategoryReference(catalog, part.categoryId, entry.kind, allowArchived);
    }
}

// Same-account refunds are deliberately restricted to a single original category.
// Multiple refunds may be recorded against different categories of a split.
export function assertTransactionRelationships(entries: readonly Transaction[]): void {
    const originals = new Map<string, Transaction>();
    for (const entry of entries) {
        if (!isValidTransaction(entry) || originals.has(entry.id)) throw new DomainError("INVALID_TRANSACTION");
        originals.set(entry.id, entry);
    }
    const remaining = new Map<string, Map<string | undefined, number>>();
    for (const refund of entries) {
        if (refund.refundOfId === undefined) continue;
        const original = originals.get(refund.refundOfId);
        if (!original || original.kind !== "expense" || original.refundOfId !== undefined ||
            original.accountId !== refund.accountId || refund.date < original.date)
            throw new DomainError("INVALID_TRANSACTION", "Hoàn tiền phải liên kết khoản chi gốc cùng tài khoản, không trước ngày chi.");
        let limits = remaining.get(original.id);
        if (!limits) {
            limits = new Map(transactionAllocations(original).map(p => [p.categoryId, p.amountMinor]));
            remaining.set(original.id, limits);
        }
        const left = limits.get(refund.categoryId);
        if (left === undefined || refund.amountMinor > left)
            throw new DomainError("INVALID_AMOUNT", "Số tiền hoàn vượt phần chi còn lại của danh mục.");
        limits.set(refund.categoryId, safeSubtractMinor(left, refund.amountMinor));
    }
}

export function refundableAllocations(original: Transaction, entries: readonly Transaction[]): TransactionAllocation[] {
    if (original.kind !== "expense" || original.refundOfId !== undefined) return [];
    const parts = transactionAllocations(original).map(p => ({...p}));
    for (const refund of entries) {
        if (refund.refundOfId !== original.id) continue;
        const part = parts.find(p => p.categoryId === refund.categoryId);
        if (part) part.amountMinor = safeSubtractMinor(part.amountMinor, refund.amountMinor);
    }
    return parts.filter(p => p.amountMinor > 0);
}
