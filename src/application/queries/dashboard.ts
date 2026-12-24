import type { FinanceSnapshot } from "./finance-snapshot";
import type { FinancialGoal } from "../../domain/finance/goal";
import type { RecurringRule } from "../../domain/finance/recurring";
import type { SupportedCurrencyCode } from "../../domain/finance/currency";
import type { FinanceOverview } from "../../domain/finance/finance-overview";
import { buildFinanceOverview } from "../../domain/finance/finance-overview.js";
import { createCategoryCatalog } from "../../domain/finance/category-catalog.js";
import { isValidCurrency } from "../../domain/finance/currency.js";
import { isISODate, isISOMonth } from "../../domain/finance/validation.js";
import { sumMinor, safeSubtractMinor } from "../../domain/finance/money.js";
import { summarizeBudget } from "../../domain/finance/budget.js";
import { goalProgress } from "../../domain/finance/goal.js";
import { nextOccurrence } from "../../domain/finance/recurring.js";
import { daysBetween } from "../../domain/finance/loan-interest.js";
import { DomainError } from "../../domain/finance/errors.js";

export interface DashboardSnapshot extends FinanceSnapshot {
    goals: readonly FinancialGoal[];
    recurringRules: readonly RecurringRule[];
}
export interface DashboardOptions {
    currency: SupportedCurrencyCode;
    asOf: string;
    month: string;
    trendMonths: 6 | 12;
    dueWithinDays?: number;
}
export interface DashboardDue {
    id: string;
    kind: "recurringIncome" | "recurringExpense" | "loanPayable" | "loanReceivable" | "savingsMaturity" | "goal";
    name: string;
    date: string;
    daysRemaining: number;
    amountMinor: number;
}
function monthOffset(month: string, offset: number): string {
    const d = new Date(month + "-01T00:00:00Z");
    d.setUTCMonth(d.getUTCMonth() + offset);
    const value = d.toISOString().slice(0, 7);
    if (!isISOMonth(value)) throw new DomainError("INVALID_DATE");
    return value;
}
function monthEnd(month: string): string {
    const d = new Date(month + "-01T00:00:00Z");
    d.setUTCMonth(d.getUTCMonth() + 1, 0);
    return d.toISOString().slice(0, 10);
}

// Historical views are reconstructed from currently retained effective-date
// records, not immutable historical statements or revision history.
export function overviewAt(snapshot: DashboardSnapshot, asOf: string): FinanceOverview {
    if (!isISODate(asOf)) throw new DomainError("INVALID_DATE");
    return buildFinanceOverview({
        accounts: snapshot.accounts.filter(a => a.openingBalanceDate <= asOf),
        categories: snapshot.categories,
        transactions: snapshot.transactions.filter(t => t.date <= asOf),
        transfers: snapshot.transfers.filter(t => t.date <= asOf),
        loans: snapshot.loans.filter(l => l.startDate <= asOf),
        loanPayments: snapshot.loanPayments.filter(p => p.date <= asOf),
        savingsPlans: snapshot.savingsPlans.filter(s => s.startDate <= asOf),
        savingsMovements: snapshot.savingsMovements.filter(m => m.date <= asOf),
    });
}

export function dashboardCurrencies(snapshot: DashboardSnapshot): SupportedCurrencyCode[] {
    return [...new Set([
        ...snapshot.accounts.map(a => a.currency),
        ...snapshot.budgets.map(b => b.currency),
        ...snapshot.goals.map(g => g.currency),
    ])].sort();
}

export function buildDashboard(snapshot: DashboardSnapshot, options: DashboardOptions) {
    const {currency, asOf, month, trendMonths} = options;
    const horizon = options.dueWithinDays ?? 30;
    if (!isValidCurrency(currency)) throw new DomainError("UNKNOWN_CURRENCY");
    if (!isISODate(asOf) || !isISOMonth(month) || month > asOf.slice(0,7) ||
        (trendMonths !== 6 && trendMonths !== 12) || !Number.isSafeInteger(horizon) || horizon < 0 || horizon > 366)
        throw new DomainError("INVALID_DATE");
    const current = overviewAt(snapshot, asOf);
    const total = current.currencyTotals.find(t=>t.currency===currency) ??
        {currency, assetsMinor:0, liabilitiesMinor:0, netWorthMinor:0};
    const positions = current.positions.filter(p=>p.currency===currency);
    const accountIds = new Set(snapshot.accounts.filter(a=>a.currency===currency).map(a=>a.id));
    const report = current.reportTransactions.filter(t=>accountIds.has(t.accountId));
    const catalog = createCategoryCatalog(snapshot.categories);
    const monthly = new Map<string, typeof report>();
    for (const t of report) {
        const key = t.date.slice(0,7);
        const rows = monthly.get(key) ?? [];
        rows.push(t);
        monthly.set(key,rows);
    }
    function totals(period:string) {
        const rows = monthly.get(period) ?? [];
        const incomeMinor = sumMinor(rows.filter(t=>t.kind==="income").map(t=>t.amountMinor));
        const expenseMinor = sumMinor(rows.filter(t=>t.kind==="expense").map(t=>t.amountMinor));
        return {incomeMinor, expenseMinor, netMinor:safeSubtractMinor(incomeMinor,expenseMinor)};
    }
    const period = totals(month);
    const categoryGroups = new Map<string | undefined, number[]>();
    for (const t of monthly.get(month) ?? []) {
        if(t.kind !== "expense") continue;
        const list = categoryGroups.get(t.categoryId) ?? [];
        list.push(t.amountMinor); categoryGroups.set(t.categoryId,list);
    }
    const categories = [...categoryGroups].map(([categoryId,values])=>({
        categoryId, label:categoryId===undefined?undefined:catalog.getLabel(categoryId), amountMinor:sumMinor(values),
    })).sort((a,b)=>b.amountMinor-a.amountMinor || (a.categoryId??"").localeCompare(b.categoryId??""));
    const trend = Array.from({length:trendMonths},(_,i)=>{
        const key = monthOffset(month,i-trendMonths+1);
        const end = monthEnd(key);
        const cutoff = end < asOf ? end : asOf;
        const value = cutoff===asOf?current:overviewAt(snapshot,cutoff);
        return {month:key,through:cutoff,...totals(key),netWorthMinor:value.currencyTotals.find(t=>t.currency===currency)?.netWorthMinor??0};
    });
    const budgets = snapshot.budgets.filter(b=>b.currency===currency&&b.month===month)
        .map(b=>({...summarizeBudget(b,snapshot.accounts,report,snapshot.categories),label:catalog.getLabel(b.categoryId)}))
        .sort((a,b)=>b.usagePercent-a.usagePercent || a.budget.id.localeCompare(b.budget.id));
    // Linked sources not yet opened as of today have no current position.
    const goals = snapshot.goals.filter(g=>g.currency===currency).map(goal=>{
        const sourceExists = goal.sourceKind==="manual" || current.positions.some(p=>p.kind===goal.sourceKind&&p.record.id===goal.sourceId);
        const progress = sourceExists ? goalProgress(goal,current,asOf) :
            {savedMinor:0,remainingMinor:goal.targetMinor,percent:0,status:goal.deadline&&asOf>goal.deadline?"overdue" as const:"active" as const};
        return {goal,...progress};
    });
    const due: DashboardDue[]=[];
    function addDue(id:string,kind:DashboardDue["kind"],name:string,date:string,amountMinor:number){
        const daysRemaining=daysBetween(asOf,date);
        if(daysRemaining<=horizon)due.push({id,kind,name,date,amountMinor,daysRemaining});
    }
    for(const rule of snapshot.recurringRules){
        if(rule.currency!==currency||rule.paused)continue;
        const date=nextOccurrence(rule);
        if(date)addDue(rule.id,rule.kind==="income"?"recurringIncome":"recurringExpense",rule.name,date,rule.amountMinor);
    }
    for(const p of positions){
        if(p.kind==="loan"&&p.balanceMinor>0&&p.record.dueDate)
            addDue(p.record.id,p.record.direction==="borrowed"?"loanPayable":"loanReceivable",p.record.counterparty,p.record.dueDate,p.balanceMinor);
        if(p.kind==="savings"&&p.balanceMinor>0&&p.record.maturityDate)
            addDue(p.record.id,"savingsMaturity",p.record.name,p.record.maturityDate,p.balanceMinor);
    }
    for(const g of goals)if(g.remainingMinor>0&&g.goal.deadline)
        addDue(g.goal.id,"goal",g.goal.name,g.goal.deadline,g.remainingMinor);
    due.sort((a,b)=>a.date.localeCompare(b.date)||a.kind.localeCompare(b.kind)||a.id.localeCompare(b.id));
    const liquidNetMinor=sumMinor(positions.filter(p=>p.kind==="account"&&p.record.kind!=="credit_card").map(p=>p.netMinor));
    const savingsMinor=sumMinor(positions.filter(p=>p.kind==="savings").map(p=>p.netMinor));
    return {currency,asOf,month,total,positions,period,categories,trend,budgets,goals,due,health:{
        liquidNetMinor,savingsMinor,
        liabilityAssetPercent:total.assetsMinor>0?total.liabilitiesMinor/total.assetsMinor*100:null,
        netIncomePercent:period.incomeMinor>0?period.netMinor/period.incomeMinor*100:null,
        budgetsExceeded:budgets.filter(b=>b.status==="exceeded").length,
        overdueItems:due.filter(d=>d.daysRemaining<0).length,
    }};
}
