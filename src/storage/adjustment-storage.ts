import type { AdjustmentMutationCommand } from "../application/commands/adjustment-mutation";
import { assertTransactionCategories } from "../domain/finance/transaction-adjustments.js";
import { isValidTransaction } from "../domain/finance/transaction.js";
import { createCategoryCatalog } from "../domain/finance/category-catalog.js";
import { isISODate } from "../domain/finance/validation.js";
import { DomainError } from "../domain/finance/errors.js";
import { stampCreatedRecord, stampUpdatedRecord, sameRecordState } from "../domain/finance/record-metadata.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { BACKUP_STORES, requestBackup } from "./backup.js";
import { parseBackup } from "./restore.js";
import { addWithHistory, updateWithHistory, latestHistory } from "./record-history.js";

export function mutateAdjustment(db: IDBDatabase, command: AdjustmentMutationCommand): Promise<void> {
    const input = structuredClone(command);
    return new Promise((resolve, reject) => {
        const tx = db.transaction([...BACKUP_STORES], "readwrite");
        const request = requestBackup(tx);
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Không lưu được điều chỉnh."));
        request.last.onsuccess = () => {
            try {
                const snapshot = request.read();
                const original = snapshot.transactions.find(t => t.id === input.expected.id);
                if (!original || !sameRecordState(original, input.expected)) throw new DomainError("RECORD_CONFLICT");
                if (original.refundOfId !== undefined) throw new DomainError("INVALID_TRANSACTION");
                const catalog = createCategoryCatalog(snapshot.categories);
                const now = new Date().toISOString();
                if (input.type === "adjustment.split") {
                    if (snapshot.transactions.some(t => t.refundOfId === original.id))
                        throw new DomainError("INVALID_TRANSACTION", "Xóa các khoản hoàn tiền trước khi đổi phân bổ.");
                    const next = stampUpdatedRecord(original, {...original,
                        allocations: input.allocations.length ? input.allocations : undefined,
                        categoryId: input.categoryId}, now);
                    if (!isValidTransaction(next)) throw new DomainError("INVALID_TRANSACTION");
                    assertTransactionCategories(next, catalog, false);
                    const candidate = {...snapshot, transactions: snapshot.transactions.map(t => t.id === original.id ? next : t)};
                    buildFinanceOverview(parseBackup(JSON.stringify(candidate)));
                    updateWithHistory(tx, "transactions", original, next);
                } else {
                    const refund = input.refund;
                    if (!isValidTransaction(refund) || refund.refundOfId !== original.id ||
                        !isISODate(input.maxDate) || refund.date > input.maxDate)
                        throw new DomainError("INVALID_TRANSACTION");
                    if (snapshot.transactions.some(t => t.id === refund.id) ||
                        latestHistory(snapshot.recordHistory).has(JSON.stringify(["transactions", refund.id])))
                        throw new DomainError("RECORD_CONFLICT");
                    // Historical category may have been archived since the purchase.
                    assertTransactionCategories(refund, catalog, true);
                    const next = stampCreatedRecord(refund, now);
                    buildFinanceOverview(parseBackup(JSON.stringify({...snapshot,transactions:[...snapshot.transactions,next]})));
                    addWithHistory(tx,"transactions",next);
                }
            } catch(error) {failure=error;tx.abort();}
        };
    });
}
