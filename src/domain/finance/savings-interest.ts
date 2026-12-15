import type { SavingsPlan, SavingsMovement } from "./savings";
import { summarizeSavings } from "./savings.js";
import { daysBetween } from "./loan-interest.js";
import { isISODate } from "./validation.js";
import { DomainError } from "./errors.js";
import { safeAddMinor } from "./money.js";

export type SavingsMaturity = "notStarted" | "closed" | "flexible" | "active" | "dueSoon" | "dueToday" | "overdue";

export function getSavingsMaturity(plan: SavingsPlan, movements: readonly SavingsMovement[], asOf: string) {
    if (!isISODate(asOf)) throw new DomainError("INVALID_DATE");
    const summary = summarizeSavings(plan, movements.filter(m => m.date <= asOf));
    if (asOf < plan.startDate) return { status: "notStarted" as const, daysRemaining: null };
    if (summary.status === "closed") return { status: "closed" as const, daysRemaining: null };
    if (!plan.maturityDate) return { status: "flexible" as const, daysRemaining: null };
    const daysRemaining = daysBetween(asOf, plan.maturityDate);
    const status: SavingsMaturity = daysRemaining < 0 ? "overdue" : daysRemaining === 0 ? "dueToday" : daysRemaining <= 7 ? "dueSoon" : "active";
    return { status, daysRemaining };
}

function interest(principal: number, bps: number, days: number): number {
    const denominator = 3650000n;
    const rounded = (BigInt(principal) * BigInt(bps) * BigInt(days) + denominator / 2n) / denominator;
    if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new DomainError("MONEY_OVERFLOW");
    return Number(rounded);
}

// Anchor monthly capitalization at the forecast start day, clamping to month end.
function monthBoundary(start: string, offset: number): string {
    const [y, m, d] = start.split("-").map(Number);
    const target = new Date(start + "T00:00:00.000Z");
    target.setUTCDate(1);
    target.setUTCMonth(m - 1 + offset);
    const end = new Date(target);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    target.setUTCDate(Math.min(d, end.getUTCDate()));
    return target.toISOString().slice(0, 10);
}

// Forward-only illustration from the actual book balance, not an accrual entry.
// No future cash flows assumed; fixed-term estimates stop at maturity.
export function forecastSavings(plan: SavingsPlan, movements: readonly SavingsMovement[], asOf: string, target: string) {
    if (!isISODate(asOf) || !isISODate(target) || target < asOf || asOf < plan.startDate)
        throw new DomainError("INVALID_DATE");
    summarizeSavings(plan, movements);
    const current = summarizeSavings(plan, movements.filter(m => m.date <= asOf));
    const end = plan.maturityDate && plan.maturityDate < target ? plan.maturityDate : target;
    const days = Math.max(0, daysBetween(asOf, end));
    let projectedBalanceMinor = current.balanceMinor;
    if (current.status === "active" && days > 0) {
        if (plan.interestMethod === "simple") {
            projectedBalanceMinor = safeAddMinor(current.balanceMinor, interest(current.balanceMinor, plan.annualRateBps, days));
        } else {
            if (days > 36525) throw new DomainError("INVALID_DATE", "Dự báo tối đa 100 năm.");
            let cursor = asOf;
            for (let i = 1; cursor < end; i++) {
                const boundary = monthBoundary(asOf, i);
                const stop = boundary < end ? boundary : end;
                projectedBalanceMinor = safeAddMinor(projectedBalanceMinor,
                    interest(projectedBalanceMinor, plan.annualRateBps, daysBetween(cursor, stop)));
                cursor = stop;
            }
        }
    }
    return { asOf, target, through: end < asOf ? asOf : end, days,
        balanceMinor: current.balanceMinor, recordedInterestMinor: current.totalInterestMinor,
        projectedInterestMinor: projectedBalanceMinor - current.balanceMinor, projectedBalanceMinor };
}
