import {
    describe,
    it,
    expect,
} from "vitest";

import {
    createDefaultCategories,
    addCustomCategory,
    updateCategoryDefinition,
} from "../../src/domain/finance/category-catalog.js";

import {
    buildCategoryTree,
    filterCategoryTree,
    getParentOptions,
} from "../../src/presentation/categories/category-tree.js";

function makeTreeFixture() {

    let records = addCustomCategory(
        createDefaultCategories(),
        "expense",
        "Cà phê",
        "food"
    );

    const coffee =
        records[records.length - 1];

    records = addCustomCategory(
        records,
        "expense",
        "Cà phê sáng",
        coffee.id
    );

    const morning =
        records[records.length - 1];

    return {
        records,
        coffee,
        morning,
    };
}

describe("Category Tree Presentation", () => {

    it("displays all default categories as roots", () => {

        const tree = buildCategoryTree(
            createDefaultCategories()
        );

        expect(tree).toHaveLength(11);

        expect(
            tree.every(row => row.depth === 0)
        ).toBe(true);
    });

    it("preserves nested category hierarchy", () => {

        const {
            records,
            coffee,
            morning,
        } = makeTreeFixture();

        const tree =
            buildCategoryTree(records);

        const parentIndex = tree.findIndex(
            row => row.record.id === "food"
        );

        const childIndex = tree.findIndex(
            row => row.record.id === coffee.id
        );

        const grandchildIndex = tree.findIndex(
            row => row.record.id === morning.id
        );

        expect(childIndex)
            .toBe(parentIndex + 1);

        expect(grandchildIndex)
            .toBe(childIndex + 1);

        expect(tree[childIndex].depth)
            .toBe(1);

        expect(tree[grandchildIndex].depth)
            .toBe(2);

        expect(tree[grandchildIndex].path)
            .toBe(
                "Ăn uống / Cà phê / Cà phê sáng"
            );
    });

    it("filters categories by transaction kind", () => {

        const tree = buildCategoryTree(
            createDefaultCategories()
        );

        const visible = filterCategoryTree(
            tree,
            "income",
            "all",
            ""
        );

        expect(visible).toHaveLength(5);

        expect(
            visible.every(
                row => row.record.kind === "income"
            )
        ).toBe(true);
    });

    it("filters archived categories", () => {

        const records = updateCategoryDefinition(
            createDefaultCategories(),
            "food",
            {
                name: "Ăn uống",
                archived: true,
            }
        );

        const visible = filterCategoryTree(
            buildCategoryTree(records),
            "all",
            "archived",
            ""
        );

        expect(visible).toHaveLength(1);

        expect(visible[0].record.id)
            .toBe("food");
    });

    it("supports normalized search and category paths", () => {

        const { records } =
            makeTreeFixture();

        const visible = filterCategoryTree(
            buildCategoryTree(records),
            "expense",
            "all",
            "  CÀ   PHÊ "
        );

        expect(
            visible.map(row => row.record.name)
        ).toEqual([
            "Cà phê",
            "Cà phê sáng",
        ]);
    });

    it("excludes the edited category and its descendants from parent options", () => {

        const {
            records,
            coffee,
            morning,
        } = makeTreeFixture();

        const food = records.find(
            record => record.id === "food"
        )!;

        const options = getParentOptions(
            buildCategoryTree(records),
            "expense",
            food
        );

        const ids = options.map(
            row => row.record.id
        );

        expect(ids).not.toContain("food");

        expect(ids).not.toContain(coffee.id);

        expect(ids).not.toContain(morning.id);

        expect(ids).not.toContain("salary");

        expect(ids).toContain("transport");
    });

    it("excludes archived parents when creating active categories", () => {

        const records = updateCategoryDefinition(
            createDefaultCategories(),
            "food",
            {
                name: "Ăn uống",
                archived: true,
            }
        );

        const options = getParentOptions(
            buildCategoryTree(records),
            "expense"
        );

        expect(
            options.some(
                row => row.record.id === "food"
            )
        ).toBe(false);
    });
});