import {summarizeBudget} from "../../domain/finance/budget.js";
import {summarizeMonth} from "../../domain/finance/monthly-summary.js";
import {sumMinor} from "../../domain/finance/money.js";
import {isISOMonth} from "../../domain/finance/validation.js";
import type {FinanceBackup} from "../../storage/backup";
import {inspectFinanceIntegrity} from "../../storage/integrity.js";
import {buildFinanceOverview} from "../../domain/finance/finance-overview.js";
import {minorToDecimalString} from "../../domain/finance/money.js";
export type AssistantTopic="overview"|"spending"|"planning";
export function createAssistantPrompt(snapshot:FinanceBackup,topic:AssistantTopic,language:"vi"|"en",month?:string):string{
    if(!["vi","en"].includes(language)||month!==undefined&&!isISOMonth(month))throw Error("Invalid analysis scope");
    if(!["overview","spending","planning"].includes(topic))throw Error("Invalid topic");
    if(!inspectFinanceIntegrity(snapshot).ok)throw Error("Ledger integrity check failed");
    const overview=buildFinanceOverview(snapshot);
    const context={currencyTotals:overview.currencyTotals.map(t=>({currency:t.currency,assets:minorToDecimalString(t.assetsMinor,t.currency),liabilities:minorToDecimalString(t.liabilitiesMinor,t.currency),netWorth:minorToDecimalString(t.netWorthMinor,t.currency)})),counts:{accounts:snapshot.accounts.length,transactions:snapshot.transactions.length,budgets:snapshot.budgets.length,loans:snapshot.loans.length,savingsPlans:snapshot.savingsPlans.length,goals:snapshot.goals.length}};
    const period=month??snapshot.exportedAt.slice(0,7);
    if(!isISOMonth(period))throw Error("Invalid analysis period");
    const monthly=topic==="overview"?[]:overview.currencyTotals.map(t=>{
        const summaries=snapshot.accounts.filter(a=>a.currency===t.currency).map(a=>summarizeMonth(overview.reportTransactions,a.id,period));
        const budgets=snapshot.budgets.filter(b=>b.currency===t.currency&&b.month===period).map(b=>summarizeBudget(b,snapshot.accounts,overview.reportTransactions,snapshot.categories));
        const money=(n:number)=>minorToDecimalString(n,t.currency);
        return {currency:t.currency,income:money(sumMinor(summaries.map(s=>s.income))),expense:money(sumMinor(summaries.map(s=>s.expense))),net:money(sumMinor(summaries.map(s=>s.net))),budgetCount:budgets.length,budgetsAtOrAboveLimit:budgets.filter(b=>b.status==="reached"||b.status==="exceeded").length,budgetsWarning:budgets.filter(b=>b.status==="warning").length};
    });
    const scoped={...context,...(topic==="overview"?{}:{period,monthly})};
    const tasks={overview:"Explain the overall financial position.",spending:"Explain income, net reported expenses and budget status for the selected calendar month. Do not infer spending categories or trends from transaction counts.",planning:"Suggest general budgeting and emergency reserve planning questions."};
    return ["MafiKO — user-selected read-only finance context.", "Respond in "+(language==="en"?"English":"Vietnamese")+". "+tasks[topic],"Current positions are snapshot totals, not historical month-end balances. Monthly income and expense use the normalized reporting ledger, not all account movements. Transfers and principal movements are not ordinary income/expense. Amounts are major currency units, never combine currencies without exchange rates. Use only supplied aggregates, distinguish missing information, do not invent individual transactions. Provide suggestions only; do not claim to modify the ledger. Avoid requesting identifiers or raw backups.",JSON.stringify(scoped,null,2)].join("\n\n");
}
