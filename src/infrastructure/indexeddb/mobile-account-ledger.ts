import type { VerifiedIdentity } from "../../application/mobile-session.js";
import type { FinanceBackup } from "../../storage/backup.js";
import { parseBackup } from "../../storage/restore.js";
import { MAX_CLOUD_ENVELOPE_BYTES, type EncryptedCloudSnapshot } from "../cloud/encrypted-ledger.js";
import { MobileVaultSession, MobileVaultLocked, deriveVaultKey, checkVault, sealMobilePayload, unsealMobilePayload, MAX_VAULT_PAYLOAD, type VaultKey, type VaultMetadata } from "./mobile-vault.js";
import { assertMigrationMatch } from "../../storage/verified-migration.js";
import { inspectFinanceIntegrity } from "../../storage/integrity.js";

const DB_NAME="mafiko-mobile-accounts";
const STORE="ledgers";
const CHECKPOINT="checkpoints";
const BASE="sync-bases";
const MAX_BYTES=32*1024*1024;
export type MobileLedgerRevision=Readonly<{revision:number;digest:string}>;
export type MobileLedgerSnapshot=MobileLedgerRevision&{backup:FinanceBackup;updatedAt:string};
type Row={issuer:string;subject:string;revision:number;digest:string;payload:string;updatedAt:string;vault?:VaultMetadata};
type BaseRow=EncryptedCloudSnapshot&{issuer:string;subject:string};
export class MobileLedgerError extends Error {
    constructor(readonly code:"AUTH"|"CONFLICT"|"INVALID"|"STORAGE"){super(code);this.name="MobileLedgerError";}
}
async function digest(payload:string,max=MAX_BYTES):Promise<string>{
    const bytes=new TextEncoder().encode(payload);
    if(bytes.length>max)throw new MobileLedgerError("INVALID");
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
}
function validate(input:string):FinanceBackup{
    try{
        const raw=JSON.parse(input);
        if(raw?.app!=="MafiKO"||raw.formatVersion!==9)throw Error();
        const backup=parseBackup(input);
        if(!inspectFinanceIntegrity(backup).ok)throw Error();
        return backup;
    }catch{throw new MobileLedgerError("INVALID");}
}
function sameRow(a:Row|undefined,b:Row|undefined):boolean{
    if(!a||!b)return a===b;
    return a.issuer===b.issuer&&a.subject===b.subject&&a.revision===b.revision&&a.digest===b.digest&&
        a.payload===b.payload&&a.updatedAt===b.updatedAt&&JSON.stringify(a.vault)===JSON.stringify(b.vault);
}
function open(factory:IDBFactory):Promise<IDBDatabase>{
    return new Promise((resolve,reject)=>{
        const request=factory.open(DB_NAME,2);
        let blocked=false;
        request.onblocked=()=>{blocked=true;reject(new MobileLedgerError("STORAGE"));};
        request.onupgradeneeded=()=>{
            const db=request.result;
            for(const name of [STORE,CHECKPOINT,BASE])if(!db.objectStoreNames.contains(name))db.createObjectStore(name,{keyPath:["issuer","subject"]});
        };
        request.onerror=()=>reject(new MobileLedgerError("STORAGE"));
        request.onsuccess=()=>{
            const db=request.result;
            if(blocked){db.close();return;}
            db.onversionchange=()=>db.close();
            resolve(db);
        };
    });
}
// Internal repository boundary. Identity and signal MUST come from the verified auth controller.
// Existing plaintext records remain readable; encrypted records require the document vault key.
export class MobileAccountLedger {
    private readonly identity:VerifiedIdentity;
    constructor(identity:VerifiedIdentity,private readonly signal:AbortSignal,
        private readonly factory:IDBFactory=indexedDB,private readonly now:()=>number=Date.now,private readonly vaultSession=new MobileVaultSession()){
        this.identity=Object.freeze({...identity});
        this.assertActive();
    }
    private assertActive():void{
        const {issuer,subject,expiresAt}=this.identity;
        if(this.signal.aborted||!Number.isFinite(expiresAt)||expiresAt<=this.now()||
            !/^https:\/\/[a-z0-9]{20}\.supabase\.co\/auth\/v1$/.test(issuer)||
            !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(subject))
            throw new MobileLedgerError("AUTH");
    }
    private get key():IDBValidKey{return [this.identity.issuer,this.identity.subject];}
    private async transaction<T>(mode:IDBTransactionMode,stores:string[],run:(tx:IDBTransaction,finish:(v:T)=>void,fail:(e:unknown)=>void)=>void):Promise<T>{
        this.assertActive();
        const db=await open(this.factory);
        try{
            this.assertActive();
            return await new Promise<T>((resolve,reject)=>{
                const tx=db.transaction(stores,mode);
                let result:T,finished=false,failure:unknown;
                const fail=(e:unknown)=>{failure=e;try{tx.abort();}catch{}};
                const abort=()=>fail(new MobileLedgerError("AUTH"));
                const cleanup=()=>this.signal.removeEventListener("abort",abort);
                tx.oncomplete=()=>{cleanup();try{this.assertActive();if(!finished)throw new MobileLedgerError("STORAGE");resolve(result);}catch(e){reject(e);}};
                tx.onabort=()=>{cleanup();reject(failure??new MobileLedgerError("STORAGE"));};
                this.signal.addEventListener("abort",abort,{once:true});
                try{this.assertActive();run(tx,v=>{result=v;finished=true;},fail);}catch(e){fail(e);}
            });
        }finally{db.close();}
    }
    private async decode(row:Row|undefined,key?:VaultKey):Promise<MobileLedgerSnapshot|null>{
        this.assertActive();
        if(row===undefined)return null;
        if(row.issuer!==this.identity.issuer||row.subject!==this.identity.subject||!Number.isSafeInteger(row.revision)||row.revision<1||
            typeof row.payload!=="string"||typeof row.digest!=="string"||! /^[a-f0-9]{64}$/.test(row.digest)||
            typeof row.updatedAt!=="string"||!Number.isFinite(Date.parse(row.updatedAt))||await digest(row.payload,row.vault===undefined?MAX_BYTES:MAX_VAULT_PAYLOAD)!==row.digest)
            throw new MobileLedgerError("INVALID");
        let payload=row.payload;
        if(row.vault!==undefined){
            try{
                checkVault(row.vault);
                payload=await unsealMobilePayload(payload,row,row.vault,key??this.vaultSession.get(this.identity,row.vault.salt));
            }catch(error){if(error instanceof MobileVaultLocked)throw error;throw new MobileLedgerError("INVALID");}
        }
        const backup=validate(payload);
        this.assertActive();
        return {revision:row.revision,digest:row.digest,backup,updatedAt:row.updatedAt};
    }
    private raw(store:string):Promise<Row|undefined>{
        return this.transaction<Row|undefined>("readonly",[store],(tx,finish)=>{
            const req=tx.objectStore(store).get(this.key);
            req.onsuccess=()=>finish(req.result as Row|undefined);
        });
    }
    private async readStore(store:string):Promise<MobileLedgerSnapshot|null>{return this.decode(await this.raw(store));}
    async unlockVault(password:string):Promise<MobileLedgerSnapshot>{
        const row=await this.raw(STORE);
        if(!row?.vault)throw new MobileLedgerError("INVALID");
        checkVault(row.vault);
        const key=await deriveVaultKey(password,row.vault.salt);
        const snapshot=await this.decode(row,key);
        this.assertActive();
        this.vaultSession.set(this.identity,key);
        return snapshot!;
    }
    // No automatic migration. Verify a separately reopened encrypted backup before
    // replacing the current row AND the existing checkpoint in one transaction.
    async enableVault(password:string,safety:FinanceBackup,confirm:boolean):Promise<MobileLedgerSnapshot>{
        if(confirm!==true)throw new MobileLedgerError("INVALID");
        const original=await this.raw(STORE),checkpoint=await this.raw(CHECKPOINT);
        if(!original||original.vault!==undefined||checkpoint?.vault!==undefined||original.revision>=Number.MAX_SAFE_INTEGER)
            throw new MobileLedgerError("INVALID");
        const snapshot=await this.decode(original);
        await this.decode(checkpoint);
        assertMigrationMatch(snapshot!.backup,safety);
        const key=await deriveVaultKey(password);
        const seal=async(row:Row):Promise<Row>=>{
            const sealed=await sealMobilePayload(row.payload,row,key);
            const encrypted={...row,...sealed,digest:await digest(sealed.payload,MAX_VAULT_PAYLOAD)};
            await this.decode(encrypted,key);
            return encrypted;
        };
        const next=await seal({...original,revision:original.revision+1,updatedAt:new Date(this.now()).toISOString()});
        const previous=checkpoint?await seal(checkpoint):undefined;
        await this.transaction<void>("readwrite",[STORE,CHECKPOINT],(tx,finish,fail)=>{
            const store=tx.objectStore(STORE),history=tx.objectStore(CHECKPOINT),get=store.get(this.key);
            get.onsuccess=()=>{
                try{
                    this.assertActive();
                    if(!sameRow(get.result,original))throw new MobileLedgerError("CONFLICT");
                    const prior=history.get(this.key);
                    prior.onsuccess=()=>{
                        try{
                            this.assertActive();
                            if(!sameRow(prior.result,checkpoint))throw new MobileLedgerError("CONFLICT");
                            store.put(next);
                            if(previous)history.put(previous);
                            finish(undefined);
                        }catch(e){fail(e);}
                    };
                }catch(e){fail(e);}
            };
        });
        const readback=await this.raw(STORE),history=await this.raw(CHECKPOINT);
        if(!sameRow(readback,next)||!sameRow(history,previous))throw new MobileLedgerError("CONFLICT");
        const verified=await this.decode(readback,key);
        await this.decode(history,key);
        this.assertActive();
        this.vaultSession.set(this.identity,key);
        return verified!;
    }
    read():Promise<MobileLedgerSnapshot|null>{return this.readStore(STORE);}
    readCheckpoint():Promise<MobileLedgerSnapshot|null>{return this.readStore(CHECKPOINT);}
    private async verifyBase(row:BaseRow):Promise<EncryptedCloudSnapshot>{
        this.assertActive();
        const {issuer,subject,revision,digest:hash,updatedAt,envelope}=row;
        if(issuer!==this.identity.issuer||subject!==this.identity.subject||
            !Number.isSafeInteger(revision)||revision<1||typeof hash!=="string"||!/^[a-f0-9]{64}$/.test(hash)||
            typeof updatedAt!=="string"||!Number.isFinite(Date.parse(updatedAt))||typeof envelope!=="string"||
            new TextEncoder().encode(envelope).length>MAX_CLOUD_ENVELOPE_BYTES||await digest(envelope)!==hash)
            throw new MobileLedgerError("INVALID");
        this.assertActive();
        return {revision,digest:hash,updatedAt,envelope};
    }
    async readCommonBase():Promise<EncryptedCloudSnapshot|null>{
        const row=await this.transaction<BaseRow|undefined>("readonly",[BASE],(tx,finish)=>{
            const req=tx.objectStore(BASE).get(this.key);req.onsuccess=()=>finish(req.result as BaseRow|undefined);
        });
        return row===undefined?null:this.verifyBase(row);
    }
    // Application layer must first compare decrypted local and cloud snapshots.
    // Persist only the verified remote ciphertext and metadata, never the backup or password.
    async writeCommonBase(base:EncryptedCloudSnapshot,expectedLocal:MobileLedgerRevision):Promise<EncryptedCloudSnapshot>{
        this.assertActive();
        const checked=await this.verifyBase({...base,issuer:this.identity.issuer,subject:this.identity.subject});
        const row:BaseRow={...checked,issuer:this.identity.issuer,subject:this.identity.subject};
        const priorLocal=await this.raw(STORE);
        await this.decode(priorLocal);
        await this.transaction<void>("readwrite",[STORE,BASE],(tx,finish,fail)=>{
            const get=tx.objectStore(STORE).get(this.key);
            get.onsuccess=()=>{
                try{
                    this.assertActive();
                    const current=get.result as Row|undefined;
                    if(!current||!sameRow(current,priorLocal)||current.revision!==expectedLocal.revision||current.digest!==expectedLocal.digest)
                        throw new MobileLedgerError("CONFLICT");
                    const store=tx.objectStore(BASE),prior=store.get(this.key);
                    prior.onsuccess=()=>{
                        try{
                            this.assertActive();
                            const old=prior.result as BaseRow|undefined;
                            if(old&&(old.revision>row.revision||old.revision===row.revision&&old.digest!==row.digest))
                                throw new MobileLedgerError("CONFLICT");
                            store.put(row);finish(undefined);
                        }catch(e){fail(e);}
                    };
                }catch(e){fail(e);}
            };
        });
        return this.verifyBase(row);
    }
    // First initialization and explicit replacement only; UI backup/consent gate is separate.
    async write(backup:FinanceBackup,expected:MobileLedgerRevision,confirm:boolean):Promise<MobileLedgerSnapshot>{
        this.assertActive();
        const revision=expected.revision,previousDigest=expected.digest;
        if(confirm!==true||!Number.isSafeInteger(revision)||revision<0||revision>=Number.MAX_SAFE_INTEGER||
            (revision===0?previousDigest!=="":! /^[a-f0-9]{64}$/.test(previousDigest)))throw new MobileLedgerError("INVALID");
        const payload=JSON.stringify(validate(JSON.stringify(backup)));

        // Verify the prior payload before opening the write transaction; recheck the exact row inside CAS.
        const priorRow=await this.raw(STORE);
        const prior=await this.decode(priorRow);
        if((prior?.revision??0)!==revision||(prior?.digest??"")!==previousDigest)throw new MobileLedgerError("CONFLICT");
        let row:Row={issuer:this.identity.issuer,subject:this.identity.subject,revision:revision+1,digest:"",
            payload,updatedAt:new Date(this.now()).toISOString()};
        if(priorRow?.vault){
            const key=this.vaultSession.get(this.identity,priorRow.vault.salt);
            row={...row,...await sealMobilePayload(payload,row,key)};
        }
        row.digest=await digest(row.payload,row.vault?MAX_VAULT_PAYLOAD:MAX_BYTES);
        await this.transaction<void>("readwrite",[STORE,CHECKPOINT],(tx,finish,fail)=>{
            const store=tx.objectStore(STORE),get=store.get(this.key);
            get.onsuccess=()=>{
                try{
                    this.assertActive();
                    const current=get.result as Row|undefined;
                    if((current?.revision??0)!==revision||(current?.digest??"")!==previousDigest||
                        !sameRow(current,priorRow))throw new MobileLedgerError("CONFLICT");
                    if(current)tx.objectStore(CHECKPOINT).put(current);
                    store.put(row);
                    finish(undefined);
                }catch(e){fail(e);}
            };
        });
        // An abort after commit cannot undo the write. Re-read before retrying any uncertain outcome.
        return (await this.decode(row))!;
    }
}
