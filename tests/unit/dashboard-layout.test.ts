import { describe, it, expect } from "vitest";
import { defaultLayout, moveWidget, normalizeLayout, placeBefore, setHidden } from "../../src/presentation/dashboard/layout.js";

describe("Dashboard arrangement", () => {
    it("recovers from any stored value and keeps every widget reachable", () => {
        for (const value of [null, 3, "x", [], {}, { order: { overview: "x" }, hidden: 4 }]) expect(normalizeLayout(value)).toEqual(defaultLayout());
        const partial = normalizeLayout({ order: { overview: ["due", "due", "removed-widget", "flow"] }, hidden: ["due", "goals", "unknown"] });
        expect(partial.order.overview).toEqual(["due", "flow", "goals", "budgets"]); expect(partial.hidden).toEqual(["goals"]);
    });
    it("moves among visible widgets and stops at the edges", () => {
        const layout = setHidden(defaultLayout(), "goals", true);
        expect(moveWidget(layout, "budgets", -1).order.overview).toEqual(["budgets", "flow", "goals", "due"]);
        expect(moveWidget(layout, "flow", -1)).toBe(layout); expect(moveWidget(layout, "due", 1)).toBe(layout);
    });
    it("drops before or after depending on direction and never across layers", () => {
        const layout = defaultLayout();
        expect(placeBefore(layout, "flow", "budgets").order.overview).toEqual(["goals", "budgets", "flow", "due"]);
        expect(placeBefore(layout, "due", "flow").order.overview).toEqual(["due", "flow", "goals", "budgets"]);
        expect(placeBefore(layout, "flow", "spending")).toBe(layout);
    });
    it("does not allow obligations to be hidden", () => { const layout = defaultLayout(); expect(setHidden(layout, "due", true)).toBe(layout); });
});
