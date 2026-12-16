import type { FinanceBackup } from "../storage/backup.js";
import { assertMigrationMatch } from "../storage/verified-migration.js";
import type { MobileLedgerSnapshot } from "../infrastructure/indexeddb/mobile-account-ledger.js";
import type { CloudSnapshot, CloudRevision } from "../infrastructure/cloud/encrypted-ledger.js";
export type Version={revision:number;digest:string};
export type SyncSnapshot=Version&{backup:FinanceBackup};
export type MobileSyncPlan={local:MobileLedgerSnapshot|null;remote:CloudSnapshot|null;state:"empty"|"push"|"pull"|"equal"|"conflict"};
export interface LocalSyncPort {
    read():Promise<MobileLedgerSnapshot|null>;
    write(backup:FinanceBackup,expected:Version,confirm:boolean):Promise<MobileLedgerSnapshot>;
}
export interface RemoteSyncPort {
    read():Promise<CloudSnapshot|null>;
    write(backup:FinanceBackup,expected:Version):Promise<CloudRevision>;
}
const version=(s:SyncSnapshot|null):Version=>s?{revision:s.revision,digest:s.digest}:{revision:0,digest:""};
const same=(a:SyncSnapshot|null,b:SyncSnapshot|null)=>version(a).revision===version(b).revision&&version(a).digest===version(b).digest;
function equal(a:FinanceBackup,b:FinanceBackup){try{assertMigrationMatch(a,b);return true;}catch{return false;}}
export async function compareMobileSync(local:LocalSyncPort,remote:RemoteSyncPort,signal:AbortSignal):Promise<MobileSyncPlan>{
    signal.throwIfAborted();const [l,r]=await Promise.all([local.read(),remote.read()]);signal.throwIfAborted();
    return {local:l,remote:r,state:!l&&!r?"empty":!r?"push":!l?"pull":equal(l.backup,r.backup)?"equal":"conflict"};
}
// No automatic merge or last-write-wins. Divergence requires a verified external
// backup of the chosen destination; all writes use the compared revisions.
export async function applyMobileSync(local:LocalSyncPort,remote:RemoteSyncPort,plan:MobileSyncPlan,direction:"push"|"pull",
    safety:FinanceBackup|undefined,confirm:boolean,signal:AbortSignal):Promise<Version>{
    signal.throwIfAborted();
    if(!confirm||plan.state==="equal"||plan.state==="empty")throw Error("SYNC_NOT_ALLOWED");
    const source=direction==="push"?plan.local:plan.remote;
    const destination=direction==="push"?plan.remote:plan.local;
    if(!source)throw Error("SOURCE_MISSING");
    if(destination){if(!safety)throw Error("BACKUP_REQUIRED");assertMigrationMatch(destination.backup,safety);}
    const fresh=await compareMobileSync(local,remote,signal);
    if(!same(fresh.local,plan.local)||!same(fresh.remote,plan.remote))throw Error("SYNC_CONFLICT");
    signal.throwIfAborted();
    const written=direction==="push"?await remote.write(source.backup,version(destination)):await local.write(source.backup,version(destination),true);
    signal.throwIfAborted();
    const result=direction==="push"?await remote.read():await local.read();
    signal.throwIfAborted();
    if(!result||result.revision!==written.revision||result.digest!==written.digest)throw Error("SYNC_UNCERTAIN");
    assertMigrationMatch(source.backup,result.backup);
    return version(result);
}
