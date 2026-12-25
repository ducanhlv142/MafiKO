import { planCategoryPreset } from "../../domain/finance/category-preset.js";
import { HISTORY_STORE, addWithHistory, updateWithHistory, deleteWithHistory } from "../../storage/record-history.js";
import { stampCreatedRecord, stampUpdatedRecord, sameRecordState, sameRecordSet } from "../../domain/finance/record-metadata.js";
import type { CategoryRecord } from
    "../../domain/finance/category-catalog";

import type { CategoryMutationCommand } from
    "../../application/commands/category-mutation";

import {
    assertValidCategoryCatalog,
    addCustomCategory,
    updateCategoryDefinition,
} from "../../domain/finance/category-catalog.js";

import { DomainError } from
    "../../domain/finance/errors.js";

export function mutateCategory(
    db: IDBDatabase,
    command: CategoryMutationCommand
): Promise<void> {

    return new Promise((resolve, reject) => {

        const input = structuredClone(command);

        const tx = db.transaction(
            ["categories", HISTORY_STORE],
            "readwrite"
        );

        const store =
            tx.objectStore("categories");

        const request =
            store.getAll();

        let failure: unknown;

        tx.oncomplete = () => resolve();

        tx.onabort = () => {

            reject(

                failure ??

                tx.error ??

                new Error(
                    "Không cập nhật được danh mục."
                )
            );
        };

        request.onsuccess = () => {

            try {

                const records: CategoryRecord[] =
                    request.result;

                assertValidCategoryCatalog(records);

                if (input.type === "category.applyPreset") {
                    if (!sameRecordSet(records, input.expected)) {
                        throw new DomainError("RECORD_CONFLICT");
                    }
                    const plan = planCategoryPreset(records);
                    const now = new Date().toISOString();
                    for (const record of plan.created) {
                        addWithHistory(tx, "categories", stampCreatedRecord(record, now));
                    }
                    return;
                }

                // ============================
                // CREATE
                // ============================

                if (input.type === "category.create") {

                    const next =
                        addCustomCategory(

                            records,

                            input.kind,

                            input.name,

                            input.parentId
                        );

                    const created =
                        next[next.length - 1];

                    addWithHistory(tx, "categories", stampCreatedRecord(created, new Date().toISOString()));

                    return;
                }

                // ============================
                // OPTIMISTIC CONCURRENCY
                // ============================

                const current = records.find(
                    category =>
                        category.id === input.expected.id
                );

                if (!current) {

                    throw new DomainError(
                        "CATEGORY_NOT_FOUND"
                    );
                }

                if (
                    !sameRecordState(
                        current,
                        input.expected
                    )
                ) {

                    throw new DomainError(
                        "RECORD_CONFLICT"
                    );
                }

                // ============================
                // UPDATE / ARCHIVE / RESTORE
                // ============================

                const changes =

                    input.type === "category.update"

                        ? {

                            name: input.changes.name,

                            parentId:
                                input.changes.parentId,

                            archived:
                                current.archived,
                        }

                        : {

                            name: current.name,

                            parentId: current.parentId,

                            archived: input.archived,
                        };

                const next =
                    updateCategoryDefinition(

                        records,

                        current.id,

                        changes
                    );

                const updated = next.find(
                    category =>
                        category.id === current.id
                );

                if (!updated) {

                    throw new DomainError(
                        "CATEGORY_NOT_FOUND"
                    );
                }

                updateWithHistory(tx, "categories", current, stampUpdatedRecord(current, updated, new Date().toISOString()));

            } catch (error) {

                failure = error;

                tx.abort();
            }
        };
    });
}