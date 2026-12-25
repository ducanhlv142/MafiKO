import type {
    CategoryRecord,
    CategoryKind,
    CategoryChanges,
} from "../../domain/finance/category-catalog";

export type CategoryDefinitionChanges = Pick<
    CategoryChanges,
    "name" | "parentId"
>;

export type CategoryMutationCommand =

    | {
        type: "category.applyPreset";
        expected: readonly CategoryRecord[];
    }

    | {
        type: "category.create";

        kind: CategoryKind;

        name: string;

        parentId?: string;
    }

    | {
        type: "category.update";

        expected: CategoryRecord;

        changes: CategoryDefinitionChanges;
    }

    | {
        type: "category.setArchived";

        expected: CategoryRecord;

        archived: boolean;
    };