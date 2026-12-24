import { latestHistory } from "./record-history.js";
import { sameRecordState } from "../domain/finance/record-metadata.js";
import type { FinanceBackup } from "./backup";
import { FINANCE_STORES } from "./backup.js";
import { parseBackup } from "./restore.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { summarizeBudget } from "../domain/finance/budget.js";
import { summarizeMonth } from "../domain/finance/monthly-summary.js";
import { DomainError } from "../domain/finance/errors.js";

export interface IntegrityIssue {
    stage: "records" | "ledger" | "reports";
    code: string;
    message: string;
}
export interface IntegrityReport {
    ok: boolean;
    counts: { store: typeof FINANCE_STORES[number] | "goals" | "recurringRules"; count: number }[];
    missingMetadata: number;
    issues: IntegrityIssue[];
}

// A read-only diagnostic. Never repairs, mutates or clears a store.
export function inspectFinanceIntegrity(backup: FinanceBackup): IntegrityReport {
    const report: IntegrityReport = { ok: true, counts: [], missingMetadata: 0, issues: [] };
    function fail(stage: IntegrityIssue["stage"], error: unknown) {
        report.ok = false;
        report.issues.push({
            stage, code: error instanceof DomainError ? error.code : "INTEGRITY_CHECK_FAILED",
            message: error instanceof Error ? error.message : String(error),
        });
    }
    let validated: FinanceBackup;
    try {
        validated = parseBackup(JSON.stringify(backup));
        for (const store of [...FINANCE_STORES, "goals", "recurringRules"] as const) {
            report.counts.push({ store, count: validated[store].length });
            report.missingMetadata += validated[store].filter(record =>
                record.createdAt === undefined || record.updatedAt === undefined || record.revision === undefined
            ).length;
        }
    } catch (error) { fail("records", error); return report; }

    // History is a sidecar: latest recorded states must agree with active records.
    for (const event of latestHistory(validated.recordHistory).values()) {
        const active = validated[event.store].find(record => record.id === event.recordId);
        if (event.operation === "delete" ? active !== undefined : !sameRecordState(active, event.after)) {
            fail("records", new Error("History state mismatch: " + event.store + "/" + event.recordId));
        }
    }

    let overview;
    try {
        overview = buildFinanceOverview(validated);
    } catch (error) { fail("ledger", error); return report; }
    try {
        for (const budget of validated.budgets) summarizeBudget(budget, validated.accounts, overview.reportTransactions, validated.categories);
        const periods = new Set(overview.reportTransactions.map(t => JSON.stringify([t.accountId, t.date.slice(0, 7)])));
        for (const period of periods) {
            const [accountId, month] = JSON.parse(period) as [string, string];
            summarizeMonth(overview.reportTransactions, accountId, month);
        }
    } catch (error) { fail("reports", error); }
    return report;
}
