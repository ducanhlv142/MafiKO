import type {FinanceBackup} from "./backup";
import {FINANCE_STORES} from "./backup.js";
import type {FinanceStore,HistoricalRecord,HistoryEntry} from "./record-history";
import {sameRecordState} from "../domain/finance/record-metadata.js";
import {inspectFinanceIntegrity} from "./integrity.js";
import {isUtcTimestamp} from "../domain/finance/record-metadata.js";

const stores=[...FINANCE_STORES,"goals","recurringRules"] as const;
type Conflict={code:"INVALID_SOURCE"|"NO_COMMON_HISTORY"|"BOTH_CHANGED"|"EVENT_COLLISION"|"POSSIBLE_DUPLICATE"|"INVALID_MERGE";store?:FinanceStore;id?:string};
export type MergeResult={ok:true;backup:FinanceBackup;localChanges:number;remoteChanges:number}|{ok:false;conflicts:Conflict[]};
const key=(store:FinanceStore,id:string)=>JSON.stringify([store,id]);
const ordered=(b:FinanceBackup)=>[...b.recordHistory].sort((a,b)=>a.sequence-b.sequence);
const records=(b:FinanceBackup)=>new Map<string,HistoricalRecord>(stores.flatMap(s=>b[s].map(r=>[key(s,r.id),r] as const)));
function extension(base:FinanceBackup,branch:FinanceBackup):HistoryEntry[]|null{
    const prefix=ordered(base),events=ordered(branch);
    if(events.length<prefix.length||prefix.some((e,i)=>!sameRecordState(e,events[i])))return null;
    const tail=events.slice(prefix.length),state=records(base);
    for(const e of tail){
        const k=key(e.store,e.recordId),current=state.get(k)??null;
        if(!sameRecordState(current,e.before))return null;
        if(e.after===null)state.delete(k);else state.set(k,e.after);
    }
    const final=records(branch);
    if(state.size!==final.size||[...state].some(([k,v])=>!sameRecordState(v,final.get(k))))return null;
    return tail;
}
function moneyFingerprint(store:FinanceStore,r:HistoricalRecord):string|undefined{
    // Conservative duplicate warning for independent additions: deliberately
    // ignore free text and metadata, but never auto-deduplicate cash flows.
    const fields:Partial<Record<FinanceStore,string[]>>={
        transactions:["accountId","kind","date","amountMinor","refundOfId"],
        transfers:["fromAccountId","toAccountId","date","amountMinor"],
        loanPayments:["loanId","accountId","date","principalMinor","interestMinor","feeMinor"],
        savingsMovements:["savingsId","accountId","kind","date","amountMinor"]
    };
    const list=fields[store];if(!list)return undefined;
    const row=r as unknown as Record<string,unknown>;return JSON.stringify([store,...list.map(k=>row[k]??null)]);
}
export function mergeFinanceBranches(base:FinanceBackup,local:FinanceBackup,remote:FinanceBackup,at:string):MergeResult{
    const fail=(code:Conflict["code"]):MergeResult=>({ok:false,conflicts:[{code}]});
    if(!isUtcTimestamp(at)||![base,local,remote].every(b=>inspectFinanceIntegrity(b).ok))return fail("INVALID_SOURCE");
    const left=extension(base,local),right=extension(base,remote);
    if(!left||!right)return fail("NO_COMMON_HISTORY");
    const conflicts:Conflict[]=[],seen=new Set(left.map(e=>key(e.store,e.recordId))),ids=new Set(left.map(e=>e.id));
    for(const e of right){
        if(ids.has(e.id))conflicts.push({code:"EVENT_COLLISION",store:e.store,id:e.recordId});
        if(seen.has(key(e.store,e.recordId)))conflicts.push({code:"BOTH_CHANGED",store:e.store,id:e.recordId});
    }
    const original=records(base),leftNew=new Set<string>();
    for(const s of stores)for(const r of local[s])if(!original.has(key(s,r.id))){
        const f=moneyFingerprint(s,r);if(f)leftNew.add(f);
    }
    for(const s of stores)for(const r of remote[s])if(!original.has(key(s,r.id))){
        const f=moneyFingerprint(s,r);if(f&&leftNew.has(f))conflicts.push({code:"POSSIBLE_DUPLICATE",store:s,id:r.id});
    }
    if(conflicts.length)return {ok:false,conflicts};
    const merged=structuredClone(local);
    const changed=new Set(right.map(e=>key(e.store,e.recordId)));
    for(const s of stores){
        const rows:HistoricalRecord[]=[...local[s].filter(r=>!changed.has(key(s,r.id))),...remote[s].filter(r=>changed.has(key(s,r.id)))];
        // Every store is preserved by its original type and validated below.
        (merged as unknown as Record<FinanceStore,HistoricalRecord[]>)[s]=structuredClone(rows);
    }
    let sequence=merged.recordHistory.reduce((n,e)=>Math.max(n,e.sequence),0);
    for(const e of right){if(!Number.isSafeInteger(++sequence))return fail("INVALID_MERGE");merged.recordHistory.push({...structuredClone(e),sequence});}
    merged.exportedAt=at;
    if(!inspectFinanceIntegrity(merged).ok)return fail("INVALID_MERGE");
    // Check the resulting branch still extends the local history exactly.
    if(!extension(local,merged))return fail("INVALID_MERGE");
    return {ok:true,backup:merged,localChanges:new Set(left.map(e=>key(e.store,e.recordId))).size,remoteChanges:changed.size};
}
