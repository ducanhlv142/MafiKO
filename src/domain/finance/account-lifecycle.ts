import type { FinanceSnapshot } from "../../application/queries/finance-snapshot";
import type { Account } from "./account";
import type { FinancialGoal } from "./goal";
import type { RecurringRule } from "./recurring";
import { safeSubtractMinor } from "./money.js";
import { createLedgerView } from "./ledger-view.js";

type Ledger = FinanceSnapshot & { recurringRules: readonly RecurringRule[]; goals: readonly FinancialGoal[] };
/** Frozen and closed wallets keep their history and balance but take no new records. */
export const isUsable = (account: Account): boolean => account.status === undefined;

/**
 * The record that brings a wallet to its real balance; undefined when it already matches.
 * For a credit card both numbers are debt, so owing more means more was spent.
 */
export function balanceCorrection(account: Account, recordedMinor: number, actualMinor: number): { kind: "income" | "expense"; amountMinor: number } | undefined {
    const difference = safeSubtractMinor(actualMinor, recordedMinor);
    if (difference === 0) return undefined;
    return { kind: (difference > 0) === (account.kind === "credit_card") ? "expense" : "income", amountMinor: Math.abs(difference) };
}

export interface WalletUse {
    balanceMinor: number;
    /** Records that need this wallet to exist. Zero means it was never used. */
    records: number;
    /** Schedules that would still post into it. */
    activeSchedules: number;
}
export function walletUse(ledger: Ledger, id: string): WalletUse {
    const uses = <T>(rows: readonly T[], test: (row: T) => boolean) => rows.filter(test).length;
    return {
        balanceMinor: createLedgerView(ledger).getAccountBalance(id),
        records: uses(ledger.transactions, row => row.accountId === id) + uses(ledger.transfers, row => row.fromAccountId === id || row.toAccountId === id)
            + uses(ledger.loans, row => row.accountId === id) + uses(ledger.loanPayments, row => row.accountId === id)
            + uses(ledger.savingsPlans, row => row.accountId === id) + uses(ledger.savingsMovements, row => row.accountId === id)
            + uses(ledger.recurringRules, row => row.accountId === id) + uses(ledger.goals, row => row.sourceKind === "account" && row.sourceId === id),
        activeSchedules: uses(ledger.recurringRules, row => row.accountId === id && !row.paused),
    };
}
