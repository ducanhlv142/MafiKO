import {isAdvancedCommand,applyAdvancedCommand} from "./advanced-ledger-command.js";
import type {FinanceStore} from "../../storage/record-history";
import type {FinanceBackup} from "../../storage/backup";
import type {Account} from "../../domain/finance/account";
import type {Transaction} from "../../domain/finance/transaction";
import type {HistoryEntry,HistoricalRecord} from "../../storage/record-history";
import {validateFinanceCommand} from "./finance-command.js";
import {stampCreatedRecord,stampUpdatedRecord} from "../../domain/finance/record-metadata.js";
import {isValidTransaction} from "../../domain/finance/transaction.js";
import {createCategoryCatalog,assertCategoryReference} from "../../domain/finance/category-catalog.js";
import {DomainError} from "../../domain/finance/errors.js";
import {isISODate} from "../../domain/finance/validation.js";
import {inspectFinanceIntegrity} from "../../storage/integrity.js";

export type SharedCommand =
    | {type:"account.create";name:string;kind:Account["kind"];currency:Account["currency"];openingBalanceMinor:number;openingBalanceDate:string}
    | {type:"account.rename";id:string;name:string}
    | {type:"account.delete";id:string}
    | {type:"transaction.create";accountId:string;kind:Transaction["kind"];amountMinor:number;date:string;note:string;categoryId:string|null}
    | {type:"transaction.update";id:string;kind:Transaction["kind"];amountMinor:number;date:string;note:string;categoryId:string|null}
    | {type:"transaction.delete";id:string};

const fields:Record<SharedCommand["type"],readonly string[]>={
    "account.create":["name","kind","currency","openingBalanceMinor","openingBalanceDate"],
    "account.rename":["id","name"],"account.delete":["id"],
    "transaction.create":["accountId","kind","amountMinor","date","note","categoryId"],
    "transaction.update":["id","kind","amountMinor","date","note","categoryId"],
    "transaction.delete":["id"]
};
export function parseSharedCommand(input:unknown):SharedCommand{
    if(!input||typeof input!=="object"||Array.isArray(input))throw new DomainError("INVALID_TRANSACTION");
    const c=input as Record<string,unknown>;
    if(typeof c.type!=="string"||!Object.hasOwn(fields,c.type))throw new DomainError("INVALID_TRANSACTION");
    const keys=fields[c.type as SharedCommand["type"]];
    if(Object.keys(c).length!==keys.length+1||keys.some(k=>!Object.hasOwn(c,k)))throw new DomainError("INVALID_TRANSACTION");
    for(const key of keys){
        const value=c[key];
        if(key==="openingBalanceMinor"||key==="amountMinor"){if(!Number.isSafeInteger(value))throw new DomainError("INVALID_AMOUNT");}
        else if(key==="categoryId"&&value===null)continue;
        else if(typeof value!=="string"||value.length>(key==="note"?1000:key==="name"?100:256))throw new DomainError("INVALID_TRANSACTION");
    }
    if("name" in c&&!(c.name as string).trim())throw new DomainError("INVALID_ACCOUNT");
    return c as SharedCommand;
}
export function applySharedCommand(current:FinanceBackup,input:unknown,clock:{at:string;maxDate:string;id:()=>string}):FinanceBackup{
    const next=structuredClone(current);
    let sequence=next.recordHistory.reduce((max,e)=>Math.max(max,e.sequence),0);
    function history(store:FinanceStore,before:HistoricalRecord|null,after:HistoricalRecord|null){
        if(!Number.isSafeInteger(++sequence))throw new DomainError("RECORD_CONFLICT");
        const event:HistoryEntry={id:clock.id(),sequence,store,recordId:(after??before)!.id,operation:before===null?"create":after===null?"delete":"update",at:clock.at,before,after};
        next.recordHistory.push(event);
    }
    const account=(id:string)=>{const a=next.accounts.find(a=>a.id===id);if(!a)throw new DomainError("ACCOUNT_NOT_FOUND");return a;};
    const tx=(id:string)=>{const t=next.transactions.find(t=>t.id===id);if(!t)throw new DomainError("RECORD_NOT_FOUND");return t;};
    const ordinary=(t:Transaction)=>{
        if(t.id.startsWith("recurring:")||t.refundOfId!==undefined||t.allocations!==undefined||next.transactions.some(x=>x.refundOfId===t.id))throw new DomainError("INVALID_TRANSACTION");
    };
    if(isAdvancedCommand(input)){
        applyAdvancedCommand(next,input,clock,history);
        next.exportedAt=clock.at;
        if(!inspectFinanceIntegrity(next).ok)throw new DomainError("INVALID_BACKUP");
        return next;
    }
    const c=parseSharedCommand(input);
    if(c.type==="account.create"){
        const a=stampCreatedRecord({id:clock.id(),name:c.name.trim(),kind:c.kind,currency:c.currency,openingBalanceMinor:c.openingBalanceMinor,openingBalanceDate:c.openingBalanceDate},clock.at);
        validateFinanceCommand({type:"account.create",account:a,maxDate:clock.maxDate},next.accounts,next.categories);
        next.accounts.push(a);history("accounts",null,a);
    }else if(c.type==="account.rename"){
        const a=account(c.id),changed=stampUpdatedRecord(a,{...a,name:c.name.trim()},clock.at);
        next.accounts=next.accounts.map(x=>x.id===a.id?changed:x);history("accounts",a,changed);
    }else if(c.type==="account.delete"){
        const a=account(c.id);
        // No cascade. Full validation below rejects any remaining references.
        next.accounts=next.accounts.filter(x=>x.id!==a.id);history("accounts",a,null);
    }else if(c.type==="transaction.create"){
        const a=account(c.accountId);
        const t=stampCreatedRecord({id:clock.id(),accountId:a.id,kind:c.kind,amountMinor:c.amountMinor,date:c.date,note:c.note,categoryId:c.categoryId??undefined},clock.at);
        validateFinanceCommand({type:"transaction.create",entry:t,expectedCurrency:a.currency,maxDate:clock.maxDate},next.accounts,next.categories);
        next.transactions.push(t);history("transactions",null,t);
    }else if(c.type==="transaction.update"){
        const t=tx(c.id);ordinary(t);const a=account(t.accountId);
        const changed=stampUpdatedRecord(t,{...t,kind:c.kind,amountMinor:c.amountMinor,date:c.date,note:c.note,categoryId:c.categoryId??undefined},clock.at);
        if(!isValidTransaction(changed))throw new DomainError("INVALID_TRANSACTION");
        if(!isISODate(clock.maxDate)||changed.date<a.openingBalanceDate||changed.date>clock.maxDate)throw new DomainError("INVALID_DATE");
        assertCategoryReference(createCategoryCatalog(next.categories),changed.categoryId,changed.kind,t.categoryId===changed.categoryId&&t.kind===changed.kind);
        next.transactions=next.transactions.map(x=>x.id===t.id?changed:x);history("transactions",t,changed);
    }else if(c.type==="transaction.delete"){
        const t=tx(c.id);ordinary(t);
        next.transactions=next.transactions.filter(x=>x.id!==t.id);history("transactions",t,null);
    }
    next.exportedAt=clock.at;
    if(!inspectFinanceIntegrity(next).ok)throw new DomainError("INVALID_BACKUP");
    return next;
}
