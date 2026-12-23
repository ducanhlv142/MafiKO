import { describe, it, expect } from "vitest";
import { addMonths, averageMinor, completeMonths, describeStability, projectNetWorth } from "../../src/domain/planning/cash-flow.js";
import { percentOf, simulateScenario } from "../../src/domain/planning/scenarios.js";
import type { ScenarioInput } from "../../src/domain/planning/scenarios";

const flow = (month: string, incomeMinor: number, expenseMinor: number) => ({ month, incomeMinor, expenseMinor });
describe("Cash flow description", () => {
    it("averages exactly and rounds half away from zero", () => {
        expect(averageMinor([1, 2])).toBe(2); expect(averageMinor([-1, -2])).toBe(-2); expect(averageMinor([10, 11, 11])).toBe(11);
        expect(averageMinor([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER])).toBe(Number.MAX_SAFE_INTEGER);
        expect(() => averageMinor([])).toThrow(); expect(() => averageMinor([.5])).toThrow();
    });
    it("uses complete months only, starting at the first activity", () => {
        const flows = [flow("2026-08", 0, 0), flow("2026-09", 0, 50), flow("2026-10", 0, 0), flow("2026-11", 90, 10), flow("2026-12", 5, 5)];
        expect(completeMonths(flows, "2026-12").map(item => item.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
        expect(completeMonths([flow("2026-08", 0, 0)], "2026-12")).toEqual([]);
    });
    it("says nothing with less than three months of history", () => {
        const two = [flow("2026-10", 9, 1), flow("2026-11", 9, 1)];
        expect(describeStability(two, 100)).toBeNull(); expect(projectNetWorth(two, 100, "2026-12", 6)).toBeNull();
    });
    it("describes coverage without rounding up", () => {
        const history = [flow("2026-09", 100, 60), flow("2026-10", 50, 60), flow("2026-11", 100, 60)];
        expect(describeStability(history, 119)).toEqual({ months: 3, averageExpenseMinor: 60, averageIncomeMinor: 83, monthsCovered: 1.9, positiveMonths: 2, expenseSpreadMinor: 0 });
        expect(describeStability(history, -50)?.monthsCovered).toBe(0);
        expect(describeStability(history.map(item => ({ ...item, expenseMinor: 0 })), 10)?.monthsCovered).toBeNull();
    });
    it("projects by plain repeated addition across a year end", () => {
        const result = projectNetWorth([flow("2026-09", 10, 0), flow("2026-10", 0, 20), flow("2026-11", 40, 0)], 1000, "2026-12", 2)!;
        expect(result).toMatchObject({ basisMonths: 3, averageNetMinor: 10, lowestNetMinor: -20, highestNetMinor: 40 });
        expect(result.points).toEqual([{ month: "2027-01", averageMinor: 1010, lowMinor: 980, highMinor: 1040 }, { month: "2027-02", averageMinor: 1020, lowMinor: 960, highMinor: 1080 }]);
        expect(addMonths("2026-01", -1)).toBe("2025-12");
    });
});
describe("Resilience scenarios", () => {
    const base: ScenarioInput = { kind: "income-drop", monthlyIncomeMinor: 1000, monthlyExpenseMinor: 800, reserveMinor: 500, percent: 30, amountMinor: 0, months: 6, startMonth: "2026-12" };
    it("computes each scenario from stated assumptions", () => {
        expect(simulateScenario(base)).toMatchObject({ incomeMinor: 700, monthlyNetMinor: -100, shortfallMonth: "2027-05", monthlyGapMinor: 17 });
        expect(simulateScenario({ ...base, kind: "expense-rise", percent: 50 })).toMatchObject({ expenseMinor: 1200, monthlyNetMinor: -200, shortfallMonth: "2027-02" });
        expect(simulateScenario({ ...base, kind: "income-loss" })).toMatchObject({ incomeMinor: 0, shortfallMonth: "2026-12" });
        expect(simulateScenario({ ...base, kind: "asset-shift", percent: 20 })).toMatchObject({ startingReserveMinor: 400, shortfallMonth: null, monthlyGapMinor: 0 });
        expect(simulateScenario({ ...base, kind: "income-rise", percent: 50 }).points.at(-1)).toMatchObject({ baselineMinor: 1700, scenarioMinor: 4700 });
        expect(simulateScenario({ ...base, kind: "windfall", amountMinor: 9000 }).startingReserveMinor).toBe(9500);
    });
    it("never worsens a negative reserve when assets fall", () => {
        expect(simulateScenario({ ...base, kind: "asset-shift", reserveMinor: -100 }).startingReserveMinor).toBe(-100);
    });
    it("rejects impossible input and overflow", () => {
        for (const change of [{ percent: 101 }, { percent: 1.5 }, { months: 0 }, { months: 37 }, { monthlyIncomeMinor: -1 }, { startMonth: "2026-13" }, { kind: "x" as never }]) expect(() => simulateScenario({ ...base, ...change })).toThrow();
        expect(() => percentOf(Number.MAX_SAFE_INTEGER, 200)).toThrow(); expect(percentOf(-155, 10)).toBe(-15);
    });
});
