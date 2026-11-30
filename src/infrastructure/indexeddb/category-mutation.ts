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

// Compare business fields instead of JSON property order.

function sameCategory(
    a: CategoryRecord,
    b: CategoryRecord
): boolean {

    return (

        a.id === b.id &&

        a.kind === b.kind &&

        a.name === b.name &&

        a.parentId === b.parentId &&

        a.archived === b.archived
    );
}

export function mutateCategory(
    db: IDBDatabase,
    command: CategoryMutationCommand
): Promise<void> {

    return new Promise((resolve, reject) => {

        const input = structuredClone(command);

        const tx = db.transaction(
            "categories",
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

                    store.add(created);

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
                    !sameCategory(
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

                store.put(updated);

            } catch (error) {

                failure = error;

                tx.abort();
            }
        };
    });
}