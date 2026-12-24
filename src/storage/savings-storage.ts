import { isUsable } from "../domain/finance/account-lifecycle.js";
import type { SavingsMutationCommand } from "../application/commands/savings-mutation";
import type { SavingsPlan, SavingsMovement } from "../domain/finance/savings";
import { isValidSavingsPlan, isValidSavingsMovement, summarizeSavings } from "../domain/finance/savings.js";
import { DomainError } from "../domain/finance/errors.js";
import { isISODate } from "../domain/finance/validation.js";
import { stampCreatedRecord, stampUpdatedRecord, sameRecordState, sameRecordSet } from "../domain/finance/record-metadata.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { BACKUP_STORES, requestBackup } from "./backup.js";
import { parseBackup } from "./restore.js";
import { addWithHistory, updateWithHistory, deleteWithHistory, latestHistory } from "./record-history.js";
import type { FinanceStore, HistoricalRecord } from "./record-history";

type Write = { kind: "add"; store: FinanceStore; next: HistoricalRecord } |
    { kind: "update"; store: FinanceStore; before: HistoricalRecord; next: HistoricalRecord } |
    { kind: "delete"; store: FinanceStore; before: HistoricalRecord };

function conflict(): never { throw new DomainError("RECORD_CONFLICT", "Sổ tiết kiệm hoặc lịch sử đã thay đổi. Hãy tải lại."); }

export function mutateSavings(db: IDBDatabase, command: SavingsMutationCommand): Promise<void> {
    const input = structuredClone(command);
    return new Promise((resolve, reject) => {
        const tx = db.transaction([...BACKUP_STORES], "readwrite");
        const request = requestBackup(tx);
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Không lưu được sổ tiết kiệm."));
        request.last.onsuccess = () => {
            try {
                const current = request.read();
                const next = structuredClone(current);
                const writes: Write[] = [];
                const now = new Date().toISOString();
                const maxDate = input.maxDate;
                if (!isISODate(maxDate)) throw new DomainError("INVALID_DATE");
                const historyIndex = latestHistory(current.recordHistory);
                function checkNewId(store: "savingsPlans" | "savingsMovements", id: string) {
                    if (next[store].some(r => r.id === id) || historyIndex.has(JSON.stringify([store, id]))) conflict();
                }
                function validatePlan(plan: SavingsPlan) {
                    if (!isValidSavingsPlan(plan)) throw new DomainError("INVALID_SAVINGS");
                    if (plan.startDate > maxDate) throw new DomainError("INVALID_DATE");
                    const account = current.accounts.find(a => a.id === plan.accountId);
                    if (!account || account.kind === "credit_card" || account.currency !== plan.currency ||
                        plan.startDate < account.openingBalanceDate) throw new DomainError("INVALID_ACCOUNT");
                }
                function validateMovement(movement: SavingsMovement, plan: SavingsPlan) {
                    if (!isValidSavingsMovement(movement) || movement.savingsId !== plan.id)
                        throw new DomainError("INVALID_SAVINGS_MOVEMENT");
                    const account = current.accounts.find(a => a.id === movement.accountId);
                    if (!account || account.kind === "credit_card" || account.currency !== plan.currency)
                        throw new DomainError("INVALID_ACCOUNT");
                    if (movement.date > maxDate || movement.date < plan.startDate ||
                        movement.date < account.openingBalanceDate) throw new DomainError("INVALID_DATE");
                }
                function requireUsable(accountId: string) {
                    if (!isUsable(current.accounts.find(a => a.id === accountId)!)) throw new DomainError("ACCOUNT_LOCKED");
                }
                function addPlan(plan: SavingsPlan) {
                    validatePlan(plan); requireUsable(plan.accountId); checkNewId("savingsPlans", plan.id);
                    const record = stampCreatedRecord(plan, now);
                    next.savingsPlans.push(record);
                    writes.push({ kind: "add", store: "savingsPlans", next: record });
                }
                function addMovement(movement: SavingsMovement, plan: SavingsPlan) {
                    validateMovement(movement, plan); requireUsable(movement.accountId); checkNewId("savingsMovements", movement.id);
                    const record = stampCreatedRecord(movement, now);
                    next.savingsMovements.push(record);
                    writes.push({ kind: "add", store: "savingsMovements", next: record });
                }

                if (input.type === "savings.create") {
                    if (input.plan.renewedFromId !== undefined) throw new DomainError("INVALID_SAVINGS");
                    addPlan(input.plan);
                } else {
                    const plan = current.savingsPlans.find(p => p.id === input.expected.plan.id);
                    if (!plan || !sameRecordState(plan, input.expected.plan)) return conflict();
                    const movements = current.savingsMovements.filter(m => m.savingsId === plan.id);
                    if (!sameRecordSet(movements, input.expected.movements)) conflict();
                    const change = input.change;
                    const successor = current.savingsPlans.find(p => p.renewedFromId === plan.id);
                    switch (change.kind) {
                        case "updatePlan": {
                            const replacement = change.next;
                            validatePlan(replacement);
                            if (replacement.id !== plan.id || replacement.accountId !== plan.accountId ||
                                replacement.currency !== plan.currency || replacement.kind !== plan.kind ||
                                replacement.startDate !== plan.startDate || replacement.renewedFromId !== plan.renewedFromId ||
                                ((movements.length > 0 || plan.renewedFromId !== undefined || successor !== undefined) &&
                                    (replacement.initialMinor !== plan.initialMinor || replacement.maturityDate !== plan.maturityDate ||
                                     replacement.annualRateBps !== plan.annualRateBps || replacement.interestMethod !== plan.interestMethod))) {
                                throw new DomainError("INVALID_SAVINGS", "Không thay đổi điều khoản gốc sau khi có lịch sử.");
                            }
                            const record = stampUpdatedRecord(plan, replacement, now);
                            next.savingsPlans = next.savingsPlans.map(p => p.id === plan.id ? record : p);
                            writes.push({ kind: "update", store: "savingsPlans", before: plan, next: record });
                            break;
                        }
                        case "deletePlan":
                            if (movements.length || successor || plan.renewedFromId !== undefined)
                                throw new DomainError("INVALID_SAVINGS", "Không xóa sổ có lịch sử hoặc liên kết tái tục.");
                            next.savingsPlans = next.savingsPlans.filter(p => p.id !== plan.id);
                            writes.push({ kind: "delete", store: "savingsPlans", before: plan });
                            break;
                        case "addMovement":
                            addMovement(change.movement, plan);
                            break;
                        case "updateMovement":
                        case "deleteMovement": {
                            const original = movements.find(m => m.id === change.expected.id);
                            if (!original || !sameRecordState(original, change.expected)) return conflict();
                            if (successor && original.kind === "withdrawal")
                                throw new DomainError("INVALID_SAVINGS_MOVEMENT", "Không sửa/xóa lần tất toán đã tái tục.");
                            if (change.kind === "deleteMovement") {
                                next.savingsMovements = next.savingsMovements.filter(m => m.id !== original.id);
                                writes.push({ kind: "delete", store: "savingsMovements", before: original });
                            } else {
                                validateMovement(change.next, plan);
                                if (change.next.id !== original.id) throw new DomainError("INVALID_SAVINGS_MOVEMENT");
                                const record = stampUpdatedRecord(original, change.next, now);
                                next.savingsMovements = next.savingsMovements.map(m => m.id === original.id ? record : m);
                                writes.push({ kind: "update", store: "savingsMovements", before: original, next: record });
                            }
                            break;
                        }
                        case "renew": {
                            const summary = summarizeSavings(plan, movements);
                            const withdrawal = change.withdrawal;
                            const replacement = change.next;
                            if (plan.kind !== "fixed" || !plan.maturityDate || summary.status !== "active" || successor ||
                                withdrawal.kind !== "withdrawal" || withdrawal.date < plan.maturityDate ||
                                movements.some(m => m.date > withdrawal.date) ||
                                withdrawal.amountMinor !== summary.balanceMinor ||
                                replacement.kind !== "fixed" || replacement.renewedFromId !== plan.id ||
                                replacement.startDate !== withdrawal.date || replacement.accountId !== withdrawal.accountId ||
                                replacement.currency !== plan.currency || replacement.initialMinor !== withdrawal.amountMinor)
                                throw new DomainError("INVALID_SAVINGS", "Tái tục phải tất toán toàn bộ và mở sổ mới cùng ngày, cùng tiền tệ.");
                            addMovement(withdrawal, plan);
                            addPlan(replacement);
                            break;
                        }
                    }
                }
                const validated = parseBackup(JSON.stringify(next));
                buildFinanceOverview(validated);
                for (const write of writes) {
                    if (write.kind === "add") addWithHistory(tx, write.store, write.next);
                    else if (write.kind === "update") updateWithHistory(tx, write.store, write.before, write.next);
                    else deleteWithHistory(tx, write.store, write.before);
                }
            } catch (error) { failure = error; tx.abort(); }
        };
    });
}
