import { HISTORY_STORE, addWithHistory, updateWithHistory, deleteWithHistory } from "./record-history.js";
import { stampUpdatedRecord, sameRecordState } from "../domain/finance/record-metadata.js";
import type { Transaction } from
    "../domain/finance/transaction";

import {
    createCategoryCatalog,
    assertCategoryReference,
} from "../domain/finance/category-catalog.js";

import { DomainError } from
    "../domain/finance/errors.js";

export function changeCategory(
    db: IDBDatabase,
    expected: Transaction,
    categoryId: NonNullable<
        Transaction["categoryId"]
    >
): Promise<void> {

    return new Promise((resolve, reject) => {

        const tx = db.transaction(
            [
                "transactions",
                "categories", HISTORY_STORE,
            ],
            "readwrite"
        );

        const store =
            tx.objectStore("transactions");

        const request =
            store.get(expected.id);

        const allEntries = store.getAll();
        const categoryRequest =
            tx.objectStore("categories").getAll();

        let failure: unknown;

        tx.oncomplete = () => resolve();

        tx.onabort = () => {

            reject(
                failure ??
                tx.error ??
                new Error(
                    "Không lưu được danh mục."
                )
            );
        };

        categoryRequest.onsuccess = () => {

            try {

                const entry:
                    Transaction | undefined =
                    request.result;

                if (!entry) {

                    throw new DomainError(
                        "RECORD_NOT_FOUND"
                    );
                }

                if (
                    !sameRecordState(entry, expected)
                ) {

                    throw new DomainError(
                        "RECORD_CONFLICT"
                    );
                }

                if (entry.refundOfId !== undefined || entry.allocations !== undefined ||
                    (allEntries.result as Transaction[]).some(t => t.refundOfId === entry.id))
                    throw new DomainError("INVALID_TRANSACTION", "Giao dịch có hoàn tiền/chia danh mục. Hãy xử lý ở trang Điều chỉnh.");

                const catalog =
                    createCategoryCatalog(
                        categoryRequest.result
                    );

                assertCategoryReference(
                    catalog,
                    categoryId,
                    entry.kind
                );

                updateWithHistory(tx, "transactions", entry, stampUpdatedRecord(entry, {

                    ...entry,

                    categoryId,
                }, new Date().toISOString()));

            } catch (error) {

                failure = error;

                tx.abort();
            }
        };
    });
}