import { HISTORY_STORE, addWithHistory, updateWithHistory, deleteWithHistory } from "./record-history.js";
import { sameRecordState } from "../domain/finance/record-metadata.js";
import type { Transfer } from "../domain/finance/transfer";

export function deleteTransfer(
    db: IDBDatabase,
    expected: Transfer,
): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(["transfers", HISTORY_STORE], "readwrite");

        const store = tx.objectStore("transfers");
        const request = store.get(expected.id);

        let reason = "Không xóa được khoản chuyển tiền.";

        tx.oncomplete = () => resolve();

        tx.onabort = () => {
            reject(tx.error ?? new Error(reason));
        };

        request.onsuccess = () => {
            const transfer: Transfer | undefined =
                request.result;

            if (!transfer) {
                reason = "Khoản chuyển tiền không còn tồn tại.";
                tx.abort();
                return;
            }

            if (
                !sameRecordState(transfer, expected)
            ) {
                reason =
                    "Khoản chuyển đã thay đổi. Hãy tải lại trang.";

                tx.abort();
                return;
            }

            try {
                deleteWithHistory(tx, "transfers", transfer);
            } catch (error) {
                reason = error instanceof Error ? error.message : reason;
                tx.abort();
            }
        };
    });
}