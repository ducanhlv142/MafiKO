import type { FinanceBackup } from "../storage/backup.js";
import { assertMigrationMatch } from "../storage/verified-migration.js";
import type { MobileLedgerSnapshot } from "../infrastructure/indexeddb/mobile-account-ledger.js";
import { decodeCloudSnapshot,type CloudSnapshot,type CloudRevision,type EncryptedCloudSnapshot } from "../infrastructure/cloud/encrypted-ledger.js";
import { mergeFinanceBranches,type MergeResult } from "../storage/three-way-merge.js";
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

// Common bases contain only the exact verified remote ciphertext and version.
export interface MobileMergePort extends LocalSyncPort {
    readCommonBase():Promise<EncryptedCloudSnapshot|null>;
    writeCommonBase(base:EncryptedCloudSnapshot,expected:Version):Promise<EncryptedCloudSnapshot>;
}
export type MobileMergePreview=
    | (Extract<MergeResult,{ok:true}>&{base:Version})
    | {ok:false;reason:"NO_BASE"|"INVALID_BASE"|"NOT_DIVERGENT"|"CONFLICT";conflicts?:Extract<MergeResult,{ok:false}>["conflicts"]};

export async function saveMobileCommonBase(local:MobileMergePort,remote:RemoteSyncPort,plan:MobileSyncPlan,
    confirm:boolean,signal:AbortSignal):Promise<Version>{
    signal.throwIfAborted();
    if(!confirm||plan.state!=="equal"||!plan.local||!plan.remote)throw Error("BASE_NOT_ALLOWED");
    const fresh=await compareMobileSync(local,remote,signal);
    if(fresh.state!=="equal"||!fresh.local||!fresh.remote||
        !same(fresh.local,plan.local)||!same(fresh.remote,plan.remote))throw Error("SYNC_CONFLICT");
    const {revision,digest,updatedAt,envelope}=fresh.remote;
    signal.throwIfAborted();
    const saved=await local.writeCommonBase({revision,digest,updatedAt,envelope},version(fresh.local));
    signal.throwIfAborted();
    const checked=await local.readCommonBase();
    signal.throwIfAborted();
    if(!checked||checked.revision!==saved.revision||checked.digest!==saved.digest||
        checked.envelope!==envelope||checked.revision!==revision||checked.digest!==digest)throw Error("BASE_UNCERTAIN");
    return {revision,digest};
}
export async function previewMobileMerge(plan:MobileSyncPlan,base:EncryptedCloudSnapshot|null,password:string,
    at:string,signal:AbortSignal):Promise<MobileMergePreview>{
    signal.throwIfAborted();
    if(plan.state!=="conflict"||!plan.local||!plan.remote)return {ok:false,reason:"NOT_DIVERGENT"};
    if(!base)return {ok:false,reason:"NO_BASE"};
    if(base.revision>plan.remote.revision||
        base.revision===plan.remote.revision&&base.digest!==plan.remote.digest)return {ok:false,reason:"INVALID_BASE"};
    let original:CloudSnapshot;
    try{original=await decodeCloudSnapshot(base,password,signal);}
    catch{signal.throwIfAborted();return {ok:false,reason:"INVALID_BASE"};}
    const merge=mergeFinanceBranches(original.backup,plan.local.backup,plan.remote.backup,at);
    signal.throwIfAborted();
    return merge.ok?{...merge,base:version(original)}:{ok:false,reason:"CONFLICT",conflicts:merge.conflicts};
}
// Merge is deliberately local-only. Re-read both source versions and the
// common base, recompute the preview, verify destination backup, then CAS.
export async function applyMobileMerge(local:MobileMergePort,remote:RemoteSyncPort,plan:MobileSyncPlan,
    preview:MobileMergePreview,safety:FinanceBackup|undefined,password:string,at:string,confirm:boolean,
    signal:AbortSignal):Promise<Version>{
    signal.throwIfAborted();
    if(!confirm||!preview.ok||plan.state!=="conflict"||!plan.local||!plan.remote)throw Error("MERGE_NOT_ALLOWED");
    if(!safety)throw Error("BACKUP_REQUIRED");
    assertMigrationMatch(plan.local.backup,safety);
    const fresh=await compareMobileSync(local,remote,signal);
    if(!same(fresh.local,plan.local)||!same(fresh.remote,plan.remote))throw Error("SYNC_CONFLICT");
    const checked=await previewMobileMerge(fresh,await local.readCommonBase(),password,at,signal);
    if(!checked.ok||checked.base.revision!==preview.base.revision||checked.base.digest!==preview.base.digest)
        throw Error("MERGE_CONFLICT");
    assertMigrationMatch(preview.backup,checked.backup);
    signal.throwIfAborted();
    const saved=await local.write(checked.backup,version(plan.local),true);
    signal.throwIfAborted();
    const readback=await local.read();
    signal.throwIfAborted();
    if(!readback||readback.revision!==saved.revision||readback.digest!==saved.digest)throw Error("SYNC_UNCERTAIN");
    assertMigrationMatch(checked.backup,readback.backup);
    return version(readback);
}
