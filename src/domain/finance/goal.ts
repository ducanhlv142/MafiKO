import type { RecordMetadata } from "./record-metadata";
import { isValidRecordMetadata } from "./record-metadata.js";
import type { SupportedCurrencyCode } from "./currency";
import { isValidCurrency } from "./currency.js";
import { isISODate, isNonEmptyString, isNonNegativeMinor, isPositiveMinor } from "./validation.js";
import type { Account } from "./account";
import type { SavingsPlan } from "./savings";
import type { FinanceOverview } from "./finance-overview";
import { DomainError } from "./errors.js";

export interface FinancialGoal extends RecordMetadata {
    id: string;
    name: string;
    currency: SupportedCurrencyCode;
    targetMinor: number;
    sourceKind: "manual" | "account" | "savings";
    sourceId?: string;
    manualMinor: number;
    deadline?: string;
    note: string;
}

export function isValidFinancialGoal(value: unknown): value is FinancialGoal {
    if (!isValidRecordMetadata(value)) return false;
    const g = value as FinancialGoal;
    return isNonEmptyString(g.id) && isNonEmptyString(g.name) && g.name.length <= 100 &&
        isValidCurrency(g.currency) && isPositiveMinor(g.targetMinor) &&
        isNonNegativeMinor(g.manualMinor) && typeof g.note === "string" &&
        (g.deadline === undefined || isISODate(g.deadline)) &&
        (g.sourceKind === "manual" ? g.sourceId === undefined :
            (g.sourceKind === "account" || g.sourceKind === "savings") &&
            isNonEmptyString(g.sourceId) && g.manualMinor === 0);
}

export function assertGoals(goals: readonly unknown[], accounts: readonly Account[], savings: readonly SavingsPlan[]): asserts goals is FinancialGoal[] {
    const ids = new Set<string>(), linked = new Set<string>();
    for (const g of goals) {
        if (!isValidFinancialGoal(g) || ids.has(g.id)) throw new DomainError("INVALID_BACKUP", "Mục tiêu tài chính không hợp lệ hoặc trùng ID.");
        ids.add(g.id);
        if (g.sourceKind === "manual") continue;
        const source = g.sourceKind === "account" ? accounts.find(a => a.id === g.sourceId) : savings.find(s => s.id === g.sourceId);
        const key = JSON.stringify([g.sourceKind, g.sourceId]);
        if (!source || source.currency !== g.currency || ("kind" in source && source.kind === "credit_card") || linked.has(key))
            throw new DomainError("INVALID_ACCOUNT", "Nguồn mục tiêu không hợp lệ, khác tiền tệ hoặc đã được liên kết.");
        linked.add(key);
    }
}

export function goalProgress(goal: FinancialGoal, overview: FinanceOverview, asOf: string) {
    if (!isValidFinancialGoal(goal) || !isISODate(asOf)) throw new DomainError("INVALID_DATE");
    let savedMinor = goal.manualMinor;
    if (goal.sourceKind !== "manual") {
        const position = overview.positions.find(p => p.kind === goal.sourceKind && p.record.id === goal.sourceId);
        if (!position || position.currency !== goal.currency ||
            (position.kind === "account" && position.record.kind === "credit_card"))
            throw new DomainError("INVALID_ACCOUNT");
        savedMinor = Math.max(0, position.netMinor);
    }
    const remainingMinor = Math.max(0, goal.targetMinor - savedMinor);
    const status = remainingMinor === 0 ? "completed" : goal.deadline && asOf > goal.deadline ? "overdue" : "active";
    return { savedMinor, remainingMinor, percent: Math.min(100, savedMinor / goal.targetMinor * 100), status } as const;
}
