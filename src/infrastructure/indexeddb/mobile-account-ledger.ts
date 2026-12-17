import type { VerifiedIdentity } from "../../application/mobile-session.js";
import type { FinanceBackup } from "../../storage/backup.js";
import { parseBackup } from "../../storage/restore.js";
import { MAX_CLOUD_ENVELOPE_BYTES, type EncryptedCloudSnapshot } from "../cloud/encrypted-ledger.js";
import { inspectFinanceIntegrity } from "../../storage/integrity.js";

const DB_NAME="mafiko-mobile-accounts";
const STORE="ledgers";
const CHECKPOINT="checkpoints";
const BASE="sync-bases";
const MAX_BYTES=32*1024*1024;
export type MobileLedgerRevision=Readonly<{revision:number;digest:string}>;
export type MobileLedgerSnapshot=MobileLedgerRevision&{backup:FinanceBackup;updatedAt:string};
type Row={issuer:string;subject:string;revision:number;digest:string;payload:string;updatedAt:string};
type BaseRow=EncryptedCloudSnapshot&{issuer:string;subject:string};
export class MobileLedgerError extends Error {
    constructor(readonly code:"AUTH"|"CONFLICT"|"INVALID"|"STORAGE"){super(code);this.name="MobileLedgerError";}
}
async function digest(payload:string):Promise<string>{
    const bytes=new TextEncoder().encode(payload);
    if(bytes.length>MAX_BYTES)throw new MobileLedgerError("INVALID");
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
// Browser storage is not an OS-level security boundary; records are plaintext at rest.
export class MobileAccountLedger {
    private readonly identity:VerifiedIdentity;
    constructor(identity:VerifiedIdentity,private readonly signal:AbortSignal,
        private readonly factory:IDBFactory=indexedDB,private readonly now:()=>number=Date.now){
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
    private async decode(row:Row|undefined):Promise<MobileLedgerSnapshot|null>{
        this.assertActive();
        if(row===undefined)return null;
        if(row.issuer!==this.identity.issuer||row.subject!==this.identity.subject||!Number.isSafeInteger(row.revision)||row.revision<1||
            typeof row.payload!=="string"||typeof row.digest!=="string"||! /^[a-f0-9]{64}$/.test(row.digest)||
            typeof row.updatedAt!=="string"||!Number.isFinite(Date.parse(row.updatedAt))||await digest(row.payload)!==row.digest)
            throw new MobileLedgerError("INVALID");
        const backup=validate(row.payload);
        this.assertActive();
        return {revision:row.revision,digest:row.digest,backup,updatedAt:row.updatedAt};
    }
    private async readStore(store:string):Promise<MobileLedgerSnapshot|null>{
        const row=await this.transaction<Row|undefined>("readonly",[store],(tx,finish)=>{
            const req=tx.objectStore(store).get(this.key);
            req.onsuccess=()=>finish(req.result as Row|undefined);
        });
        return this.decode(row);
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
        await this.transaction<void>("readwrite",[STORE,BASE],(tx,finish,fail)=>{
            const get=tx.objectStore(STORE).get(this.key);
            get.onsuccess=()=>{
                try{
                    this.assertActive();
                    const current=get.result as Row|undefined;
                    if(!current||current.revision!==expectedLocal.revision||current.digest!==expectedLocal.digest)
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
        const nextDigest=await digest(payload);
        // Verify the prior payload before opening the write transaction; recheck the exact row inside CAS.
        const prior=await this.read();
        if((prior?.revision??0)!==revision||(prior?.digest??"")!==previousDigest)throw new MobileLedgerError("CONFLICT");
        const row:Row={issuer:this.identity.issuer,subject:this.identity.subject,revision:revision+1,digest:nextDigest,
            payload,updatedAt:new Date(this.now()).toISOString()};
        await this.transaction<void>("readwrite",[STORE,CHECKPOINT],(tx,finish,fail)=>{
            const store=tx.objectStore(STORE),get=store.get(this.key);
            get.onsuccess=()=>{
                try{
                    this.assertActive();
                    const current=get.result as Row|undefined;
                    if((current?.revision??0)!==revision||(current?.digest??"")!==previousDigest||
                        (current&&(!prior||current.payload!==JSON.stringify(prior.backup))))throw new MobileLedgerError("CONFLICT");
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
