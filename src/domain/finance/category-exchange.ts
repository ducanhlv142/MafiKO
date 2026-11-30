import type {
    CategoryCatalog,
    CategoryKind,
} from "./category-catalog";

import {
    createDefaultCategories,
    normalizeCategoryName,
} from "./category-catalog.js";

import { DomainError } from "./errors.js";

export function getCategoryExportLabel(
    catalog: CategoryCatalog,
    kind: CategoryKind,
    categoryId: string | undefined
): string {

    if (categoryId === undefined) {

        return "Chưa phân loại";
    }

    return catalog.get(
        categoryId,
        kind
    ).name;
}

export function resolveImportedCategory(
    catalog: CategoryCatalog,
    kind: CategoryKind,
    label: string,
    explicitId?: string
): string | undefined {

    // Modern format: stable ID is authoritative.

    if (explicitId !== undefined) {

        if (explicitId === "") {

            if (
                label !== "" &&
                label !== "Chưa phân loại"
            ) {
                throw new DomainError(
                    "INVALID_CATEGORY",
                    "Danh mục có tên nhưng thiếu ID."
                );
            }

            return undefined;
        }

        return catalog.get(
            explicitId,
            kind
        ).id;
    }

    // Legacy format: resolve the display name.

    if (
        label === "" ||
        label === "Chưa phân loại"
    ) {

        return undefined;
    }

    const normalized =
        normalizeCategoryName(label);

    const matches = new Set<string>();

    for (const category of
        catalog.list(kind, true)) {

        if (
            normalizeCategoryName(
                category.name
            ) === normalized
        ) {

            matches.add(category.id);
        }
    }

    // Recognize old built-in names after renaming.

    for (const category of
        createDefaultCategories()) {

        if (
            category.kind === kind &&

            normalizeCategoryName(
                category.name
            ) === normalized
        ) {

            matches.add(category.id);
        }
    }

    if (matches.size === 0) {

        throw new DomainError(
            "CATEGORY_NOT_FOUND",
            `Không tìm thấy danh mục "${label}".`
        );
    }

    if (matches.size > 1) {

        throw new DomainError(
            "CATEGORY_CONFLICT",
            `Tên danh mục "${label}" không xác định duy nhất.`
        );
    }

    const id = [...matches][0];

    return catalog.get(id, kind).id;
}