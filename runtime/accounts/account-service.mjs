import {randomBytes,createHash,timingSafeEqual} from "node:crypto";
import {homedir} from "node:os";
import {join} from "node:path";
import {openIdentityStore,AccountError} from "./identity-store.mjs";
export {AccountError};
const COOKIE="mafiko_account_session",LIFETIME=8*60*60*1000;
const token=()=>randomBytes(32).toString("base64url");
const valid=v=>typeof v==="string"&&/^[a-zA-Z0-9_-]{43}$/.test(v);
const hash=v=>createHash("sha256").update(v).digest("hex");
export function accountCookie(header){
    const values=typeof header==="string"?header.split(";").map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+"=")):[];
    const value=values.length===1?values[0].slice(COOKIE.length+1):undefined;
    return valid(value)?value:undefined;
}
export function setAccountCookie(value){
    return COOKIE+"="+(value??"")+"; Path=/api/v1/account; HttpOnly; SameSite=Strict; Max-Age="+(value?LIFETIME/1000:0);
}
export function createAccountService({dir=join(homedir(),".mafiko","accounts"),now=Date.now}={}){
    let store,closed=false,inFlight=0,attempts=[];
    const sessions=new Map();
    const prune=()=>{const time=now();for(const [id,s] of sessions)if(s.expiresAt<=time)sessions.delete(id);};
    const get=id=>{prune();return valid(id)?sessions.get(hash(id)):undefined;};
    const view=s=>s?{active:true,user:{...s.user},csrf:s.csrf,expiresAt:s.expiresAt}:{active:false};
    function create(user,previous,lifetime=LIFETIME){
        prune();
        if(valid(previous))sessions.delete(hash(previous));
        if(sessions.size>=64)throw new AccountError(429,"SESSION_LIMIT");
        const id=token(),s={user,csrf:token(),expiresAt:now()+lifetime};
        sessions.set(hash(id),s);return {id,session:view(s)};
    }
    async function authenticate(operation,input,previous){
        if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");
        const time=now();attempts=attempts.filter(t=>t>time-60000);
        if(attempts.length>=20||inFlight>=2)throw new AccountError(429,"TRY_LATER");
        attempts.push(time);inFlight++;
        try{
            if(!store)store=openIdentityStore(dir).catch(error=>{store=undefined;throw error;});
            const identity=await store;
            const user=await identity[operation](input.handle,input.password);
            if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");
            return create(user,previous);
        }finally{inFlight--;}
    }
    return {
        status:id=>view(get(id)),
        acceptVerified(verified,previous){if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");return create(verified.user,previous,verified.lifetime);},
        register:(input,previous)=>authenticate("register",input,previous),
        login:(input,previous)=>authenticate("login",input,previous),
        logout(id,csrf){
            const session=get(id);
            if(!session)throw new AccountError(401,"ACCOUNT_REQUIRED");
            if(!valid(csrf)||!timingSafeEqual(Buffer.from(csrf),Buffer.from(session.csrf)))throw new AccountError(403,"CSRF_INVALID");
            sessions.delete(hash(id));
        },
        async close(){closed=true;sessions.clear();if(store){const opened=await store.catch(()=>undefined);while(inFlight)await new Promise(r=>setTimeout(r,10));opened?.close();}}
    };
}
