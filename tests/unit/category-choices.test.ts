import { describe, expect, it } from "vitest";
import type { CategoryRecord } from "../../src/domain/finance/category-catalog";
import { arrangeChoices, searchChoices, visibleChoices } from "../../src/presentation/categories/category-choices.js";

const make = (id: string, name: string, parentId?: string, archived = false) => ({ id, name, kind: "expense", archived, ...(parentId ? { parentId } : {}) }) as unknown as CategoryRecord;
const records = [make("move", "Di chuyển"), make("lunch", "Ăn trưa", "food"), make("food", "Ăn uống"), make("noodle", "Phở", "lunch"), make("morning", "Ăn sáng", "food")];
const arranged = arrangeChoices(records, new Set(records.map(record => record.id)));
const lines = (expanded: string[]) => visibleChoices(arranged, new Set(expanded)).map(row => (row.whole ? "*" : "") + row.choice.id + ":" + row.level);

describe("Category choices", () => {
    it("shows only main categories until one is opened", () => {
        expect(lines([])).toEqual(["food:0", "move:0"]);
        expect(lines(["food"])).toEqual(["food:0", "*food:1", "morning:1", "lunch:1", "move:0"]);
        expect(lines(["food", "lunch"])).toEqual(["food:0", "*food:1", "morning:1", "lunch:1", "*lunch:2", "noodle:2", "move:0"]);
    });
    it("keeps a closed group closed even when a group inside it is open", () => {
        expect(lines(["lunch"])).toEqual(["food:0", "move:0"]);
    });
    it("counts direct children", () => {
        expect(visibleChoices(arranged, new Set())[0].group).toBe(2);
    });
    it("moves a child up when its parent is not offered, so nothing becomes unreachable", () => {
        const offered = arrangeChoices(records, new Set(["food", "noodle", "move"]));
        expect(offered.map(choice => [choice.id, choice.parentId, choice.path])).toEqual([["food", undefined, "Ăn uống"], ["noodle", "food", "Ăn uống / Phở"], ["move", undefined, "Di chuyển"]]);
        expect(arrangeChoices(records, new Set(["noodle"]))[0]).toMatchObject({ id: "noodle", depth: 0, path: "Phở" });
    });
    it("searches without accents, own names first", () => {
        expect(searchChoices(arranged, "an uong").map(row => row.choice.id)).toEqual(["food", "morning", "lunch", "noodle"]);
        expect(searchChoices(arranged, "ăn").map(row => row.choice.id).slice(-1)).toEqual(["noodle"]);
        expect(searchChoices(arranged, "DI CHUYEN").map(row => row.choice.id)).toEqual(["move"]);
        expect(searchChoices(arranged, "xyz")).toEqual([]);
    });
});
