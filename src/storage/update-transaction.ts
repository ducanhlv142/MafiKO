import { isUsable } from "../domain/finance/account-lifecycle.js";
import { HISTORY_STORE, addWithHistory, updateWithHistory, deleteWithHistory } from "./record-history.js";
import { stampUpdatedRecord, sameRecordState } from "../domain/finance/record-metadata.js";
import type { Transaction } from
    "../domain/finance/transaction";

import type { Account } from
    "../domain/finance/account";

import type { TransactionChanges } from
    "../application/commands/finance-mutation";

import {
    createCategoryCatalog,
    assertCategoryReference,
} from "../domain/finance/category-catalog.js";

import {
    isValidTransaction,
} from "../domain/finance/transaction.js";

import {
    isISODate,
} from "../domain/finance/validation.js";

import { DomainError } from
    "../domain/finance/errors.js";

export type {
    TransactionChanges,
} from "../application/commands/finance-mutation";

export function updateTransaction(
    db: IDBDatabase,
    expected: Transaction,
    changes: TransactionChanges,
    maxDate: string
): Promise<void> {

    return new Promise((resolve, reject) => {

        const tx = db.transaction(
            [
                "accounts",
                "transactions",
                "categories", HISTORY_STORE,
            ],
            "readwrite"
        );

        const store =
            tx.objectStore("transactions");

        const entryRequest =
            store.get(expected.id);

        const allEntries = store.getAll();
        const categoryRequest =
            tx.objectStore("categories").getAll();

        const accountRequest =
            tx.objectStore("accounts")
                .get(changes.accountId ?? expected.accountId);

        const originalRequest = tx.objectStore("accounts").get(expected.accountId);

        let failure: unknown;

        tx.oncomplete = () => resolve();

        tx.onabort = () => {

            reject(
                failure ??
                tx.error ??
                new Error(
                    "Không cập nhật được giao dịch."
                )
            );
        };

        originalRequest.onsuccess = () => {

            try {

                const entry:
                    Transaction | undefined =
                    entryRequest.result;

                const account:
                    Account | undefined =
                    accountRequest.result;

                if (!entry) {

                    throw new DomainError(
                        "RECORD_NOT_FOUND"
                    );
                }

                if (!account) {

                    throw new DomainError(
                        "ACCOUNT_NOT_FOUND"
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

                if (account.id !== entry.accountId) {

                    const original: Account | undefined = originalRequest.result;

                    if (!original) throw new DomainError("ACCOUNT_NOT_FOUND");

                    if (account.currency !== original.currency) throw new DomainError("CURRENCY_MISMATCH");

                    if (!isUsable(account)) throw new DomainError("ACCOUNT_LOCKED");
                }

                const next: Transaction = {

                    ...entry,

                    accountId: account.id,

                    kind: changes.kind,

                    amountMinor:
                        changes.amountMinor,

                    date: changes.date,

                    note: changes.note,

                    categoryId:
                        changes.categoryId,
                };

                if (!isValidTransaction(next)) {

                    throw new DomainError(
                        "INVALID_TRANSACTION"
                    );
                }

                if (
                    !isISODate(maxDate) ||

                    next.date <
                    account.openingBalanceDate ||

                    next.date > maxDate
                ) {

                    throw new DomainError(
                        "INVALID_DATE"
                    );
                }

                const catalog =
                    createCategoryCatalog(
                        categoryRequest.result
                    );

                const categoryUnchanged =

                    entry.categoryId ===
                    next.categoryId &&

                    entry.kind === next.kind;

                assertCategoryReference(
                    catalog,
                    next.categoryId,
                    next.kind,
                    categoryUnchanged
                );

                updateWithHistory(tx, "transactions", entry, stampUpdatedRecord(entry, next, new Date().toISOString()));

            } catch (error) {

                failure = error;

                tx.abort();
            }
        };
    });
}