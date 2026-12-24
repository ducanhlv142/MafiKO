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

/** One step for all records: a changed, missing or refunded one keeps every record in place. */
export function deleteTransactions(db: IDBDatabase, expected: readonly Transaction[]): Promise<void> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(["transactions", HISTORY_STORE], "readwrite");
        const request = tx.objectStore("transactions").getAll();
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Không xóa được giao dịch."));
        request.onsuccess = () => {
            try {
                const entries = request.result as Transaction[], current = new Map(entries.map(entry => [entry.id, entry]));
                const leaving = new Set(expected.map(entry => entry.id));
                for (const wanted of expected) {
                    const entry = current.get(wanted.id);
                    if (!entry) throw new Error("Giao dịch không còn tồn tại.");
                    if (!sameRecordState(entry, wanted)) throw new Error("Giao dịch đã thay đổi. Hãy tải lại trang.");
                }
                if (entries.some(entry => entry.refundOfId !== undefined && leaving.has(entry.refundOfId) && !leaving.has(entry.id)))
                    throw new Error("Hãy xóa các khoản hoàn tiền trước khi xóa khoản chi gốc.");
                for (const wanted of expected) deleteWithHistory(tx, "transactions", current.get(wanted.id)!);
            } catch (error) { failure = error; tx.abort(); }
        };
    });
}
