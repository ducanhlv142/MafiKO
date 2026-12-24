import type {FinanceBackup} from "../../storage/backup";
import type {SupportedCurrencyCode} from "../../domain/finance/currency";
import {isISODate} from "../../domain/finance/validation.js";
import {inspectFinanceIntegrity} from "../../storage/integrity.js";
import {buildFinanceOverview} from "../../domain/finance/finance-overview.js";
import {summarizeBudget} from "../../domain/finance/budget.js";
import {summarizeLoan} from "../../domain/finance/debt.js";
import {summarizeSavings} from "../../domain/finance/savings.js";
import {goalProgress} from "../../domain/finance/goal.js";
import {dueRules} from "../../domain/finance/recurring.js";
export type AlertKind="integrity"|"budget"|"loan-pay"|"loan-collect"|"savings"|"goal"|"recurring"|"duplicate";
export type AlertLevel="critical"|"warning"|"info";
export interface FinanceAlert {
    key:string;kind:AlertKind;level:AlertLevel;name:string;page:string;
    currency?:SupportedCurrencyCode;amountMinor?:number;targetMinor?:number;date?:string;percent?:number;count?:number;
}
export interface AlertReport {asOf:string;alerts:FinanceAlert[];total:number}
const days=(from:string,to:string)=>(Date.parse(to+"T00:00:00Z")-Date.parse(from+"T00:00:00Z"))/86400000;
const rank:Record<AlertLevel,number>={critical:0,warning:1,info:2};
const key=(...parts:(string|number)[])=>JSON.stringify(parts);
export function deriveFinancialAlerts(b:FinanceBackup,asOf:string):AlertReport{
    if(!isISODate(asOf))throw Error("INVALID_DATE");
    if(!inspectFinanceIntegrity(b).ok)return {asOf,total:1,alerts:[{key:"integrity",kind:"integrity",level:"critical",name:"",page:"integrity.html"}]};
    const overview=buildFinanceOverview(b),alerts:FinanceAlert[]=[];
    const month=asOf.slice(0,7),reported=overview.reportTransactions.filter(t=>t.date<=asOf);
    for(const budget of b.budgets){
        if(budget.month!==month)continue;
        const s=summarizeBudget(budget,b.accounts,reported,b.categories);
        if(s.status==="normal")continue;
        alerts.push({key:key("budget",budget.id,s.status,s.spentMinor,budget.limitMinor),kind:"budget",level:s.status==="exceeded"?"critical":"warning",name:b.categories.find(c=>c.id===budget.categoryId)?.name??"",page:"budgets.html",currency:budget.currency,amountMinor:s.spentMinor,targetMinor:budget.limitMinor,percent:s.usagePercent});
    }
    for(const loan of b.loans){
        if(!loan.dueDate||loan.startDate>asOf||days(asOf,loan.dueDate)>7)continue;
        const s=summarizeLoan(loan,b.loanPayments.filter(p=>p.date<=asOf));
        if(s.status==="settled")continue;
        const kind=loan.direction==="borrowed"?"loan-pay":"loan-collect";
        alerts.push({key:key(kind,loan.id,loan.dueDate,s.remainingPrincipalMinor,loan.dueDate<=asOf?"due":"soon"),kind,level:loan.dueDate<=asOf?"critical":"warning",name:loan.counterparty,page:"loans.html",currency:loan.currency,amountMinor:s.remainingPrincipalMinor,date:loan.dueDate});
    }
    for(const plan of b.savingsPlans){
        if(!plan.maturityDate||plan.startDate>asOf||days(asOf,plan.maturityDate)>7)continue;
        const s=summarizeSavings(plan,b.savingsMovements.filter(m=>m.date<=asOf));
        if(s.status==="closed")continue;
        alerts.push({key:key("savings",plan.id,plan.maturityDate,s.balanceMinor,plan.maturityDate<=asOf?"due":"soon"),kind:"savings",level:plan.maturityDate<=asOf?"warning":"info",name:plan.name,page:"savings.html",currency:plan.currency,amountMinor:s.balanceMinor,date:plan.maturityDate});
    }
    for(const goal of b.goals){
        // Linked balances follow the current recorded ledger, not a historical projection.
        const s=goalProgress(goal,overview,asOf);
        if(s.status==="active"&&(!goal.deadline||days(asOf,goal.deadline)>7))continue;
        alerts.push({key:key("goal",goal.id,s.status,goal.deadline??"",s.savedMinor,goal.targetMinor),kind:"goal",level:s.status==="completed"?"info":s.status==="overdue"?"critical":"warning",name:goal.name,page:"goals.html",currency:goal.currency,amountMinor:s.savedMinor,targetMinor:goal.targetMinor,percent:s.percent,date:goal.deadline});
    }
    for(const {rule,date} of dueRules(b.recurringRules,asOf)){
        alerts.push({key:key("recurring",rule.id,date,rule.amountMinor),kind:"recurring",level:"warning",name:rule.name,page:"recurring.html",currency:rule.currency,amountMinor:rule.amountMinor,date});
    }
    // A heuristic, never a fraud verdict or automatic deletion.
    // One group per identical account, kind, date and stored amount in last 30 days.
    const accounts=new Map(b.accounts.map(a=>[a.id,a])),groups=new Map<string,{id:string;count:number;date:string;amount:number;accountId:string}>();
    for(const t of b.transactions){
        if(t.refundOfId||t.date>asOf||days(t.date,asOf)>=30)continue;
        const k=key(t.accountId,t.kind,t.date,t.amountMinor),g=groups.get(k);
        if(g){g.count++;if(t.id<g.id)g.id=t.id;}
        else groups.set(k,{id:t.id,count:1,date:t.date,amount:t.amountMinor,accountId:t.accountId});
    }
    for(const [k,g] of groups){
        const a=accounts.get(g.accountId);if(g.count<2||!a)continue;
        alerts.push({key:key("duplicate",k,g.id,g.count),kind:"duplicate",level:"warning",name:a.name,page:"transactions.html",currency:a.currency,amountMinor:g.amount,date:g.date,count:g.count});
    }
    alerts.sort((a,b)=>rank[a.level]-rank[b.level]||(a.date??"9999-12-31").localeCompare(b.date??"9999-12-31")||a.key.localeCompare(b.key));
    return {asOf,total:alerts.length,alerts:alerts.slice(0,200)};
}
