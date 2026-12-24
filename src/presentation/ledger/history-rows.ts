import type { Account } from "../../domain/finance/account";
import type { CurrencyCode } from "../../domain/finance/currency";
import { loanCashMovement, paymentCashMovement } from "../../domain/finance/debt.js";
import type { Loan, LoanPayment } from "../../domain/finance/debt";
import { savingsCashMovement, savingsMovementCash } from "../../domain/finance/savings.js";
import type { SavingsMovement, SavingsPlan } from "../../domain/finance/savings";
import { safeAddMinor } from "../../domain/finance/money.js";
import type { Transaction } from "../../domain/finance/transaction";
import type { Transfer } from "../../domain/finance/transfer";

export type RowKind = "expense" | "income" | "refund" | "transfer" | "loan" | "savings";
export interface HistoryRow {
    id: string; kind: RowKind; date: string; createdAt: string; currency: CurrencyCode;
    /** Wallets this record touches; a transfer has two. */
    accountIds: string[];
    /** Cash effect on the wallet. A transfer has no sign until one wallet is chosen. */
    cashMinor: number; note: string; categoryIds: (string | undefined)[];
    entry?: Transaction; transfer?: Transfer; loan?: Loan; payment?: LoanPayment; plan?: SavingsPlan; movement?: SavingsMovement;
}
export interface HistorySource {
    accounts: readonly Account[]; transactions: readonly Transaction[]; transfers: readonly Transfer[]; loans: readonly Loan[];
    loanPayments: readonly LoanPayment[]; savingsPlans: readonly SavingsPlan[]; savingsMovements: readonly SavingsMovement[];
}
type Stamped = { createdAt?: string };

/** Every record that moved money, newest first. Same-day records keep the order they were entered in. */
export function historyRows(source: HistorySource): HistoryRow[] {
    const currency = new Map(source.accounts.map(account => [account.id, account.currency])), loans = new Map(source.loans.map(loan => [loan.id, loan])), plans = new Map(source.savingsPlans.map(plan => [plan.id, plan]));
    const stamp = (record: object) => (record as Stamped).createdAt ?? "", of = (id: string) => currency.get(id) ?? "VND";
    const rows: HistoryRow[] = [];
    for (const entry of source.transactions) {
        const refund = entry.refundOfId !== undefined, incoming = refund || entry.kind === "income";
        rows.push({ id: entry.id, kind: refund ? "refund" : entry.kind, date: entry.date, createdAt: stamp(entry), currency: of(entry.accountId), accountIds: [entry.accountId], cashMinor: incoming ? entry.amountMinor : -entry.amountMinor, note: entry.note, categoryIds: entry.allocations?.map(part => part.categoryId) ?? [entry.categoryId], entry });
    }
    for (const transfer of source.transfers) rows.push({ id: transfer.id, kind: "transfer", date: transfer.date, createdAt: stamp(transfer), currency: transfer.currency, accountIds: [transfer.fromAccountId, transfer.toAccountId], cashMinor: transfer.amountMinor, note: transfer.note, categoryIds: [], transfer });
    for (const loan of source.loans) rows.push({ id: loan.id, kind: "loan", date: loan.startDate, createdAt: stamp(loan), currency: loan.currency, accountIds: [loan.accountId], cashMinor: loanCashMovement(loan, loan.accountId), note: loan.counterparty, categoryIds: [], loan });
    for (const payment of source.loanPayments) {
        const loan = loans.get(payment.loanId); if (!loan) continue;
        rows.push({ id: payment.id, kind: "loan", date: payment.date, createdAt: stamp(payment), currency: loan.currency, accountIds: [payment.accountId], cashMinor: paymentCashMovement(loan, payment, payment.accountId), note: loan.counterparty, categoryIds: [], loan, payment });
    }
    for (const plan of source.savingsPlans) rows.push({ id: plan.id, kind: "savings", date: plan.startDate, createdAt: stamp(plan), currency: plan.currency, accountIds: [plan.accountId], cashMinor: savingsCashMovement(plan, plan.accountId), note: plan.name, categoryIds: [], plan });
    for (const movement of source.savingsMovements) {
        const plan = plans.get(movement.savingsId); if (!plan) continue;
        rows.push({ id: movement.id, kind: "savings", date: movement.date, createdAt: stamp(movement), currency: plan.currency, accountIds: [movement.accountId], cashMinor: savingsMovementCash(plan, movement, movement.accountId), note: plan.name, categoryIds: [], plan, movement });
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}
/** The effect on one wallet; undefined when no single wallet gives a transfer its direction. */
export function cashFor(row: HistoryRow, walletId: string): number | undefined {
    if (!row.transfer) return row.cashMinor;
    return walletId === row.transfer.fromAccountId ? -row.cashMinor : walletId === row.transfer.toAccountId ? row.cashMinor : undefined;
}

export interface HistoryFilter { wallet: string; type: "" | "expense" | "income" | "transfer" | "other"; month: string; query: string; /** Undefined means any category; the empty id means uncategorized. */ categories?: ReadonlySet<string> }
export const searchable = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
const groups: Record<RowKind, HistoryFilter["type"]> = { expense: "expense", refund: "expense", income: "income", transfer: "transfer", loan: "other", savings: "other" };

export function filterHistory(rows: readonly HistoryRow[], filter: HistoryFilter, textOf: (row: HistoryRow) => string): HistoryRow[] {
    const words = searchable(filter.query).split(/\s+/).filter(Boolean);
    return rows.filter(row => (!filter.wallet || row.accountIds.includes(filter.wallet))
        && (!filter.type || groups[row.kind] === filter.type)
        && (!filter.month || row.date.startsWith(filter.month))
        && (!filter.categories || row.categoryIds.some(id => filter.categories!.has(id ?? "")))
        && (words.length === 0 || (text => words.every(word => text.includes(word)))(searchable(textOf(row)))));
}
export interface CurrencyTotals { currency: CurrencyCode; incomeMinor: number; expenseMinor: number }
/** Income and net expense per currency. Transfers, loan principal and savings are neither. */
export function historyTotals(rows: readonly HistoryRow[], categories?: ReadonlySet<string>): CurrencyTotals[] {
    const totals = new Map<CurrencyCode, CurrencyTotals>();
    for (const row of rows) {
        const entry = row.entry; if (!entry) continue;
        // With a category filter, only the matching part of a split record counts.
        const amount = categories && entry.allocations ? entry.allocations.filter(part => categories.has(part.categoryId ?? "")).reduce((sum, part) => safeAddMinor(sum, part.amountMinor), 0) : entry.amountMinor;
        const total = totals.get(row.currency) ?? { currency: row.currency, incomeMinor: 0, expenseMinor: 0 };
        if (row.kind === "income") total.incomeMinor = safeAddMinor(total.incomeMinor, amount);
        else total.expenseMinor = safeAddMinor(total.expenseMinor, row.kind === "refund" ? -amount : amount);
        totals.set(row.currency, total);
    }
    return [...totals.values()];
}
/** Categories used most since a day, so the usual ones are one tap away. */
export function oftenUsed(transactions: readonly Transaction[], kind: "income" | "expense", since: string, limit = 5): string[] {
    const count = new Map<string, number>();
    for (const entry of transactions) if (entry.kind === kind && entry.refundOfId === undefined && entry.categoryId !== undefined && entry.date >= since) count.set(entry.categoryId, (count.get(entry.categoryId) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([id]) => id);
}
/** The notes used most recently, each with the category it was last given. */
export function recentNotes(transactions: readonly Transaction[], kind: "income" | "expense", limit = 40): { note: string; categoryId?: string }[] {
    const seen = new Map<string, { note: string; categoryId?: string }>();
    const sorted = transactions.filter(entry => entry.kind === kind && entry.refundOfId === undefined && entry.note.trim()).sort((a, b) => b.date.localeCompare(a.date) || ((b as Stamped).createdAt ?? "").localeCompare((a as Stamped).createdAt ?? ""));
    for (const entry of sorted) {
        const key = searchable(entry.note.trim()), known = seen.get(key);
        if (!known) { if (seen.size < limit) seen.set(key, { note: entry.note.trim(), ...(entry.categoryId === undefined ? {} : { categoryId: entry.categoryId }) }); }
        else if (known.categoryId === undefined && entry.categoryId !== undefined) known.categoryId = entry.categoryId;
    }
    return [...seen.values()];
}
