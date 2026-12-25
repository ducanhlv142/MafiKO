import { describe, it, expect } from "vitest";
import { addCustomCategory, assertValidCategoryCatalog, createDefaultCategories, normalizeCategoryName, updateCategoryDefinition } from "../../src/domain/finance/category-catalog.js";
import { categoryPreset, planCategoryPreset } from "../../src/domain/finance/category-preset.js";

describe("Complete category preset", () => {
    it("provides all 30 groups and 256 children with no duplicate names within a kind", () => {
        expect(categoryPreset.filter(g => g.kind === "expense")).toHaveLength(21);
        expect(categoryPreset.filter(g => g.kind === "income")).toHaveLength(9);
        expect(categoryPreset.reduce((n, g) => n + g.children.length, 0)).toBe(256);
        const defaults = createDefaultCategories();
        const plan = planCategoryPreset(defaults);
        expect(plan).toMatchObject({ existing: 11, archived: 0, blocked: 0 });
        expect(plan.created.filter(r => r.kind === "expense")).toHaveLength(218);
        expect(plan.created.filter(r => r.kind === "income")).toHaveLength(57);
        const all = [...defaults, ...plan.created];
        expect(all).toHaveLength(286);
        expect(new Set(all.map(r => r.kind + ":" + normalizeCategoryName(r.name))).size).toBe(286);
        assertValidCategoryCatalog(all);
        for (const group of categoryPreset) {
            const parent = all.find(r => r.name === group.name && r.kind === group.kind)!;
            expect(parent).toBeDefined();
            for (const name of group.children) {
                expect(all.find(r => r.kind === group.kind && r.name === name)?.parentId).toBe(parent.id);
            }
        }
        expect(planCategoryPreset(all)).toEqual({ created: [], existing: 286, archived: 0, blocked: 0 });
        expect(defaults).toEqual(createDefaultCategories());
    });

    it("reuses normalized names and aliases without changing existing IDs, parents, or renamed built-ins", () => {
        let records = createDefaultCategories();
        records = updateCategoryDefinition(records, "food", { name: "Ẩm thực", archived: false });
        records = addCustomCategory(records, "expense", "CÀ   PHÊ");
        records = addCustomCategory(records, "expense", "Xây dựng & cải tạo");
        records = addCustomCategory(records, "expense", "viễn thông & Dịch vụ định kỳ");
        const before = structuredClone(records);
        const plan = planCategoryPreset(records);
        expect(plan.created.find(r => r.name === "Ăn sáng")?.parentId).toBe("food");
        expect(plan.created.some(r => normalizeCategoryName(r.name) === "cà phê")).toBe(false);
        expect(plan.created.some(r => r.name === "Ăn uống" || r.name === "Xây dựng & cải tạo nhà")).toBe(false);
        expect(plan.created.find(r => r.name === "Thiết kế kiến trúc")?.parentId).toBe(records.find(r => r.name === "Xây dựng & cải tạo")?.id);
        expect(plan.created.find(r => r.name === "Cước điện thoại")?.parentId).toBe(records.find(r => r.name === "viễn thông & Dịch vụ định kỳ")?.id);
        expect(records).toEqual(before);
    });

    it("keeps archived categories and skips missing children under an archived parent", () => {
        let records = createDefaultCategories();
        records = addCustomCategory(records, "expense", "Cà phê", "food");
        const child = records.at(-1)!;
        records = updateCategoryDefinition(records, child.id, { name: child.name, parentId: "food", archived: true });
        records = updateCategoryDefinition(records, "food", { name: "Ăn uống", archived: true });
        const plan = planCategoryPreset(records);
        expect(plan.archived).toBe(2);
        expect(plan.blocked).toBe(10);
        expect(plan.created.some(r => r.parentId === "food" || r.name === "Cà phê")).toBe(false);
        expect(planCategoryPreset([...records, ...plan.created]).created).toEqual([]);
    });

    it("matches only within the same kind", () => {
        const records = addCustomCategory(createDefaultCategories(), "income", "Cà phê");
        expect(planCategoryPreset(records).created.find(r => r.name === "Cà phê")).toMatchObject({ kind: "expense", parentId: "food" });
    });
});
