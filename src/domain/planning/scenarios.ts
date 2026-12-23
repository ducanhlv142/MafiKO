import { DomainError } from "../finance/errors.js";
import { isNonNegativeMinor, isSafeMinor } from "../finance/validation.js";
import { safeSubtractMinor, sumMinor } from "../finance/money.js";
import { addMonths } from "./cash-flow.js";

/** "What if" arithmetic for Financial Resilience. Every result is an assumption, never a forecast. */
export const scenarioKinds = ["income-drop", "expense-rise", "income-loss", "asset-shift", "income-rise", "windfall"] as const;
export type ScenarioKind = typeof scenarioKinds[number];
export interface ScenarioInput {
    kind: ScenarioKind;
    monthlyIncomeMinor: number;
    monthlyExpenseMinor: number;
    /** Money that can be used now: accounts and savings. */
    reserveMinor: number;
    /** Whole percent for the change; ignored for income-loss and windfall. */
    percent: number;
    /** Only for windfall. */
    amountMinor: number;
    /** Months the change lasts (1–36). */
    months: number;
    startMonth: string;
}
export interface ScenarioResult {
    incomeMinor: number;
    expenseMinor: number;
    monthlyNetMinor: number;
    startingReserveMinor: number;
    points: { month: string; baselineMinor: number; scenarioMinor: number }[];
    /** First month whose closing reserve is below zero. */
    shortfallMonth: string | null;
    /** Reduction of monthly spending that would keep the final reserve at or above zero. */
    monthlyGapMinor: number;
}

/** amount × percent / 100 in integers, rounded toward zero. */
export function percentOf(amountMinor: number, percent: number): number {
    if (!isSafeMinor(amountMinor) || !Number.isInteger(percent)) throw new DomainError("INVALID_AMOUNT");
    const value = BigInt(amountMinor) * BigInt(percent) / 100n, max = BigInt(Number.MAX_SAFE_INTEGER);
    if (value > max || value < -max) throw new DomainError("MONEY_OVERFLOW");
    return Number(value);
}

export function simulateScenario(input: ScenarioInput): ScenarioResult {
    const { kind, monthlyIncomeMinor, monthlyExpenseMinor, reserveMinor, percent, amountMinor, months, startMonth } = input;
    const maxPercent = kind === "income-drop" || kind === "asset-shift" ? 100 : 1000;
    if (!scenarioKinds.includes(kind) || !isNonNegativeMinor(monthlyIncomeMinor) || !isNonNegativeMinor(monthlyExpenseMinor) ||
        !isSafeMinor(reserveMinor) || !isNonNegativeMinor(amountMinor) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth) ||
        !Number.isInteger(months) || months < 1 || months > 36 || !Number.isInteger(percent) || percent < 0 || percent > maxPercent)
        throw new DomainError("INVALID_AMOUNT");
    const incomeMinor = kind === "income-loss" ? 0
        : kind === "income-drop" ? safeSubtractMinor(monthlyIncomeMinor, percentOf(monthlyIncomeMinor, percent))
        : kind === "income-rise" ? sumMinor([monthlyIncomeMinor, percentOf(monthlyIncomeMinor, percent)])
        : monthlyIncomeMinor;
    const expenseMinor = kind === "expense-rise" ? sumMinor([monthlyExpenseMinor, percentOf(monthlyExpenseMinor, percent)]) : monthlyExpenseMinor;
    const startingReserveMinor = kind === "asset-shift" ? safeSubtractMinor(reserveMinor, Math.max(0, percentOf(reserveMinor, percent)))
        : kind === "windfall" ? sumMinor([reserveMinor, amountMinor]) : reserveMinor;
    const baselineNet = safeSubtractMinor(monthlyIncomeMinor, monthlyExpenseMinor);
    const monthlyNetMinor = safeSubtractMinor(incomeMinor, expenseMinor);
    let baseline = reserveMinor, scenario = startingReserveMinor, shortfallMonth: string | null = null;
    const points: ScenarioResult["points"] = [];
    for (let i = 0; i < months; i++) {
        baseline = sumMinor([baseline, baselineNet]);
        scenario = sumMinor([scenario, monthlyNetMinor]);
        const month = addMonths(startMonth, i);
        if (scenario < 0 && !shortfallMonth) shortfallMonth = month;
        points.push({ month, baselineMinor: baseline, scenarioMinor: scenario });
    }
    const missing = scenario < 0 ? -BigInt(scenario) : 0n;
    return {
        incomeMinor, expenseMinor, monthlyNetMinor, startingReserveMinor, points, shortfallMonth,
        monthlyGapMinor: Number((missing + BigInt(months) - 1n) / BigInt(months)),
    };
}
