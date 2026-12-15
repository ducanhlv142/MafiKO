import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { addWithHistory } from "./record-history.js";
import { stampCreatedRecord } from "../domain/finance/record-metadata.js";
import type { Account } from "../domain/finance/account";
import type { Transaction } from "../domain/finance/transaction";
import type { Transfer } from "../domain/finance/transfer";
import type { FinanceBackup } from "./backup";
import type { ImportRow } from "./import-csv";
import {
    BACKUP_STORES,
    BACKUP_FORMAT_VERSION,
} from "./backup.js";
import { prepareCsvImport } from "./import-csv.js";
import { analyzeImportIdentity, csvPreviewFingerprint } from "./csv-identity.js";
import { parseBackup } from "./restore.js";
import { assertImportSnapshot } from "./import-snapshot.js";

export function commitCsvImport(
    db: IDBDatabase,
    content: string,
    expectedRows: ImportRow[],
    expected?: FinanceBackup,
): Promise<number> {
    const expectedFingerprint = csvPreviewFingerprint(expectedRows);
    const snapshot = expected === undefined ? undefined : structuredClone(expected);
    return new Promise((resolve, reject) => {
        const tx = db.transaction(
            [...BACKUP_STORES],
            "readwrite"
        );

        const accounts = tx.objectStore("accounts");
        const transactions = tx.objectStore("transactions");
        const transfers = tx.objectStore("transfers");

        let imported = 0;
        let failure: unknown;

        tx.oncomplete = () => resolve(imported);

        tx.onabort = () => {
            reject(
                failure ??
                tx.error ??
                new Error("Quá trình nhập CSV đã bị hủy.")
            );
        };

        const accountRequest = accounts.getAll();
        const transactionRequest = transactions.getAll();
        const budgetRequest =
            tx.objectStore("budgets").getAll();
        const loanRequest =
            tx.objectStore("loans").getAll();

        const loanPaymentRequest =
            tx.objectStore("loanPayments").getAll();
        const savingsPlanRequest =
            tx.objectStore("savingsPlans").getAll();

        const savingsMovementRequest =
            tx.objectStore("savingsMovements").getAll();
        const categoryRequest =
            tx.objectStore("categories").getAll();
        const historyRequest = tx.objectStore("recordHistory").getAll();
        const goalRequest = tx.objectStore("goals").getAll();
        const recurringRequest = tx.objectStore("recurringRules").getAll();
        const transferRequest = transfers.getAll();

        transferRequest.onsuccess = () => {
            try {
                const backup: FinanceBackup = {
                    app: "MafiKO",
                    formatVersion: BACKUP_FORMAT_VERSION,

                    recordHistory: historyRequest.result,
                    goals: goalRequest.result,
                    recurringRules: recurringRequest.result,
                    categories: categoryRequest.result,
                    savingsPlans: savingsPlanRequest.result,
                    savingsMovements: savingsMovementRequest.result,
                    loans: loanRequest.result,
                    loanPayments: loanPaymentRequest.result,
                    budgets: budgetRequest.result,
                    exportedAt: new Date().toISOString(),
                    accounts: accountRequest.result as Account[],
                    transactions: transactionRequest.result as Transaction[],
                    transfers: transferRequest.result as Transfer[],
                };

                if (snapshot) assertImportSnapshot(backup, snapshot, "CSV");

                const result = prepareCsvImport(
                    content,
                    backup.accounts,
                    backup.categories
                );

                if (result.errors.length > 0) {
                    throw new Error("CSV có dữ liệu không hợp lệ.");
                }

                const { conflicts, newRows } = analyzeImportIdentity(result.rows, backup);

                if (conflicts.size > 0) {
                    throw new Error("CSV có xung đột ID. Không ghi đè dữ liệu đã tồn tại.");
                }

                if (
                    csvPreviewFingerprint(newRows) !== expectedFingerprint
                ) {
                    throw new Error(
                        "Dữ liệu sổ đã thay đổi. Hãy chọn lại file CSV."
                    );
                }

                const next: FinanceBackup = { ...backup, transactions: [...backup.transactions], transfers: [...backup.transfers] };
                for (const row of newRows) {
                    if (row.type === "transaction") next.transactions.push(row.data);
                    else next.transfers.push(row.data);
                }
                buildFinanceOverview(parseBackup(JSON.stringify(next)));

                for (const row of newRows) {
                    if (row.type === "transaction") {
                        addWithHistory(tx, "transactions", stampCreatedRecord(row.data, new Date().toISOString()));
                    } else {
                        addWithHistory(tx, "transfers", stampCreatedRecord(row.data, new Date().toISOString()));
                    }

                    imported++;
                }

            } catch (error) {
                failure = error;
                tx.abort();
            }
        };
    });
}