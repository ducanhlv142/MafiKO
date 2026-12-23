import type { Transaction } from "../finance/transaction";
import type { Account } from "../finance/account";
import type { CurrencyCode } from "../finance/currency";
import { sumMinor } from "../finance/money.js";
import { emotions } from "./journal.js";
import type { Decision, Emotion, LifeValue, MindJournal } from "./journal";

/**
 * Counts and sums of what the person recorded. No causes, scores or labels.
 * A pattern needs at least this many entries before it is shown, so one bad
 * day is never presented as a tendency.
 */
export const MIN_CHECKINS = 5;
export interface EmotionSummary {
    emotion: Emotion;
    count: number;
    /** Expenses of linked transactions by currency, before any later refund. */
    spending: { currency: CurrencyCode; amountMinor: number; transactions: number }[];
}
const localMonth = (instant: string) => {
    const date = new Date(instant);
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
};

export function summarizeEmotions(journal: MindJournal, transactions: readonly Transaction[], accounts: readonly Account[], month?: string): EmotionSummary[] {
    const byId = new Map(transactions.map(entry => [entry.id, entry])), currency = new Map(accounts.map(account => [account.id, account.currency]));
    // A transaction linked by several check-ins is counted once, with the latest feeling.
    const latest = new Map<string, Emotion>();
    const chosen = journal.checkIns.filter(entry => !month || localMonth(entry.at) === month).sort((a, b) => a.at.localeCompare(b.at));
    for (const entry of chosen) if (entry.transactionId) latest.set(entry.transactionId, entry.emotion);
    return emotions.map(emotion => {
        const amounts = new Map<CurrencyCode, number[]>();
        for (const [id, felt] of latest) {
            const transaction = byId.get(id), code = transaction && currency.get(transaction.accountId);
            if (felt !== emotion || !transaction || !code || transaction.kind !== "expense" || transaction.refundOfId) continue;
            const list = amounts.get(code) ?? [];
            list.push(transaction.amountMinor);
            amounts.set(code, list);
        }
        return {
            emotion, count: chosen.filter(entry => entry.emotion === emotion).length,
            spending: [...amounts].map(([code, values]) => ({ currency: code, amountMinor: sumMinor(values), transactions: values.length })).sort((a, b) => a.currency.localeCompare(b.currency)),
        };
    }).filter(summary => summary.count > 0).sort((a, b) => b.count - a.count || emotions.indexOf(a.emotion) - emotions.indexOf(b.emotion));
}

export interface ValueShare { value: LifeValue; amountMinor: number; percent: number }
export interface ValueAllocation { shares: ValueShare[]; unassignedMinor: number; totalMinor: number }
/** How one month's net expenses, already grouped by category, fall across chosen values. */
export function allocateToValues(journal: MindJournal, categories: readonly { categoryId?: string; amountMinor: number }[]): ValueAllocation {
    // Refund-only categories are negative and have no meaningful share.
    const spent = categories.filter(category => category.amountMinor > 0);
    const totalMinor = sumMinor(spent.map(category => category.amountMinor));
    const shares = journal.values.map(({ value, categoryIds }) => {
        const amountMinor = sumMinor(spent.filter(category => category.categoryId !== undefined && categoryIds.includes(category.categoryId)).map(category => category.amountMinor));
        return { value, amountMinor, percent: totalMinor > 0 ? amountMinor / totalMinor * 100 : 0 };
    });
    return { shares, totalMinor, unassignedMinor: totalMinor - sumMinor(shares.map(share => share.amountMinor)) };
}

export type PauseState = "none" | "waiting" | "elapsed";
export function pauseState(decision: Decision, now: Date): PauseState {
    if (decision.status !== "considering" || !decision.pauseUntil) return "none";
    return Date.parse(decision.pauseUntil) > now.getTime() ? "waiting" : "elapsed";
}
export function needsReview(decision: Decision, today: string): boolean {
    return decision.status !== "considering" && !decision.reviewedAt && decision.reviewOn !== undefined && decision.reviewOn <= today;
}

export interface MonthReview {
    month: string;
    checkIns: number;
    reflections: number;
    decisions: { opened: number; done: number; declined: number; paused: number; reviewed: number };
    lessons: { title: string; lesson: string }[];
}
export function reviewMonth(journal: MindJournal, month: string): MonthReview {
    const within = (instant?: string) => instant !== undefined && localMonth(instant) === month;
    const settled = journal.decisions.filter(decision => within(decision.decidedAt));
    const reviewed = journal.decisions.filter(decision => within(decision.reviewedAt));
    return {
        month, checkIns: journal.checkIns.filter(entry => within(entry.at)).length, reflections: journal.reflections.filter(entry => within(entry.at)).length,
        decisions: {
            opened: journal.decisions.filter(decision => within(decision.at)).length,
            done: settled.filter(decision => decision.status === "done").length, declined: settled.filter(decision => decision.status === "declined").length,
            paused: journal.decisions.filter(decision => within(decision.at) && decision.pauseUntil !== undefined).length, reviewed: reviewed.length,
        },
        lessons: reviewed.filter(decision => decision.lesson).map(decision => ({ title: decision.title, lesson: decision.lesson })),
    };
}
