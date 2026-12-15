import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { addWithHistory } from "./record-history.js";
import { stampCreatedRecord } from "../domain/finance/record-metadata.js";
import type { FinanceBackup } from "./backup";
import type { ExcelImportRow } from "./import-excel";
import {
    BACKUP_STORES,
    BACKUP_FORMAT_VERSION,
} from "./backup.js";
import { parseBackup } from "./restore.js";
import { analyzeImportIdentity } from "./csv-identity.js";
import { assertImportSnapshot } from "./import-snapshot.js";

export function commitExcelImport(
    db: IDBDatabase,
    expected: FinanceBackup,
    rows: ExcelImportRow[],
): Promise<number> {
    const snapshot = structuredClone(expected);
    const input = structuredClone(rows);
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
                new Error("Nhập Excel đã bị hủy.")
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
                const current: FinanceBackup = {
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
                    accounts: accountRequest.result,
                    transactions: transactionRequest.result,
                    transfers: transferRequest.result,
                };

                assertImportSnapshot(current, snapshot, "Excel");
                // Rows are the approved new rows, not the complete workbook.
                // Do not reapply occurrence matching to a legacy subset: some
                // existing occurrences were already consumed by omitted rows.
                // Stable identities can still be checked without that context.
                const analysis = analyzeImportIdentity(input.filter(row => row.stableIdentity), current);
                if (analysis.conflicts.size || analysis.duplicates.size) {
                    throw new Error("Danh sách Excel đã thay đổi hoặc chứa giao dịch trùng. Hãy xem trước lại.");
                }

                const next: FinanceBackup = {
                    ...current,
                    transactions: [...current.transactions],
                    transfers: [...current.transfers],
                };

                for (const row of input) {
                    if (row.type === "transaction") {
                        next.transactions.push(row.data);
                    } else {
                        next.transfers.push(row.data);
                    }
                }

                // Kiểm tra toàn bộ dữ liệu trước khi ghi.
                buildFinanceOverview(parseBackup(JSON.stringify(next)));

                for (const row of input) {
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