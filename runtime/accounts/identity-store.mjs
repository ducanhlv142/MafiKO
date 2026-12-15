import {randomUUID,randomBytes,scrypt,timingSafeEqual} from "node:crypto";
import {promisify} from "node:util";
import {mkdir,open} from "node:fs/promises";
import {join} from "node:path";
const derive=promisify(scrypt);
export class AccountError extends Error{
    constructor(status,code){super(code);this.status=status;this.code=code;}
}
const invalid=()=>new AccountError(400,"INVALID_CREDENTIALS");
const denied=()=>new AccountError(401,"LOGIN_FAILED");
export function normalizeHandle(handle){
    if(typeof handle!=="string"||! /^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$/.test(handle))throw invalid();
    return handle.toLowerCase();
}
function validatePassword(password){
    if(typeof password!=="string"||password.length<12||Buffer.byteLength(password,"utf8")>256)throw invalid();
}
const kdf=(password,salt)=>derive(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024});
const ISSUER="mafiko:local";
export async function openIdentityStore(dir){
    // Loaded lazily: a missing SQLite runtime must not stop the existing finance-only app.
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
                CREATE TABLE local_credentials(user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id),salt BLOB NOT NULL CHECK(length(salt)=32),password_hash BLOB NOT NULL CHECK(length(password_hash)=32)) STRICT;
                PRAGMA user_version=1;`);
        }else if(version!==1)throw Error("Unsupported identity database schema");
        db.exec("COMMIT;");
    }catch(error){try{db.exec("ROLLBACK;");}catch{}db.close();throw error;}
    const lookup=db.prepare("SELECT u.id,u.created_at,i.subject AS handle,c.salt,c.password_hash FROM identities i JOIN users u ON u.id=i.user_id JOIN local_credentials c ON c.user_id=u.id WHERE i.issuer=? AND i.subject=?");
    const profile=row=>({id:row.id,handle:row.handle,createdAt:row.created_at,provider:"local"});
    return {
        async register(handle,password){
            handle=normalizeHandle(handle);validatePassword(password);
            const salt=randomBytes(32),hash=await kdf(password,salt),id=randomUUID(),createdAt=Date.now();
            db.exec("BEGIN IMMEDIATE;");
            try{
                if(lookup.get(ISSUER,handle))throw new AccountError(409,"HANDLE_UNAVAILABLE");
                db.prepare("INSERT INTO users VALUES (?,?)").run(id,createdAt);
                db.prepare("INSERT INTO identities VALUES (?,?,?)").run(ISSUER,handle,id);
                db.prepare("INSERT INTO local_credentials VALUES (?,?,?)").run(id,salt,hash);
                db.exec("COMMIT;");
            }catch(error){db.exec("ROLLBACK;");throw error;}
            return {id,handle,createdAt,provider:"local",credentialStamp:salt.toString("hex")};
        },
        async login(handle,password){
            try{handle=normalizeHandle(handle);validatePassword(password);}catch{throw denied();}
            const row=lookup.get(ISSUER,handle);
            // Unknown handles still perform the same password derivation.
            const actual=await kdf(password,row?Buffer.from(row.salt):Buffer.alloc(32));
            const matches=timingSafeEqual(actual,row?Buffer.from(row.password_hash):Buffer.alloc(32));
            if(!row||!matches)throw denied();
            if(!lookup.get(ISSUER,handle)||!Buffer.from(lookup.get(ISSUER,handle).salt).equals(Buffer.from(row.salt)))throw denied();
            return {...profile(row),credentialStamp:Buffer.from(row.salt).toString("hex")};
        },
        async changePassword(userId,handle,currentPassword,newPassword){
            validatePassword(currentPassword);validatePassword(newPassword);
            if(currentPassword===newPassword)throw new AccountError(400,"PASSWORD_UNCHANGED");
            const row=lookup.get(ISSUER,normalizeHandle(handle));
            if(!row||row.id!==userId)throw denied();
            const actual=await kdf(currentPassword,Buffer.from(row.salt));
            if(!timingSafeEqual(actual,Buffer.from(row.password_hash)))throw denied();
            const salt=randomBytes(32),next=await kdf(newPassword,salt);
            // Compare-and-swap prevents overlapping changes from accepting stale credentials.
            const result=db.prepare("UPDATE local_credentials SET salt=?,password_hash=? WHERE user_id=? AND salt=? AND password_hash=?").run(salt,next,userId,row.salt,row.password_hash);
            if(result.changes!==1)throw new AccountError(409,"CREDENTIAL_CONFLICT");
        },
        credentialStamp(userId){
            const row=db.prepare("SELECT salt FROM local_credentials WHERE user_id=?").get(userId);
            return row?Buffer.from(row.salt).toString("hex"):undefined;
        },
        close(){db.close();}
    };
}
