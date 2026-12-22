import {randomUUID,randomBytes,scrypt,timingSafeEqual} from "node:crypto";
import {promisify} from "node:util";
import {mkdir,open} from "node:fs/promises";
import {join} from "node:path";
import {base32,newSecret,matchingCounter,recoveryCodes,recoveryDigest,sealSecret,openSecret} from "./totp.mjs";
const derive=promisify(scrypt);
export class AccountError extends Error{
    constructor(status,code){super(code);this.status=status;this.code=code;}
}
const invalid=()=>new AccountError(400,"INVALID_CREDENTIALS");
const denied=()=>new AccountError(401,"LOGIN_FAILED");
const badMfa=()=>new AccountError(401,"MFA_INVALID");
const conflict=()=>new AccountError(409,"CREDENTIAL_CONFLICT");
export function normalizeHandle(handle){
    if(typeof handle!=="string"||! /^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$/.test(handle))throw invalid();
    return handle.toLowerCase();
}
function validatePassword(password){
    if(typeof password!=="string"||password.length<12||Buffer.byteLength(password,"utf8")>256)throw invalid();
}
const kdf=(password,salt)=>derive(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024});
const ISSUER="mafiko:local";
export async function openIdentityStore(dir,{now=Date.now}={}){
    const {DatabaseSync}=await import("node:sqlite");
    await mkdir(dir,{recursive:true,mode:0o700});
    const file=join(dir,"identity.sqlite");
    const handle=await open(file,"a",0o600);await handle.close();
    const db=new DatabaseSync(file);
    try{
        db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE;");
        const version=db.prepare("PRAGMA user_version").get().user_version;
        if(version===0){
            db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY NOT NULL,created_at INTEGER NOT NULL) STRICT;
                CREATE TABLE identities(issuer TEXT NOT NULL,subject TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),PRIMARY KEY(issuer,subject)) STRICT;
                CREATE TABLE local_credentials(user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id),salt BLOB NOT NULL CHECK(length(salt)=32),password_hash BLOB NOT NULL CHECK(length(password_hash)=32)) STRICT;`);
        }else if(version!==1&&version!==2)throw Error("Unsupported identity database schema");
        if(version<2){
            db.exec(`ALTER TABLE local_credentials ADD COLUMN security_stamp TEXT NOT NULL DEFAULT '';
                CREATE TABLE local_mfa(user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id),secret_salt BLOB NOT NULL CHECK(length(secret_salt)=32),iv BLOB NOT NULL CHECK(length(iv)=12),encrypted BLOB NOT NULL CHECK(length(encrypted)=36),last_counter INTEGER NOT NULL CHECK(last_counter>=0)) STRICT;
                CREATE TABLE local_mfa_recovery(user_id TEXT NOT NULL REFERENCES local_mfa(user_id) ON DELETE CASCADE,digest TEXT NOT NULL CHECK(length(digest)=64),PRIMARY KEY(user_id,digest)) STRICT;
                PRAGMA user_version=2;`);
        }
        db.exec("COMMIT;");
    }catch(error){try{db.exec("ROLLBACK;");}catch{}db.close();throw error;}
    const lookup=db.prepare("SELECT u.id,u.created_at,i.subject AS handle,c.salt,c.password_hash,c.security_stamp FROM identities i JOIN users u ON u.id=i.user_id JOIN local_credentials c ON c.user_id=u.id WHERE i.issuer=? AND i.subject=?");
    const credentials=db.prepare("SELECT salt,security_stamp FROM local_credentials WHERE user_id=?");
    const factor=db.prepare("SELECT secret_salt,iv,encrypted,last_counter FROM local_mfa WHERE user_id=?");
    const stamp=row=>row?Buffer.from(row.salt).toString("hex")+":"+row.security_stamp:undefined;
    const currentStamp=id=>stamp(credentials.get(id));
    const profile=row=>({id:row.id,handle:row.handle,createdAt:row.created_at,provider:"local",mfaEnabled:!!factor.get(row.id),credentialStamp:currentStamp(row.id)});
    const assertStamp=(id,expected)=>{if(currentStamp(id)!==expected)throw conflict();};
    const transaction=fn=>{
        db.exec("BEGIN IMMEDIATE;");
        try{const result=fn();db.exec("COMMIT;");return result;}
        catch(error){db.exec("ROLLBACK;");throw error;}
    };
    async function verifyPassword(handle,password){
        try{handle=normalizeHandle(handle);validatePassword(password);}catch{throw denied();}
        const row=lookup.get(ISSUER,handle);
        const actual=await kdf(password,row?Buffer.from(row.salt):Buffer.alloc(32));
        const matches=timingSafeEqual(actual,row?Buffer.from(row.password_hash):Buffer.alloc(32));actual.fill(0);
        if(!row||!matches||currentStamp(row.id)!==stamp(row))throw denied();
        return row;
    }
    async function decrypt(row,password,mfa){
        try{return await openSecret(row.id,password,mfa);}
        catch{throw new AccountError(503,"MFA_UNAVAILABLE");}
    }
    async function proof(row,password,code){
        const mfa=factor.get(row.id);
        assertStamp(row.id,stamp(row));
        if(!mfa)return undefined;
        if(code===undefined||code==="")throw new AccountError(401,"MFA_REQUIRED");
        const recovery=recoveryDigest(row.id,code);
        if(recovery)return {recovery,mfa};
        const secret=await decrypt(row,password,mfa);
        try{
            const counter=matchingCounter(secret,code,now(),mfa.last_counter);
            if(counter===undefined)throw badMfa();
            return {counter,mfa};
        }finally{secret.fill(0);}
    }
    // Called only inside the same write transaction as the credential check.
    function consume(id,result){
        if(!result)return;
        const changed=result.recovery?
            db.prepare("DELETE FROM local_mfa_recovery WHERE user_id=? AND digest=?").run(id,result.recovery):
            db.prepare("UPDATE local_mfa SET last_counter=? WHERE user_id=? AND last_counter<?").run(result.counter,id,result.counter);
        if(changed.changes!==1)throw badMfa();
    }
    function rotateSecurity(id){db.prepare("UPDATE local_credentials SET security_stamp=? WHERE user_id=?").run(randomUUID(),id);}
    return {
        async register(handle,password){
            handle=normalizeHandle(handle);validatePassword(password);
            const salt=randomBytes(32),hash=await kdf(password,salt),id=randomUUID(),createdAt=now();
            try{return transaction(()=>{
                if(lookup.get(ISSUER,handle))throw new AccountError(409,"HANDLE_UNAVAILABLE");
                db.prepare("INSERT INTO users VALUES (?,?)").run(id,createdAt);
                db.prepare("INSERT INTO identities VALUES (?,?,?)").run(ISSUER,handle,id);
                db.prepare("INSERT INTO local_credentials(user_id,salt,password_hash) VALUES (?,?,?)").run(id,salt,hash);
                return profile(lookup.get(ISSUER,handle));
            });}finally{hash.fill(0);}
        },
        async login(handle,password,code){
            const row=await verifyPassword(handle,password),result=await proof(row,password,code);
            return transaction(()=>{assertStamp(row.id,stamp(row));consume(row.id,result);return profile(row);});
        },
        async prepareMfa(userId,handle,password,expectedStamp){
            const row=await verifyPassword(handle,password);
            if(row.id!==userId||stamp(row)!==expectedStamp)throw denied();
            if(factor.get(userId))throw new AccountError(409,"MFA_ALREADY_ENABLED");
            const secret=newSecret();
            try{
                const sealed=await sealSecret(userId,password,secret);
                assertStamp(userId,expectedStamp);
                return {secret,sealed,setupKey:base32(secret),stamp:expectedStamp};
            }catch(error){secret.fill(0);throw error;}
        },
        enableMfa(userId,handle,pending,code){
            const counter=matchingCounter(pending.secret,code,now());
            if(counter===undefined)throw badMfa();
            const codes=recoveryCodes();
            return transaction(()=>{
                assertStamp(userId,pending.stamp);
                if(factor.get(userId))throw conflict();
                const {salt,iv,encrypted}=pending.sealed;
                db.prepare("INSERT INTO local_mfa VALUES (?,?,?,?,?)").run(userId,salt,iv,encrypted,counter);
                const insert=db.prepare("INSERT INTO local_mfa_recovery VALUES (?,?)");
                for(const code of codes)insert.run(userId,recoveryDigest(userId,code));
                rotateSecurity(userId);
                return {user:profile(lookup.get(ISSUER,handle)),codes};
            });
        },
        async disableMfa(userId,handle,password,code,expectedStamp,assertCurrent=()=>{}){
            const row=await verifyPassword(handle,password);
            if(row.id!==userId||stamp(row)!==expectedStamp)throw denied();
            const result=await proof(row,password,code);
            if(!result)throw new AccountError(409,"MFA_NOT_ENABLED");
            assertCurrent();
            transaction(()=>{
                assertStamp(userId,expectedStamp);consume(userId,result);
                db.prepare("DELETE FROM local_mfa WHERE user_id=?").run(userId);
                rotateSecurity(userId);
            });
        },
        async changePassword(userId,handle,currentPassword,newPassword,code,expectedStamp,assertCurrent=()=>{}){
            validatePassword(currentPassword);validatePassword(newPassword);
            if(currentPassword===newPassword)throw new AccountError(400,"PASSWORD_UNCHANGED");
            const row=await verifyPassword(handle,currentPassword);
            if(row.id!==userId||stamp(row)!==expectedStamp)throw denied();
            const result=await proof(row,currentPassword,code);
            let sealed;
            if(result){
                const secret=await decrypt(row,currentPassword,result.mfa);
                try{sealed=await sealSecret(userId,newPassword,secret);}finally{secret.fill(0);}
            }
            const salt=randomBytes(32),next=await kdf(newPassword,salt);
            try{
                assertCurrent();
                transaction(()=>{
                    assertStamp(userId,expectedStamp);consume(userId,result);
                    if(sealed)db.prepare("UPDATE local_mfa SET secret_salt=?,iv=?,encrypted=? WHERE user_id=?").run(sealed.salt,sealed.iv,sealed.encrypted,userId);
                    const changed=db.prepare("UPDATE local_credentials SET salt=?,password_hash=? WHERE user_id=? AND salt=? AND password_hash=?").run(salt,next,userId,row.salt,row.password_hash);
                    if(changed.changes!==1)throw conflict();
                });
            }finally{next.fill(0);}
        },
        credentialStamp:currentStamp,
        close(){db.close();}
    };
}
