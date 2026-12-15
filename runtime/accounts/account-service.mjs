import {randomBytes,createHash,timingSafeEqual} from "node:crypto";
import {homedir} from "node:os";
import {join} from "node:path";
import {openIdentityStore,AccountError} from "./identity-store.mjs";
export {AccountError};
const COOKIE="mafiko_account_session",LIFETIME=8*60*60*1000;
const token=()=>randomBytes(32).toString("base64url");
const valid=v=>typeof v==="string"&&/^[a-zA-Z0-9_-]{43}$/.test(v);
const hash=v=>createHash("sha256").update(v).digest("hex");
const ownerKey=user=>JSON.stringify([user.issuer??"mafiko:local",user.id]);
const IDLE=30*60*1000;
export function accountCookie(header){
    const values=typeof header==="string"?header.split(";").map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+"=")):[];
    const value=values.length===1?values[0].slice(COOKIE.length+1):undefined;
    return valid(value)?value:undefined;
}
export function setAccountCookie(value){
    return COOKIE+"="+(value??"")+"; Path=/api/v1/account; HttpOnly; SameSite=Strict; Max-Age="+(value?LIFETIME/1000:0);
}
export function createAccountService({dir=join(homedir(),".mafiko","accounts"),now=Date.now}={}){
    let store,identityDb,closed=false,inFlight=0,attempts=[];
    const sessions=new Map();
    const prune=()=>{const time=now();for(const [id,s] of sessions)if(s.expiresAt<=time||s.lastUsedAt+IDLE<=time||s.user.provider==="local"&&identityDb?.credentialStamp(s.user.id)!==s.credentialStamp)sessions.delete(id);};
    const get=id=>{
        prune();if(!valid(id))return undefined;
        const key=hash(id),session=sessions.get(key);
        if(session?.user.provider==="local"&&identityDb?.credentialStamp(session.user.id)!==session.credentialStamp){sessions.delete(key);return undefined;}
        return session;
    };
    const view=s=>s?{active:true,user:{...s.user},csrf:s.csrf,expiresAt:s.expiresAt,idleExpiresAt:Math.min(s.expiresAt,s.lastUsedAt+IDLE)}:{active:false};
    function create(user,previous,lifetime=LIFETIME){
        prune();
        if(valid(previous))sessions.delete(hash(previous));
        if(sessions.size>=64)throw new AccountError(429,"SESSION_LIMIT");
        const {credentialStamp,...profile}=user;
        const id=token(),s={user:profile,credentialStamp,csrf:token(),expiresAt:now()+lifetime,lastUsedAt:now(),sessionRef:randomBytes(16).toString("hex")};
        sessions.set(hash(id),s);return {id,session:view(s)};
    }
    async function limited(fn){
        if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");
        const time=now();attempts=attempts.filter(t=>t>time-60000);
        if(attempts.length>=20||inFlight>=2)throw new AccountError(429,"TRY_LATER");
        attempts.push(time);inFlight++;
        try{
            if(!store)store=openIdentityStore(dir).then(db=>{identityDb=db;return db;}).catch(error=>{store=undefined;throw error;});
            return await fn(await store);
        }finally{inFlight--;}
    }
    async function authenticate(operation,input,previous){
        return limited(async identity=>{
            const user=await identity[operation](input.handle,input.password);
            if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");
            if(identity.credentialStamp(user.id)!==user.credentialStamp)throw new AccountError(401,"LOGIN_FAILED");
            return create(user,previous);
        });
    }
    function authorize(id,csrf){
        const session=get(id);
        if(!session)throw new AccountError(401,"ACCOUNT_REQUIRED");
        if(!valid(csrf)||!timingSafeEqual(Buffer.from(csrf),Buffer.from(session.csrf)))throw new AccountError(403,"CSRF_INVALID");
        session.lastUsedAt=now();return session;
    }
    function revokeOwner(user,except){
        for(const [key,s] of sessions)if(ownerKey(s.user)===ownerKey(user)&&key!==except)sessions.delete(key);
    }
    return {
        status:id=>view(get(id)),
        // Future ledger APIs must derive ownership exclusively from this verified session.
        requireOwner(id,csrf){const s=authorize(id,csrf);return {issuer:s.user.issuer??"mafiko:local",subject:s.user.id};},
        listSessions(id,csrf){
            const current=authorize(id,csrf);
            return [...sessions.values()].filter(s=>ownerKey(s.user)===ownerKey(current.user)).map(s=>({ref:s.sessionRef,current:s===current,expiresAt:s.expiresAt,idleExpiresAt:Math.min(s.expiresAt,s.lastUsedAt+IDLE)}));
        },
        revokeOthers(id,csrf){const current=authorize(id,csrf);revokeOwner(current.user,hash(id));return view(current);},
        revokeSession(id,csrf,ref){
            const current=authorize(id,csrf);
            if(typeof ref!=="string"||! /^[a-f0-9]{32}$/.test(ref)||ref===current.sessionRef)throw new AccountError(400,"INVALID_SESSION");
            const target=[...sessions].find(([,s])=>s.sessionRef===ref&&ownerKey(s.user)===ownerKey(current.user));
            if(!target)throw new AccountError(404,"SESSION_NOT_FOUND");
            sessions.delete(target[0]);return view(current);
        },
        async changePassword(id,csrf,input){
            const session=authorize(id,csrf);
            if(session.user.provider!=="local")throw new AccountError(403,"PROVIDER_MANAGED");
            return limited(async identity=>{
                await identity.changePassword(session.user.id,session.user.handle,input.currentPassword,input.newPassword);
                revokeOwner(session.user);
                // Password changes always require a new login, even in the initiating browser.
                return {active:false};
            });
        },
        acceptVerified(verified,previous){if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");return create(verified.user,previous,verified.lifetime);},
        register:(input,previous)=>authenticate("register",input,previous),
        login:(input,previous)=>authenticate("login",input,previous),
        logout(id,csrf){
            authorize(id,csrf);sessions.delete(hash(id));
        },
        async close(){closed=true;sessions.clear();if(store){const opened=await store.catch(()=>undefined);while(inFlight)await new Promise(r=>setTimeout(r,10));opened?.close();}}
    };
}
