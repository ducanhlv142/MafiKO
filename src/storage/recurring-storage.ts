import { isUsable } from "../domain/finance/account-lifecycle.js";
import type { RecurringMutationCommand } from "../application/commands/recurring-mutation";
import { assertRecurringRules, nextOccurrence, occurrenceId } from "../domain/finance/recurring.js";
import { assertCategoryReference, createCategoryCatalog } from "../domain/finance/category-catalog.js";
import { DomainError } from "../domain/finance/errors.js";
import { isISODate } from "../domain/finance/validation.js";
import { validateFinanceCommand } from "../application/commands/finance-command.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { stampCreatedRecord, stampUpdatedRecord, sameRecordState } from "../domain/finance/record-metadata.js";
import { BACKUP_STORES, requestBackup } from "./backup.js";
import { addWithHistory, updateWithHistory, deleteWithHistory, latestHistory } from "./record-history.js";
import type { Transaction } from "../domain/finance/transaction";

export function mutateRecurring(db: IDBDatabase, command: RecurringMutationCommand): Promise<void> {
    const input = structuredClone(command);
    return new Promise((resolve, reject) => {
        const tx = db.transaction([...BACKUP_STORES], "readwrite");
        const request = requestBackup(tx);
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Không lưu được lịch định kỳ."));
        request.last.onsuccess = () => {
            try {
                const snapshot = request.read();
                const id = input.type === "recurring.save" ? input.rule.id : input.expected.id;
                const current = snapshot.recurringRules.find(r => r.id === id);
                if (!sameRecordState(current, input.expected)) throw new DomainError("RECORD_CONFLICT");
                const now = new Date().toISOString();
                const history = latestHistory(snapshot.recordHistory);
                if (input.type === "recurring.save") {
                    const rule = input.rule;
                    if (current ? (rule.cursor !== current.cursor || rule.startDate !== current.startDate || rule.frequency !== current.frequency) :
                        (rule.cursor !== 0 || history.has(JSON.stringify(["recurringRules", id]))))
                        throw new DomainError("RECORD_CONFLICT", "Không thay đổi mốc lịch hoặc tiến độ đã xử lý.");
                    const next = current ? stampUpdatedRecord(current, rule, now) : stampCreatedRecord(rule, now);
                    assertRecurringRules([...snapshot.recurringRules.filter(r => r.id !== id), next], snapshot.accounts, snapshot.categories);
                    // A paused schedule may keep a locked wallet; a running one may not.
                    if (!next.paused && !isUsable(snapshot.accounts.find(a => a.id === next.accountId)!)) throw new DomainError("ACCOUNT_LOCKED");
                    if (!current || current.categoryId !== next.categoryId || current.kind !== next.kind || (current.paused && !next.paused))
                        assertCategoryReference(createCategoryCatalog(snapshot.categories), next.categoryId, next.kind);
                    if (current) updateWithHistory(tx, "recurringRules", current, next);
                    else addWithHistory(tx, "recurringRules", next);
                    return;
                }
                if (!current) throw new DomainError("RECORD_NOT_FOUND");
                if (input.type === "recurring.delete") {
                    deleteWithHistory(tx, "recurringRules", current);
                    return;
                }
                const date = nextOccurrence(current);
                if (current.paused || !date || date !== input.date || !isISODate(input.maxDate) || date > input.maxDate)
                    throw new DomainError("INVALID_DATE", "Kỳ chưa đến hạn hoặc lịch đã thay đổi.");
                if (input.action !== "post" && input.action !== "skip") throw new DomainError("INVALID_TRANSACTION");
                if (input.action === "post") {
                    const entry: Transaction = { id: occurrenceId(current.id, date), accountId: current.accountId,
                        kind: current.kind, amountMinor: input.amountMinor ?? current.amountMinor, date, note: current.note || current.name, categoryId: current.categoryId };
                    if (snapshot.transactions.some(t => t.id === entry.id) || history.has(JSON.stringify(["transactions", entry.id])))
                        throw new DomainError("RECORD_CONFLICT", "Kỳ đã có giao dịch hoặc lịch sử giao dịch. Có thể bỏ qua kỳ này.");
                    validateFinanceCommand({ type: "transaction.create", entry, expectedCurrency: current.currency, maxDate: input.maxDate },
                        snapshot.accounts, snapshot.categories);
                    const stamped = stampCreatedRecord(entry, now);
                    buildFinanceOverview({ ...snapshot, transactions: [...snapshot.transactions, stamped] });
                    addWithHistory(tx, "transactions", stamped);
                }
                const next = stampUpdatedRecord(current, { ...current, cursor: current.cursor + 1 }, now);
                assertRecurringRules([next], snapshot.accounts, snapshot.categories);
                updateWithHistory(tx, "recurringRules", current, next);
            } catch (error) { failure = error; tx.abort(); }
        };
    });
}
