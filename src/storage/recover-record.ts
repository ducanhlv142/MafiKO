import { BACKUP_STORES, requestBackup } from "./backup.js";
import type { FinanceBackup } from "./backup";
import { addWithHistory, latestHistory } from "./record-history.js";
import type { FinanceStore, HistoricalRecord } from "./record-history";
import { stampUpdatedRecord } from "../domain/finance/record-metadata.js";
import { parseBackup } from "./restore.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { DomainError } from "../domain/finance/errors.js";
import { assertImportSnapshot } from "./import-snapshot.js";

const recoverableStores: ReadonlySet<FinanceStore> = new Set([
    "accounts", "transactions", "transfers", "budgets", "loans", "loanPayments", "savingsPlans", "savingsMovements", "goals", "recurringRules",
]);

export function recoverDeletedRecord(db: IDBDatabase, historyId: string, expected: FinanceBackup): Promise<void> {
    const snapshot = structuredClone(expected);
    return new Promise((resolve, reject) => {
        const tx = db.transaction([...BACKUP_STORES], "readwrite");
        const request = requestBackup(tx);
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Khôi phục bản ghi thất bại."));
        request.last.onsuccess = () => {
            try {
                const current = request.read();
                assertImportSnapshot(current, snapshot, "JSON");
                const entry = current.recordHistory.find(event => event.id === historyId);
                if (!entry || entry.operation !== "delete" || !entry.before || !recoverableStores.has(entry.store)) {
                    throw new DomainError("RECORD_NOT_FOUND", "Không tìm thấy bản ghi có thể khôi phục.");
                }
                const latest = latestHistory(current.recordHistory).get(JSON.stringify([entry.store, entry.recordId]));
                if (latest?.id !== entry.id || current[entry.store].some(record => record.id === entry.recordId)) {
                    throw new DomainError("RECORD_CONFLICT", "Bản ghi đã được khôi phục hoặc thay thế.");
                }
                const restored = stampUpdatedRecord(entry.before, entry.before, new Date().toISOString());
                const candidate = structuredClone(current);
                (candidate[entry.store] as HistoricalRecord[]).push(restored);
                // Reject missing parents, invalid payments, invalid currency, overflow, etc.
                const validated = parseBackup(JSON.stringify(candidate));
                buildFinanceOverview(validated);
                addWithHistory(tx, entry.store, restored, "recover");
            } catch (error) {
                failure = error;
                tx.abort();
            }
        };
    });
}
