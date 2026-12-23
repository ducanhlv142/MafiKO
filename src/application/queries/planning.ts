import type { SupportedCurrencyCode } from "../../domain/finance/currency";
import { sumMinor } from "../../domain/finance/money.js";
import { completeMonths, describeStability } from "../../domain/planning/cash-flow.js";
import type { MonthlyFlow, Stability } from "../../domain/planning/cash-flow";
import { buildDashboard } from "./dashboard.js";
import type { DashboardSnapshot } from "./dashboard";

export const PLANNING_WINDOW_MONTHS = 12;
export interface PlanningBasis { history: MonthlyFlow[]; availableMinor: number; stability: Stability | null }
/**
 * One basis for every "how long would it last" figure in the app: complete months
 * within the last twelve, as of today. Display filters must not change it, or the
 * dashboard and MafiKO Mind would show different answers to the same question.
 */
export function planningBasis(snapshot: DashboardSnapshot, currency: SupportedCurrencyCode, asOf: string): PlanningBasis {
    const month = asOf.slice(0, 7), data = buildDashboard(snapshot, { currency, asOf, month, trendMonths: PLANNING_WINDOW_MONTHS });
    const history = completeMonths(data.trend, month), availableMinor = sumMinor([data.health.liquidNetMinor, data.health.savingsMinor]);
    return { history, availableMinor, stability: describeStability(history, availableMinor) };
}
