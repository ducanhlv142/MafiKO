import {BACKUP_STORES} from "../../src/storage/backup.js";
import {makeFinanceFixture} from "./finance.fixture.js";

// Independent fixture layout matching the shipped v1–v11 database.ts, not the new schema registry.
export function historical(version:number,mutate?:(db:IDBDatabase,tx:IDBTransaction)=>void):Promise<IDBDatabase>{
    return new Promise((resolve,reject)=>{
        const req=indexedDB.open("mafiko",version);
        req.onupgradeneeded=()=>{
            const db=req.result,tx=req.transaction!,fixture=makeFinanceFixture();
            function add(name:typeof BACKUP_STORES[number],since:number,indexes:[string,string|string[],boolean?][]=[],keyPath="id",autoIncrement=false){
                if(version<since)return;
                const store=db.createObjectStore(name,{keyPath,autoIncrement});
                for(const [id,path,unique] of indexes)store.createIndex(id,path,{unique});
                for(const record of fixture[name])store.add(record);
            }
            add("accounts",1);
            add("transactions",2,[["byAccount","accountId"]]);
            add("transfers",3,[["bySource","fromAccountId"],["byDestination","toAccountId"]]);
            add("budgets",4,[["byMonthCurrency",["month","currency"]]]);
            add("loans",5,[["byAccount","accountId"],["byDirection","direction"],["byCurrency","currency"],["byDueDate","dueDate"]]);
            add("loanPayments",5,[["byLoan","loanId"],["byAccount","accountId"],["byDate","date"]]);
            add("savingsPlans",6,[["byAccount","accountId"],["byCurrency","currency"],["byKind","kind"],["byMaturityDate","maturityDate"]]);
            add("savingsMovements",6,[["bySavings","savingsId"],["byAccount","accountId"],["byDate","date"],["byKind","kind"]]);
            add("categories",7,[["byKind","kind"],["byParent","parentId"]]);
            add("recordHistory",8,[["byId","id",true],["byRecord",["store","recordId"]]],"sequence",true);
            add("goals",9,[["byCurrency","currency"]]);
            add("recurringRules",10);
            mutate?.(db,tx);
        };
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
}
