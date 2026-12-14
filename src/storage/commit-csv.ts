import type { Account } from "../domain/finance/account";
import type { Transaction } from "../domain/finance/transaction";
import type { Transfer } from "../domain/finance/transfer";
import type { FinanceBackup } from "./backup";
import type { ImportRow } from "./import-csv";
import {
    FINANCE_STORES,
    BACKUP_FORMAT_VERSION,
} from "./backup.js";
import { prepareCsvImport } from "./import-csv.js";
import { analyzeCsvIdentity, csvPreviewFingerprint } from "./csv-identity.js";

export function commitCsvImport(
    db: IDBDatabase,
    content: string,
    expectedRows: ImportRow[],
): Promise<number> {
    const expectedFingerprint = csvPreviewFingerprint(expectedRows);
    return new Promise((resolve, reject) => {
        const tx = db.transaction(
            [...FINANCE_STORES],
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
        const transferRequest = transfers.getAll();

        transferRequest.onsuccess = () => {
            try {
                const backup: FinanceBackup = {
                    app: "MafiKO",
                    formatVersion: BACKUP_FORMAT_VERSION,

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

                const result = prepareCsvImport(
                    content,
                    backup.accounts,
                    backup.categories
                );

                if (result.errors.length > 0) {
                    throw new Error("CSV có dữ liệu không hợp lệ.");
                }

                const { conflicts, newRows } = analyzeCsvIdentity(result.rows, backup);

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

                for (const row of newRows) {
                    if (row.type === "transaction") {
                        transactions.add(row.data);
                    } else {
                        transfers.add(row.data);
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