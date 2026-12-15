import {BACKUP_STORES} from "./backup.js";
import type {FinanceBackup} from "./backup";
import {createDefaultCategories} from "../domain/finance/category-catalog.js";
import {sameRecordSet,sameRecordState} from "../domain/finance/record-metadata.js";
import {buildFinanceOverview} from "../domain/finance/finance-overview.js";
import type {CurrencyNetWorth} from "../domain/finance/finance-overview";
import {inspectFinanceIntegrity} from "./integrity.js";
import {DomainError} from "../domain/finance/errors.js";
import {protectBackup,unlockBackup,assertFileSize,MAX_PROTECTED_BYTES} from "./protected-backup.js";

export type StoreDifference={store:typeof BACKUP_STORES[number];added:number;changed:number;removed:number;unchanged:number};
export interface PortabilityPreview{
    stores:StoreDifference[];
    currentTotals:CurrencyNetWorth[]|null;
    incomingTotals:CurrencyNetWorth[];
    currentHealthy:boolean;
    identical:boolean;
    requiresCheckpoint:boolean;
}
export function compareLedgers(current:FinanceBackup,incoming:FinanceBackup):PortabilityPreview{
    // Validate the source, including derived positions, reports and audit head.
    // Never normalize away errors or silently merge independent ledgers.
    if(!inspectFinanceIntegrity(incoming).ok)throw new DomainError("INVALID_BACKUP","Bản sao không vượt qua kiểm tra toàn vẹn dữ liệu.");
    const stores=BACKUP_STORES.map(store=>{
        const before=new Map(current[store].map(record=>[record.id,record]));
        const after=new Map(incoming[store].map(record=>[record.id,record]));
        const diff:StoreDifference={store,added:0,changed:0,removed:0,unchanged:0};
        for(const [id,record] of after){
            if(!before.has(id))diff.added++;
            else if(sameRecordState(before.get(id),record))diff.unchanged++;
            else diff.changed++;
        }
        for(const id of before.keys())if(!after.has(id))diff.removed++;
        return diff;
    });
    const identical=BACKUP_STORES.every(store=>sameRecordSet(current[store],incoming[store]));
    const pristine=BACKUP_STORES.every(store=>store==="categories"?sameRecordSet(current.categories,createDefaultCategories()):current[store].length===0);
    const currentHealthy=inspectFinanceIntegrity(current).ok;
    return {
        stores,identical,requiresCheckpoint:!identical&&!pristine,currentHealthy,
        currentTotals:currentHealthy?buildFinanceOverview(current).currencyTotals:null,
        incomingTotals:buildFinanceOverview(incoming).currencyTotals
    };
}
async function hash(bytes:ArrayBuffer):Promise<string>{
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function createRestoreCheckpoint(snapshot:FinanceBackup,password:string):Promise<{file:Blob;digest:string}>{
    // Capture the exact preview snapshot. The existing atomic stale-preview guard
    // still compares the live ledger before the destructive replacement.
    const text=JSON.stringify(snapshot);
    const encrypted=await protectBackup(text,password);
    // Verify the encrypted envelope before offering it for download.
    if(await unlockBackup(encrypted,password)!==text)throw new Error("Checkpoint verification failed.");
    const file=new Blob([encrypted],{type:"application/json"});
    assertFileSize(file.size,MAX_PROTECTED_BYTES);
    return {file,digest:await hash(await file.arrayBuffer())};
}
export async function verifyCheckpointFile(file:Blob,digest:string):Promise<boolean>{
    assertFileSize(file.size,MAX_PROTECTED_BYTES);
    if(!/^[a-f0-9]{64}$/.test(digest))return false;
    return await hash(await file.arrayBuffer())===digest;
}
