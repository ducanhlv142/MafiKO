import {summarizeSavings} from "../../domain/finance/savings.js";
import {transactionAllocations,assertTransactionCategories} from "../../domain/finance/transaction-adjustments.js";
import type {Transaction} from "../../domain/finance/transaction";
import type {FinanceBackup} from "../../storage/backup";
import type {FinanceStore,HistoricalRecord} from "../../storage/record-history";
import type {Loan,LoanPayment} from "../../domain/finance/debt";
import type {SavingsPlan,SavingsMovement} from "../../domain/finance/savings";
import type {FinancialGoal} from "../../domain/finance/goal";
import type {RecurringRule} from "../../domain/finance/recurring";
import type {CategoryRecord} from "../../domain/finance/category-catalog";
import {stampCreatedRecord,stampUpdatedRecord} from "../../domain/finance/record-metadata.js";
import {budgetId,createBudget} from "../../domain/finance/budget.js";
import {isValidCurrency} from "../../domain/finance/currency.js";
import {isISODate} from "../../domain/finance/validation.js";
import {createCategoryCatalog,assertCategoryReference,assertValidCategoryCatalog,isProtectedCategory} from "../../domain/finance/category-catalog.js";
import {nextOccurrence,occurrenceId} from "../../domain/finance/recurring.js";
import {validateFinanceCommand} from "./finance-command.js";
import {DomainError} from "../../domain/finance/errors.js";

export const advancedFields={
    "transfer.create":["fromAccountId","toAccountId","amountMinor","date","note"],
    "transfer.update":["id","fromAccountId","toAccountId","amountMinor","date","note"],
    "transfer.delete":["id"],
    "budget.save":["month","currency","categoryId","limitMinor"],
    "budget.delete":["id"],
    "loan.create":["accountId","direction","counterparty","principalMinor","startDate","dueDate","annualRateBps","note"],
    "loan.payment":["loanId","accountId","principalMinor","interestMinor","feeMinor","date","note"],
    "loan.payment.delete":["id"],
    "loan.delete":["id"],
    "savings.create":["accountId","name","kind","initialMinor","startDate","maturityDate","annualRateBps","interestMethod","note"],
    "savings.movement":["savingsId","accountId","kind","amountMinor","date","note"],
    "savings.movement.delete":["id"],
    "savings.delete":["id"],
    "goal.save":["id","name","currency","targetMinor","manualMinor","deadline","note"],
    "goal.delete":["id"],
    "recurring.create":["name","accountId","kind","amountMinor","categoryId","frequency","startDate","endDate","note"],
    "recurring.pause":["id","paused"],
    "recurring.advance":["id","date","action"],
    "recurring.delete":["id"],
    "category.create":["name","kind","parentId"],
    "category.update":["id","name","parentId","archived"],
    "loan.update":["id","counterparty","dueDate","annualRateBps","note"],
    "loan.payment.update":["id","principalMinor","interestMinor","feeMinor","date","note"],
    "savings.update":["id","name","initialMinor","maturityDate","annualRateBps","interestMethod","note"],
    "savings.movement.update":["id","kind","amountMinor","date","note"],
    "savings.renew":["savingsId","name","date","maturityDate","annualRateBps","interestMethod","note"],
    "goal.link":["id","name","sourceKind","sourceId","targetMinor","deadline","note"],
    "recurring.update":["id","name","amountMinor","endDate","note"],
    "adjustment.refund":["id","categoryId","amountMinor","date","note"],
    "adjustment.refund.delete":["id"],
    "adjustment.split":["id","categoryId","amountMinor","secondCategoryId"]
} as const;
export type AdvancedType=keyof typeof advancedFields;
export type AdvancedCommand={type:AdvancedType}&Record<string,string|number|boolean>;
type Clock={at:string;maxDate:string;id:()=>string};
type Audit=(store:FinanceStore,before:HistoricalRecord|null,after:HistoricalRecord|null)=>void;
export function isAdvancedCommand(input:unknown):boolean{
    return !!input&&typeof input==="object"&&!Array.isArray(input)&&"type" in input&&typeof input.type==="string"&&Object.hasOwn(advancedFields,input.type);
}
export function parseAdvancedCommand(input:unknown):AdvancedCommand{
    if(!isAdvancedCommand(input))throw new DomainError("INVALID_TRANSACTION");
    const c=input as AdvancedCommand,keys=advancedFields[c.type];
    if(Object.keys(c).length!==keys.length+1||keys.some(k=>!Object.hasOwn(c,k)))throw new DomainError("INVALID_TRANSACTION");
    for(const k of keys){
        const v=c[k];
        if(k.endsWith("Minor")||k==="annualRateBps"){
            if(typeof v!=="number"||!Number.isSafeInteger(v)||v<0)throw new DomainError("INVALID_AMOUNT");
        }else if(k==="paused"||k==="archived"){
            if(typeof v!=="boolean")throw new DomainError("INVALID_TRANSACTION");
        }else if(typeof v!=="string"||v.length>(k==="note"?1000:256))throw new DomainError("INVALID_TRANSACTION");
    }
    return c;
}
// Mutates only the private cloned candidate. The caller validates and commits the
// complete snapshot, including all audit events, in one revision-guarded transaction.
export function applyAdvancedCommand(next:FinanceBackup,input:unknown,clock:Clock,audit:Audit):void{
    const c=parseAdvancedCommand(input);
    const str=(k:string)=>c[k] as string,num=(k:string)=>c[k] as number,flag=(k:string)=>c[k] as boolean;
    const optional=(k:string)=>str(k)||undefined;
    function find<T extends HistoricalRecord>(rows:T[],id:string):T{const row=rows.find(r=>r.id===id);if(!row)throw new DomainError("RECORD_NOT_FOUND");return row;}
    const account=(key:string)=>find(next.accounts,str(key));
    function date(key:string){const value=str(key);if(!isISODate(value)||value>clock.maxDate)throw new DomainError("INVALID_DATE");return value;}
    function currency(){const value=str("currency");if(!isValidCurrency(value))throw new DomainError("UNKNOWN_CURRENCY");return value;}
    function save<T extends HistoricalRecord>(store:FinanceStore,rows:T[],record:T,before?:T){
        if(before){const stamped=stampUpdatedRecord(before,record,clock.at) as T;rows[rows.indexOf(before)]=stamped;audit(store,before,stamped);}
        else{
            if(rows.some(r=>r.id===record.id))throw new DomainError("RECORD_CONFLICT");
            const stamped=stampCreatedRecord(record,clock.at) as T;rows.push(stamped);audit(store,null,stamped);
        }
    }
    function remove<T extends HistoricalRecord>(store:FinanceStore,rows:T[],id:string){const before=find(rows,id);rows.splice(rows.indexOf(before),1);audit(store,before,null);}
    const id=()=>clock.id();
    const catalog=()=>createCategoryCatalog(next.categories);
    switch(c.type){
        case "loan.update":{
            const before=find(next.loans,str("id"));
            save("loans",next.loans,{...before,counterparty:str("counterparty").trim(),dueDate:optional("dueDate"),annualRateBps:num("annualRateBps"),note:str("note")},before);break;
        }
        case "loan.payment.update":{
            const before=find(next.loanPayments,str("id"));
            save("loanPayments",next.loanPayments,{...before,principalMinor:num("principalMinor"),interestMinor:num("interestMinor"),feeMinor:num("feeMinor"),date:date("date"),note:str("note")},before);break;
        }
        case "savings.update":{
            const before=find(next.savingsPlans,str("id"));
            const record:SavingsPlan={...before,name:str("name").trim(),initialMinor:num("initialMinor"),maturityDate:optional("maturityDate"),annualRateBps:num("annualRateBps"),interestMethod:str("interestMethod") as SavingsPlan["interestMethod"],note:str("note")};
            if((before.renewedFromId||next.savingsPlans.some(p=>p.renewedFromId===before.id)||next.savingsMovements.some(m=>m.savingsId===before.id))&&(record.initialMinor!==before.initialMinor||record.maturityDate!==before.maturityDate||record.annualRateBps!==before.annualRateBps||record.interestMethod!==before.interestMethod))throw new DomainError("INVALID_SAVINGS");
            save("savingsPlans",next.savingsPlans,record,before);break;
        }
        case "savings.movement.update":{
            const before=find(next.savingsMovements,str("id"));
            if(next.savingsPlans.some(p=>p.renewedFromId===before.savingsId))throw new DomainError("INVALID_SAVINGS_MOVEMENT");
            save("savingsMovements",next.savingsMovements,{...before,kind:str("kind") as SavingsMovement["kind"],amountMinor:num("amountMinor"),date:date("date"),note:str("note")},before);break;
        }
        case "savings.renew":{
            const plan=find(next.savingsPlans,str("savingsId")),day=date("date"),movements=next.savingsMovements.filter(m=>m.savingsId===plan.id),summary=summarizeSavings(plan,movements);
            if(plan.kind!=="fixed"||!plan.maturityDate||day<plan.maturityDate||summary.status!=="active"||summary.balanceMinor<=0||movements.some(m=>m.date>day)||next.savingsPlans.some(p=>p.renewedFromId===plan.id))throw new DomainError("INVALID_SAVINGS");
            save("savingsMovements",next.savingsMovements,{id:id(),savingsId:plan.id,accountId:plan.accountId,kind:"withdrawal",amountMinor:summary.balanceMinor,date:day,note:str("note")});
            const record:SavingsPlan={id:id(),accountId:plan.accountId,currency:plan.currency,name:str("name").trim(),kind:"fixed",initialMinor:summary.balanceMinor,startDate:day,maturityDate:str("maturityDate"),renewedFromId:plan.id,annualRateBps:num("annualRateBps"),interestMethod:str("interestMethod") as SavingsPlan["interestMethod"],note:str("note")};
            save("savingsPlans",next.savingsPlans,record);break;
        }
        case "goal.link":{
            const before=str("id")?find(next.goals,str("id")):undefined,sourceKind=str("sourceKind");
            if(sourceKind!=="account"&&sourceKind!=="savings")throw new DomainError("INVALID_ACCOUNT");
            const source=sourceKind==="account"?find(next.accounts,str("sourceId")):find(next.savingsPlans,str("sourceId"));
            const record:FinancialGoal={id:before?.id??id(),name:str("name").trim(),currency:source.currency,targetMinor:num("targetMinor"),manualMinor:0,sourceKind,sourceId:source.id,deadline:optional("deadline"),note:str("note")};
            save("goals",next.goals,record,before);break;
        }
        case "recurring.update":{
            const before=find(next.recurringRules,str("id"));
            save("recurringRules",next.recurringRules,{...before,name:str("name").trim(),amountMinor:num("amountMinor"),endDate:optional("endDate"),note:str("note")},before);break;
        }
        case "adjustment.refund":{
            const original=find(next.transactions,str("id"));
            if(original.kind!=="expense"||original.refundOfId!==undefined)throw new DomainError("INVALID_TRANSACTION");
            const categoryId=optional("categoryId");
            if(!transactionAllocations(original).some(p=>p.categoryId===categoryId))throw new DomainError("INVALID_CATEGORY");
            const record:Transaction={id:id(),accountId:original.accountId,kind:"expense",refundOfId:original.id,categoryId,amountMinor:num("amountMinor"),date:date("date"),note:str("note")};
            assertTransactionCategories(record,catalog(),true);save("transactions",next.transactions,record);break;
        }
        case "adjustment.refund.delete":{
            const before=find(next.transactions,str("id"));if(!before.refundOfId)throw new DomainError("INVALID_TRANSACTION");
            remove("transactions",next.transactions,before.id);break;
        }
        case "adjustment.split":{
            const before=find(next.transactions,str("id")),first=num("amountMinor"),second=before.amountMinor-first;
            if(before.refundOfId||before.id.startsWith("recurring:")||next.transactions.some(t=>t.refundOfId===before.id)||first<=0||second<=0)throw new DomainError("INVALID_TRANSACTION");
            const record:Transaction={...before,categoryId:undefined,allocations:[{categoryId:optional("categoryId"),amountMinor:first},{categoryId:optional("secondCategoryId"),amountMinor:second}]};
            assertTransactionCategories(record,catalog(),false);save("transactions",next.transactions,record,before);break;
        }
        case "transfer.create":case "transfer.update":{
            const from=account("fromAccountId"),to=account("toAccountId");
            const before=c.type==="transfer.update"?find(next.transfers,str("id")):undefined;
            const record={id:before?.id??id(),fromAccountId:from.id,toAccountId:to.id,currency:from.currency,amountMinor:num("amountMinor"),date:date("date"),note:str("note")};
            validateFinanceCommand({type:"transfer.create",transfer:record,maxDate:clock.maxDate},next.accounts,next.categories);
            save("transfers",next.transfers,record,before);break;
        }
        case "transfer.delete":remove("transfers",next.transfers,str("id"));break;
        case "budget.save":{
            const record=createBudget(str("month"),currency(),str("categoryId"),num("limitMinor"),next.budgets.some(b=>b.id===budgetId(str("month"),currency(),str("categoryId"))&&b.includeChildren));
            const before=next.budgets.find(b=>b.id===record.id);
            assertCategoryReference(catalog(),record.categoryId,"expense",!!before);
            save("budgets",next.budgets,record,before);break;
        }
        case "budget.delete":remove("budgets",next.budgets,str("id"));break;
        case "loan.create":{
            const a=account("accountId");
            const record:Loan={id:id(),accountId:a.id,currency:a.currency,direction:str("direction") as Loan["direction"],counterparty:str("counterparty").trim(),principalMinor:num("principalMinor"),startDate:date("startDate"),dueDate:optional("dueDate"),annualRateBps:num("annualRateBps"),note:str("note")};
            save("loans",next.loans,record);break;
        }
        case "loan.payment":{
            const a=account("accountId"),loan=find(next.loans,str("loanId"));
            const record:LoanPayment={id:id(),loanId:loan.id,accountId:a.id,principalMinor:num("principalMinor"),interestMinor:num("interestMinor"),feeMinor:num("feeMinor"),date:date("date"),note:str("note")};
            save("loanPayments",next.loanPayments,record);break;
        }
        case "loan.payment.delete":remove("loanPayments",next.loanPayments,str("id"));break;
        case "loan.delete":
            if(next.loanPayments.some(p=>p.loanId===str("id")))throw new DomainError("INVALID_LOAN");
            remove("loans",next.loans,str("id"));break;
        case "savings.create":{
            const a=account("accountId");
            const record:SavingsPlan={id:id(),accountId:a.id,currency:a.currency,name:str("name").trim(),kind:str("kind") as SavingsPlan["kind"],initialMinor:num("initialMinor"),startDate:date("startDate"),maturityDate:optional("maturityDate"),annualRateBps:num("annualRateBps"),interestMethod:str("interestMethod") as SavingsPlan["interestMethod"],note:str("note")};
            save("savingsPlans",next.savingsPlans,record);break;
        }
        case "savings.movement":{
            const a=account("accountId"),plan=find(next.savingsPlans,str("savingsId"));
            if(next.savingsPlans.some(p=>p.renewedFromId===plan.id))throw new DomainError("INVALID_SAVINGS_MOVEMENT");
            const record:SavingsMovement={id:id(),savingsId:plan.id,accountId:a.id,kind:str("kind") as SavingsMovement["kind"],amountMinor:num("amountMinor"),date:date("date"),note:str("note")};
            save("savingsMovements",next.savingsMovements,record);break;
        }
        case "savings.movement.delete":{
            const m=find(next.savingsMovements,str("id"));
            if(next.savingsPlans.some(p=>p.renewedFromId===m.savingsId))throw new DomainError("INVALID_SAVINGS_MOVEMENT");
            remove("savingsMovements",next.savingsMovements,m.id);break;
        }
        case "savings.delete":{
            const plan=find(next.savingsPlans,str("id"));
            if(plan.renewedFromId||next.savingsPlans.some(p=>p.renewedFromId===plan.id)||next.savingsMovements.some(m=>m.savingsId===plan.id))throw new DomainError("INVALID_SAVINGS");
            remove("savingsPlans",next.savingsPlans,plan.id);break;
        }
        case "goal.save":{
            const before=str("id")?find(next.goals,str("id")):undefined;
            if(before&&before.sourceKind!=="manual")throw new DomainError("INVALID_ACCOUNT");
            const record:FinancialGoal={id:before?.id??id(),name:str("name").trim(),currency:currency(),targetMinor:num("targetMinor"),manualMinor:num("manualMinor"),sourceKind:"manual",deadline:optional("deadline"),note:str("note")};
            save("goals",next.goals,record,before);break;
        }
        case "goal.delete":remove("goals",next.goals,str("id"));break;
        case "recurring.create":{
            const a=account("accountId"),kind=str("kind") as RecurringRule["kind"];
            const record:RecurringRule={id:id(),accountId:a.id,currency:a.currency,name:str("name").trim(),kind,amountMinor:num("amountMinor"),categoryId:optional("categoryId"),frequency:str("frequency") as RecurringRule["frequency"],startDate:str("startDate"),endDate:optional("endDate"),note:str("note"),cursor:0,paused:false};
            assertCategoryReference(catalog(),record.categoryId,kind);
            save("recurringRules",next.recurringRules,record);break;
        }
        case "recurring.pause":{
            const rule=find(next.recurringRules,str("id")),paused=flag("paused");
            if(!paused)assertCategoryReference(catalog(),rule.categoryId,rule.kind);
            save("recurringRules",next.recurringRules,{...rule,paused},rule);break;
        }
        case "recurring.advance":{
            const rule=find(next.recurringRules,str("id")),due=nextOccurrence(rule),action=str("action");
            if(rule.paused||!due||due!==date("date")||!["post","skip"].includes(action))throw new DomainError("INVALID_DATE");
            if(action==="post"){
                const entry={id:occurrenceId(rule.id,due),accountId:rule.accountId,kind:rule.kind,amountMinor:rule.amountMinor,date:due,note:rule.note,categoryId:rule.categoryId};
                if(next.recordHistory.some(h=>h.store==="transactions"&&h.recordId===entry.id))throw new DomainError("RECORD_CONFLICT");
                validateFinanceCommand({type:"transaction.create",entry,expectedCurrency:rule.currency,maxDate:clock.maxDate},next.accounts,next.categories);
                save("transactions",next.transactions,entry);
            }
            save("recurringRules",next.recurringRules,{...rule,cursor:rule.cursor+1},rule);break;
        }
        case "recurring.delete":remove("recurringRules",next.recurringRules,str("id"));break;
        case "category.create":{
            const record:CategoryRecord={id:"custom-"+id(),name:str("name").trim(),kind:str("kind") as CategoryRecord["kind"],parentId:optional("parentId"),archived:false};
            save("categories",next.categories,record);assertValidCategoryCatalog(next.categories);break;
        }
        case "category.update":{
            const before=find(next.categories,str("id"));
            if(isProtectedCategory(before.id)&&flag("archived"))throw new DomainError("CATEGORY_PROTECTED");
            save("categories",next.categories,{...before,name:str("name").trim(),parentId:optional("parentId"),archived:flag("archived")},before);assertValidCategoryCatalog(next.categories);break;
        }
    }
}
