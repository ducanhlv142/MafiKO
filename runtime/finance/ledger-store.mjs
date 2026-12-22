import {createHash,randomUUID} from "node:crypto";
import {mkdir,open} from "node:fs/promises";
import {join} from "node:path";
import {homedir} from "node:os";
import {AccountError} from "../accounts/identity-store.mjs";
import {deriveVaultKey,newVaultSalt,sealVault,openVault,vaultVerifier,validVaultKey} from "./ledger-vault.mjs";
export const MAX_LEDGER_BYTES=32*1024*1024;
const digest=text=>createHash("sha256").update(text).digest("hex");
function ownerParts(owner){
    if(!owner||typeof owner.issuer!=="string"||typeof owner.subject!=="string"||!owner.issuer||owner.issuer.length>512||!/^[a-f0-9-]{36}$/i.test(owner.subject))throw new AccountError(401,"ACCOUNT_REQUIRED");
    return [owner.issuer,owner.subject];
}
export async function openLedgerStore(dir){
    const [{DatabaseSync},{parseBackup},{inspectFinanceIntegrity},{buildFinanceOverview},{BACKUP_STORES},{applySharedCommand},{DomainError},{assertMigrationMatch}]=await Promise.all([
        import("node:sqlite"),import("../../dist-web/storage/restore.js"),import("../../dist-web/storage/integrity.js"),import("../../dist-web/domain/finance/finance-overview.js"),import("../../dist-web/storage/backup.js"),import("../../dist-web/application/commands/shared-ledger-command.js"),import("../../dist-web/domain/finance/errors.js"),import("../../dist-web/storage/verified-migration.js")
    ]);
    await mkdir(dir,{recursive:true,mode:0o700});
    const file=join(dir,"finance.sqlite"),handle=await open(file,"a",0o600);await handle.close();
    const db=new DatabaseSync(file);
    try{
        db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; BEGIN IMMEDIATE;");
        const version=db.prepare("PRAGMA user_version").get().user_version;
        if(version===0)db.exec(`CREATE TABLE ledgers(
            issuer TEXT NOT NULL,subject TEXT NOT NULL,
            revision INTEGER NOT NULL CHECK(revision>=1),
            payload TEXT NOT NULL CHECK(json_valid(payload)),
            digest TEXT NOT NULL CHECK(length(digest)=64),
            updated_at TEXT NOT NULL,
            PRIMARY KEY(issuer,subject)
        ) STRICT; PRAGMA user_version=1;`);
        else if(version!==1&&version!==2&&version!==3&&version!==4)throw Error("Unsupported finance database version");
        // Additive schema extension; retain the immediately preceding restore snapshot.
        db.exec(`CREATE TABLE IF NOT EXISTS restore_checkpoints(
            issuer TEXT NOT NULL,subject TEXT NOT NULL,revision INTEGER NOT NULL,
            payload TEXT NOT NULL CHECK(json_valid(payload)),digest TEXT NOT NULL CHECK(length(digest)=64),updated_at TEXT NOT NULL,
            PRIMARY KEY(issuer,subject),FOREIGN KEY(issuer,subject) REFERENCES ledgers(issuer,subject)
        ) STRICT;`);
        db.exec(`CREATE TABLE IF NOT EXISTS sync_bases(
            issuer TEXT NOT NULL,subject TEXT NOT NULL,cloud_revision INTEGER NOT NULL CHECK(cloud_revision>=1),
            digest TEXT NOT NULL CHECK(length(digest)=64),envelope TEXT NOT NULL CHECK(length(envelope)<=4194304),
            updated_at TEXT NOT NULL,PRIMARY KEY(issuer,subject),FOREIGN KEY(issuer,subject) REFERENCES ledgers(issuer,subject)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS ledger_vaults(
            issuer TEXT NOT NULL,subject TEXT NOT NULL,salt TEXT NOT NULL CHECK(length(salt)=64),verifier TEXT NOT NULL,
            PRIMARY KEY(issuer,subject),FOREIGN KEY(issuer,subject) REFERENCES ledgers(issuer,subject)
        ) STRICT; PRAGMA user_version=4; COMMIT;`);
    }catch(error){try{db.exec("ROLLBACK;");}catch{}db.close();throw error;}
    const lookup=db.prepare("SELECT revision,payload,digest,updated_at FROM ledgers WHERE issuer=? AND subject=?");
    const insert=db.prepare("INSERT INTO ledgers(issuer,subject,revision,payload,digest,updated_at) VALUES (?,?,1,?,?,?)");
    const update=db.prepare("UPDATE ledgers SET revision=?,payload=?,digest=?,updated_at=? WHERE issuer=? AND subject=? AND revision=?");
    const checkpoint=db.prepare("INSERT INTO restore_checkpoints(issuer,subject,revision,payload,digest,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(issuer,subject) DO UPDATE SET revision=excluded.revision,payload=excluded.payload,digest=excluded.digest,updated_at=excluded.updated_at");
    const checkpointLookup=db.prepare("SELECT revision,payload,digest,updated_at FROM restore_checkpoints WHERE issuer=? AND subject=?");
    const baseLookup=db.prepare("SELECT cloud_revision,digest,envelope,updated_at FROM sync_bases WHERE issuer=? AND subject=?");
    const baseWrite=db.prepare("INSERT INTO sync_bases(issuer,subject,cloud_revision,digest,envelope,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(issuer,subject) DO UPDATE SET cloud_revision=excluded.cloud_revision,digest=excluded.digest,envelope=excluded.envelope,updated_at=excluded.updated_at");
    const vaultLookup=db.prepare("SELECT salt,verifier FROM ledger_vaults WHERE issuer=? AND subject=?");
    const vaultInsert=db.prepare("INSERT INTO ledger_vaults(issuer,subject,salt,verifier) VALUES (?,?,?,?)");
    function requireVault(owner){
        const parts=ownerParts(owner),meta=vaultLookup.get(...parts);
        if(meta&&!validVaultKey(owner.vaultKey,parts,meta))throw new AccountError(423,"LEDGER_LOCKED");
        return meta;
    }
    function decode(owner,row,kind){
        const meta=requireVault(owner);
        try{
            const payload=meta?openVault(owner.vaultKey,ownerParts(owner),kind,row.revision,row.digest,row.payload):row.payload;
            if(digest(payload)!==row.digest)throw Error("Digest mismatch");
            return payload;
        }catch{throw new AccountError(500,"LEDGER_CORRUPT");}
    }
    function encode(owner,kind,revision,sha,payload){
        return requireVault(owner)?sealVault(owner.vaultKey,ownerParts(owner),kind,revision,sha,payload):payload;
    }
    function validated(input){
        try{
            if(!input||input.formatVersion!==9)throw Error("Expected backup v9");
            const raw=JSON.stringify(input);
            if(Buffer.byteLength(raw)>MAX_LEDGER_BYTES)throw Error("Size limit");
            const backup=parseBackup(raw);
            if(!inspectFinanceIntegrity(backup).ok)throw Error("Integrity check failed");
            return backup;
        }catch{throw new AccountError(400,"LEDGER_INVALID");}
    }
    function view(owner,row,full=false,kind="ledger"){
        requireVault(owner);
        if(!row)return {initialized:false,revision:0};
        const payload=decode(owner,row,kind);
        let backup;
        try{backup=validated(JSON.parse(payload));}catch{throw new AccountError(500,"LEDGER_CORRUPT");}
        const overview=buildFinanceOverview(backup);
        return {initialized:true,revision:row.revision,digest:row.digest,updatedAt:row.updated_at,counts:BACKUP_STORES.map(store=>({store,count:backup[store].length})),currencyTotals:overview.currencyTotals,...(full?{backup}:{})};
    }
    return {
        read(owner,full=false){return view(owner,lookup.get(...ownerParts(owner)),full);},
        vaultStatus(owner){
            const parts=ownerParts(owner),meta=vaultLookup.get(...parts);
            return {initialized:!!lookup.get(...parts),enabled:!!meta,unlocked:!!meta&&validVaultKey(owner.vaultKey,parts,meta)};
        },
        vaultSalt(owner){const meta=vaultLookup.get(...ownerParts(owner));if(!meta)throw new AccountError(409,"VAULT_NOT_ENABLED");return meta.salt;},
        unlockVault(owner,key,salt){
            const parts=ownerParts(owner),meta=vaultLookup.get(...parts);
            if(!meta||meta.salt!==salt||!validVaultKey(key,parts,meta))throw new AccountError(403,"VAULT_UNLOCK_FAILED");
            const unlocked={...owner,vaultKey:key};
            view(unlocked,lookup.get(...parts));
        },
        enableVault(owner,key,salt,expectedRevision,expectedDigest){
            const parts=ownerParts(owner);
            db.exec("BEGIN IMMEDIATE;");
            try{
                const row=lookup.get(...parts),prior=checkpointLookup.get(...parts);
                if(vaultLookup.get(...parts))throw new AccountError(409,"VAULT_ALREADY_ENABLED");
                if(!row||row.revision!==expectedRevision||row.digest!==expectedDigest)throw new AccountError(409,"LEDGER_CONFLICT");
                view(owner,row);view(owner,prior,false,"checkpoint");
                vaultInsert.run(...parts,salt,vaultVerifier(key,parts,salt));
                const unlocked={...owner,vaultKey:key};
                if(update.run(row.revision,encode(unlocked,"ledger",row.revision,row.digest,row.payload),row.digest,row.updated_at,...parts,row.revision).changes!==1)throw new AccountError(409,"LEDGER_CONFLICT");
                if(prior)checkpoint.run(...parts,prior.revision,encode(unlocked,"checkpoint",prior.revision,prior.digest,prior.payload),prior.digest,prior.updated_at);
                view(unlocked,lookup.get(...parts));view(unlocked,checkpointLookup.get(...parts),false,"checkpoint");
                db.exec("COMMIT;");
            }catch(error){db.exec("ROLLBACK;");throw error;}
        },
        initialize(owner,input){
            const parts=ownerParts(owner),backup=validated(input),payload=JSON.stringify(backup),sha=digest(payload),updatedAt=new Date().toISOString();
            db.exec("BEGIN IMMEDIATE;");
            try{
                if(lookup.get(...parts))throw new AccountError(409,"LEDGER_EXISTS");
                insert.run(...parts,payload,sha,updatedAt);
                const result=view(owner,lookup.get(...parts),true);
                // Verify the persisted records before committing the initial copy.
                try{assertMigrationMatch(input,result.backup);}catch{throw new AccountError(400,"MIGRATION_MISMATCH");}
                const {backup:_private,...summary}=result;
                db.exec("COMMIT;");return summary;
            }catch(error){db.exec("ROLLBACK;");throw error;}
        },
        command(owner,expectedRevision,input){
            const parts=ownerParts(owner);
            if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1)throw new AccountError(400,"INVALID_REVISION");
            db.exec("BEGIN IMMEDIATE;");
            try{
                const row=lookup.get(...parts);
                if(!row)throw new AccountError(404,"LEDGER_NOT_INITIALIZED");
                if(row.revision!==expectedRevision)throw new AccountError(409,"LEDGER_CONFLICT");
                const current=view(owner,row,true).backup,date=new Date(),at=date.toISOString();
                const maxDate=[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
                let next;
                try{next=applySharedCommand(current,input,{at,maxDate,id:randomUUID});}
                catch(error){if(error instanceof DomainError)throw new AccountError(400,error.code);throw error;}
                const payload=JSON.stringify(validated(next)),revision=row.revision+1;
                if(!Number.isSafeInteger(revision))throw new AccountError(409,"LEDGER_CONFLICT");
                if(update.run(revision,encode(owner,"ledger",revision,digest(payload),payload),digest(payload),at,...parts,row.revision).changes!==1)throw new AccountError(409,"LEDGER_CONFLICT");
                const result=view(owner,lookup.get(...parts),true);
                db.exec("COMMIT;");return result;
            }catch(error){db.exec("ROLLBACK;");throw error;}
        },
        checkpoint(owner){return view(owner,checkpointLookup.get(...ownerParts(owner)),true,"checkpoint");},
        restore(owner,expectedRevision,expectedDigest,input){
            const parts=ownerParts(owner);
            if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1||typeof expectedDigest!=="string"||!/^[a-f0-9]{64}$/.test(expectedDigest))throw new AccountError(400,"INVALID_REVISION");
            const payload=JSON.stringify(validated(input));
            db.exec("BEGIN IMMEDIATE;");
            try{
                const row=lookup.get(...parts);
                if(!row)throw new AccountError(404,"LEDGER_NOT_INITIALIZED");
                if(row.revision!==expectedRevision||row.digest!==expectedDigest)throw new AccountError(409,"LEDGER_CONFLICT");
                view(owner,row,true);
                const revision=row.revision+1,at=new Date().toISOString();
                if(!Number.isSafeInteger(revision))throw new AccountError(409,"LEDGER_CONFLICT");
                checkpoint.run(...parts,row.revision,encode(owner,"checkpoint",row.revision,row.digest,decode(owner,row,"ledger")),row.digest,row.updated_at);
                if(update.run(revision,encode(owner,"ledger",revision,digest(payload),payload),digest(payload),at,...parts,row.revision).changes!==1)throw new AccountError(409,"LEDGER_CONFLICT");
                const result=view(owner,lookup.get(...parts),true);
                db.exec("COMMIT;");return result;
            }catch(error){db.exec("ROLLBACK;");throw error;}
        },
        syncBase(owner){
            requireVault(owner);const row=baseLookup.get(...ownerParts(owner));
            if(!row)return {initialized:false,revision:0,digest:""};
            if(digest(row.envelope)!==row.digest)throw new AccountError(500,"LEDGER_CORRUPT");
            return {initialized:true,revision:row.cloud_revision,digest:row.digest,envelope:row.envelope,updatedAt:row.updated_at};
        },
        saveSyncBase(owner,localRevision,localDigest,remote){
            const parts=ownerParts(owner);
            if(!remote?.initialized||!Number.isSafeInteger(remote.revision)||remote.revision<1||typeof remote.envelope!=="string"||Buffer.byteLength(remote.envelope)>4194304||digest(remote.envelope)!==remote.digest)throw new AccountError(400,"CLOUD_SYNC_INVALID");
            db.exec("BEGIN IMMEDIATE;");
            try{
                const row=lookup.get(...parts),prior=baseLookup.get(...parts);
                if(!row||row.revision!==localRevision||row.digest!==localDigest||prior&&(prior.cloud_revision>remote.revision||prior.cloud_revision===remote.revision&&prior.digest!==remote.digest))throw new AccountError(409,"LEDGER_CONFLICT");
                view(owner,row,true);baseWrite.run(...parts,remote.revision,remote.digest,remote.envelope,remote.updatedAt);
                db.exec("COMMIT;");
            }catch(error){db.exec("ROLLBACK;");throw error;}
            return {revision:remote.revision,digest:remote.digest};
        },
        close(){db.close();}
    };
}
// Lazy service: no finance DB access in guest mode or static packages.
export function createLedgerService({dir=join(homedir(),".mafiko","finance")}={}){
    let store,closed=false,inFlight=0,attempts=[];
    async function opened(){if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");if(!store)store=openLedgerStore(dir).catch(error=>{store=undefined;throw error;});return store;}
    async function vaultOperation(authorize,acceptKey,passphrase,enable){
        authorize();
        const now=Date.now();attempts=attempts.filter(t=>t>now-60000);
        if(inFlight>=2||attempts.length>=10)throw new AccountError(429,"TRY_LATER");
        attempts.push(now);inFlight++;
        let key;
        try{
            const db=await opened(),owner=authorize();
            const salt=enable?newVaultSalt():db.vaultSalt(owner);
            key=await deriveVaultKey(passphrase,salt);
            if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");
            const current=authorize();
            if(current.issuer!==owner.issuer||current.subject!==owner.subject)throw new AccountError(401,"ACCOUNT_REQUIRED");
            if(enable)db.enableVault(current,key,salt,enable.revision,enable.digest);
            else db.unlockVault(current,key,salt);
            acceptKey(key);key=undefined;
            return db.vaultStatus(authorize());
        }finally{key?.fill(0);inFlight--;}
    }
    return {
        async vaultStatus(authorize){authorize();const db=await opened();if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");return db.vaultStatus(authorize());},
        enableVault:(authorize,acceptKey,passphrase,revision,digest)=>vaultOperation(authorize,acceptKey,passphrase,{revision,digest}),
        unlockVault:(authorize,acceptKey,passphrase)=>vaultOperation(authorize,acceptKey,passphrase),
        async read(authorize,full){authorize();const db=await opened();if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");return db.read(authorize(),full);},
        async initialize(authorize,backup){authorize();const db=await opened();if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");return db.initialize(authorize(),backup);},
        async command(authorize,revision,input){authorize();const db=await opened();if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");return db.command(authorize(),revision,input);},
        async checkpoint(authorize){authorize();const db=await opened();if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");return db.checkpoint(authorize());},
        async restore(authorize,revision,digest,input){authorize();const db=await opened();if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");return db.restore(authorize(),revision,digest,input);},
        async syncBase(authorize){authorize();const db=await opened();if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");return db.syncBase(authorize());},
        async saveSyncBase(authorize,localRevision,localDigest,remote){authorize();const db=await opened();if(closed)throw new AccountError(503,"LEDGER_UNAVAILABLE");return db.saveSyncBase(authorize(),localRevision,localDigest,remote);},
        async close(){closed=true;if(store)(await store.catch(()=>undefined))?.close();}
    };
}
