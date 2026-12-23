import { DomainError } from "../finance/errors.js";
import { isSafeMinor } from "../finance/validation.js";
import { safeSubtractMinor, sumMinor } from "../finance/money.js";

/** Descriptive arithmetic over recorded months. Nothing here is a prediction or a score. */
export interface MonthlyFlow { month: string; incomeMinor: number; expenseMinor: number }
export const MIN_HISTORY_MONTHS = 3;

/** Exact integer mean, rounded half away from zero. */
export function averageMinor(values: readonly number[]): number {
    if (!values.length || values.some(value => !isSafeMinor(value))) throw new DomainError("INVALID_AMOUNT");
    const total = values.reduce((sum, value) => sum + BigInt(value), 0n), count = BigInt(values.length);
    const sign = total < 0n ? -1n : 1n;
    return Number((total * sign * 2n + count) / (count * 2n) * sign);
}

/** Months that can be compared: complete, and not before the first recorded activity. */
export function completeMonths(flows: readonly MonthlyFlow[], currentMonth: string): MonthlyFlow[] {
    const past = flows.filter(flow => flow.month < currentMonth).sort((a, b) => a.month.localeCompare(b.month));
    const first = past.findIndex(flow => flow.incomeMinor !== 0 || flow.expenseMinor !== 0);
    return first < 0 ? [] : past.slice(first);
}

export interface Stability {
    months: number;
    averageIncomeMinor: number;
    averageExpenseMinor: number;
    /** Months of average spending covered by liquid money, one decimal; null when undefined. */
    monthsCovered: number | null;
    positiveMonths: number;
    /** Largest minus smallest monthly spending. */
    expenseSpreadMinor: number;
}
export function describeStability(history: readonly MonthlyFlow[], liquidMinor: number): Stability | null {
    if (history.length < MIN_HISTORY_MONTHS) return null;
    const expenses = history.map(flow => flow.expenseMinor);
    const averageExpenseMinor = averageMinor(expenses);
    return {
        months: history.length, averageExpenseMinor,
        averageIncomeMinor: averageMinor(history.map(flow => flow.incomeMinor)),
        monthsCovered: averageExpenseMinor > 0 ? Math.floor(Math.max(0, liquidMinor) / averageExpenseMinor * 10) / 10 : null,
        positiveMonths: history.filter(flow => flow.incomeMinor > flow.expenseMinor).length,
        expenseSpreadMinor: safeSubtractMinor(Math.max(...expenses), Math.min(...expenses)),
    };
}

export function addMonths(month: string, offset: number): string {
    const [year, value] = month.split("-").map(Number), index = year * 12 + value - 1 + offset;
    return Math.floor(index / 12) + "-" + String(index % 12 + 1).padStart(2, "0");
}
export interface ProjectionPoint { month: string; averageMinor: number; lowMinor: number; highMinor: number }
export interface Projection {
    basisMonths: number;
    averageNetMinor: number;
    lowestNetMinor: number;
    highestNetMinor: number;
    points: ProjectionPoint[];
}
/**
 * Extends today's net worth by repeating what already happened: the average
 * recorded month, the lowest and the highest. Three plain "what if every month
 * looked like that" lines, so anyone can check them by hand.
 */
export function projectNetWorth(history: readonly MonthlyFlow[], startMinor: number, currentMonth: string, months: number): Projection | null {
    if (!Number.isInteger(months) || months < 1 || months > 24) throw new DomainError("INVALID_DATE");
    if (history.length < MIN_HISTORY_MONTHS) return null;
    const net = history.map(flow => safeSubtractMinor(flow.incomeMinor, flow.expenseMinor));
    const averageNetMinor = averageMinor(net), lowestNetMinor = Math.min(...net), highestNetMinor = Math.max(...net);
    const points: ProjectionPoint[] = [];
    let average = startMinor, low = startMinor, high = startMinor;
    for (let i = 1; i <= months; i++) {
        average = sumMinor([average, averageNetMinor]);
        low = sumMinor([low, lowestNetMinor]);
        high = sumMinor([high, highestNetMinor]);
        points.push({ month: addMonths(currentMonth, i), averageMinor: average, lowMinor: low, highMinor: high });
    }
    return { basisMonths: history.length, averageNetMinor, lowestNetMinor, highestNetMinor, points };
}
