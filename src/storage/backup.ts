import type { RecurringRule } from "../domain/finance/recurring";
import type { FinancialGoal } from "../domain/finance/goal";
import type { FinanceSnapshot } from "../application/queries/finance-snapshot";
import { FINANCE_STORES } from "../infrastructure/indexeddb/finance-query.js";
import { HISTORY_STORE } from "./record-history.js";
import type { HistoryEntry } from "./record-history";

export { FINANCE_STORES };
export const BACKUP_STORES = [...FINANCE_STORES, "goals", "recurringRules", HISTORY_STORE] as const;
export const BACKUP_FORMAT_VERSION = 9 as const;

export interface FinanceBackup extends FinanceSnapshot {
    app: "MafiKO";
    formatVersion: typeof BACKUP_FORMAT_VERSION;
    exportedAt: string;
    recordHistory: HistoryEntry[];
    goals: FinancialGoal[];
    recurringRules: RecurringRule[];
}

// Shared atomic snapshot boundary for backups and recovery.
export function requestBackup(tx: IDBTransaction) {
    const requests = BACKUP_STORES.map(name => tx.objectStore(name).getAll());
    return {
        last: requests[requests.length - 1],
        read(): FinanceBackup {
            const records = Object.fromEntries(BACKUP_STORES.map((name, i) => [name, requests[i].result]));
            return {
                app: "MafiKO", formatVersion: BACKUP_FORMAT_VERSION,
                exportedAt: new Date().toISOString(), ...records,
            } as FinanceBackup;
        },
    };
}

export async function createBackup(db: IDBDatabase): Promise<FinanceBackup> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([...BACKUP_STORES], "readonly");
        const request = requestBackup(tx);
        tx.oncomplete = () => resolve(request.read());
        tx.onabort = () => reject(tx.error ?? new Error("Không đọc được bản sao lưu."));
    });
}
