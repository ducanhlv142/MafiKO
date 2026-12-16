import type {FinanceBackup} from "./backup";
import {BACKUP_STORES} from "./backup.js";
import {sameRecordSet,sameRecordState} from "../domain/finance/record-metadata.js";
import {inspectFinanceIntegrity} from "./integrity.js";
import {buildFinanceOverview} from "../domain/finance/finance-overview.js";

export function assertMigrationSource(source:FinanceBackup):void{
    if(!inspectFinanceIntegrity(source).ok)throw Error("LEDGER_INVALID");
}
// Exact record equivalence, independent of object key order, store row order
// and export timestamp. Includes metadata and all historical records.
export function assertMigrationMatch(source:FinanceBackup,target:FinanceBackup):void{
    assertMigrationSource(source);assertMigrationSource(target);
    if(!BACKUP_STORES.every(store=>sameRecordSet(source[store],target[store])))throw Error("MIGRATION_MISMATCH");
    const totals=(b:FinanceBackup)=>[...buildFinanceOverview(b).currencyTotals].sort((a,b)=>a.currency.localeCompare(b.currency));
    if(!sameRecordState(totals(source),totals(target)))throw Error("MIGRATION_MISMATCH");
}
