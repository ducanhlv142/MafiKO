import type {
    CategoryRecord,
    CategoryKind,
} from "../../domain/finance/category-catalog";

import {
    assertValidCategoryCatalog,
    normalizeCategoryName,
} from "../../domain/finance/category-catalog.js";

export interface CategoryTreeRow {
    record: CategoryRecord;
    depth: number;
    path: string;
}

export type CategoryKindFilter =
    CategoryKind | "all";

export type CategoryStatusFilter =
    "all" | "active" | "archived";

export function buildCategoryTree(
    records: readonly CategoryRecord[]
): CategoryTreeRow[] {

    assertValidCategoryCatalog(records);

    const groups = new Map<
        string | undefined,
        CategoryRecord[]
    >();

    for (const record of records) {

        const children =
            groups.get(record.parentId) ?? [];

        children.push(record);

        groups.set(
            record.parentId,
            children
        );
    }

    for (const children of groups.values()) {

        children.sort((a, b) =>

            a.kind.localeCompare(b.kind) ||

            a.name.localeCompare(b.name, "vi") ||

            a.id.localeCompare(b.id)
        );
    }

    const result: CategoryTreeRow[] = [];

    const stack: CategoryTreeRow[] =
        (groups.get(undefined) ?? [])
            .map(record => ({
                record,
                depth: 0,
                path: record.name,
            }))
            .reverse();

    while (stack.length > 0) {

        const row = stack.pop()!;

        result.push(row);

        const children =
            groups.get(row.record.id) ?? [];

        for (
            let i = children.length - 1;
            i >= 0;
            i--
        ) {

            const child = children[i];

            stack.push({

                record: child,

                depth: row.depth + 1,

                path: `${row.path} / ${child.name}`,
            });
        }
    }

    return result;
}

export function filterCategoryTree(
    rows: readonly CategoryTreeRow[],
    kind: CategoryKindFilter,
    status: CategoryStatusFilter,
    query: string
): CategoryTreeRow[] {

    const normalized =
        normalizeCategoryName(query);

    return rows.filter(row => {

        const category = row.record;

        return (

            (
                kind === "all" ||
                category.kind === kind
            ) &&

            (
                status === "all" ||

                (
                    status === "active" &&
                    !category.archived
                ) ||

                (
                    status === "archived" &&
                    category.archived
                )
            ) &&

            normalizeCategoryName(row.path)
                .includes(normalized)
        );
    });
}

export function getParentOptions(
    rows: readonly CategoryTreeRow[],
    kind: CategoryKind,
    editing?: CategoryRecord
): CategoryTreeRow[] {

    const byId = new Map(
        rows.map(row => [
            row.record.id,
            row.record,
        ])
    );

    return rows.filter(row => {

        const candidate = row.record;

        if (candidate.kind !== kind) {
            return false;
        }

        if (
            candidate.archived &&
            !editing?.archived
        ) {
            return false;
        }

        let current: CategoryRecord | undefined =
            candidate;

        while (current) {

            // Prevent choosing itself or its descendants.

            if (current.id === editing?.id) {
                return false;
            }

            current = current.parentId === undefined

                ? undefined

                : byId.get(current.parentId);
        }

        return true;
    });
}