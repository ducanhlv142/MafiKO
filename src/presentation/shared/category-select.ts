import { uiText } from "./workspace-localization.js";
import { asCategoryTree } from "../categories/category-picker.js";
import type {
    CategoryCatalog,
    CategoryKind,
} from "../../domain/finance/category-catalog";

interface CategorySelectOptions {

    selectedId?: string;

    includeUncategorized?: boolean;

    keepArchivedIds?: readonly string[];
}

export function populateCategorySelect(
    select: HTMLSelectElement,
    catalog: CategoryCatalog,
    kind: CategoryKind,
    options: CategorySelectOptions = {}
): void {

    const selectedId =
        options.selectedId ?? select.value;

    const keepArchived = new Set(
        options.keepArchivedIds ?? []
    );

    const records = catalog.list(
        kind,
        true
    ).filter(category =>

        !category.archived ||

        keepArchived.has(category.id)
    );

    select.replaceChildren();

    if (options.includeUncategorized) {

        select.add(
            new Option(
                uiText("Chưa phân loại","Uncategorized"),
                ""
            )
        );

    } else {

        const placeholder =
            new Option(
                uiText("Chọn danh mục","Select category"),
                ""
            );

        placeholder.disabled = true;

        select.add(placeholder);
    }

    for (const category of records) {

        const label = category.archived

            ? uiText(`${category.name} (Đã lưu trữ)`,`${category.name} (Archived)`)

            : category.name;

        select.add(
            new Option(
                label,
                category.id
            )
        );
    }

    if (
        Array.from(select.options).some(
            option => option.value === selectedId
        )
    ) {

        select.value = selectedId;

    } else {

        select.value = "";
    }

    asCategoryTree(select, records);
}
