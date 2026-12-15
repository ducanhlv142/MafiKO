import { HISTORY_STORE, addWithHistory, updateWithHistory, deleteWithHistory } from "./record-history.js";
import { sameRecordState } from "../domain/finance/record-metadata.js";
import type { Transaction } from "../domain/finance/transaction";

export function deleteTransaction(
    db: IDBDatabase,
    expected: Transaction,
): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(
            ["transactions", HISTORY_STORE],
            "readwrite"
        );

        const store = tx.objectStore("transactions");
        const allEntries = store.getAll();
        const request = store.get(expected.id);

        let reason = "Không xóa được giao dịch.";

        tx.oncomplete = () => resolve();

        tx.onabort = () => {
            reject(tx.error ?? new Error(reason));
        };

        request.onsuccess = () => {
            const entry: Transaction | undefined =
                request.result;

            if (!entry) {
                reason = "Giao dịch không còn tồn tại.";
                tx.abort();
                return;
            }

            if (
                !sameRecordState(entry, expected)
            ) {
                reason =
                    "Giao dịch đã thay đổi. Hãy tải lại trang.";

                tx.abort();
                return;
            }

            try {
                if ((allEntries.result as Transaction[]).some(t => t.refundOfId === entry.id))
                    throw new Error("Hãy xóa các khoản hoàn tiền trước khi xóa khoản chi gốc.");
                deleteWithHistory(tx, "transactions", entry);
            } catch (error) {
                reason = error instanceof Error ? error.message : reason;
                tx.abort();
            }
        };
    });
}