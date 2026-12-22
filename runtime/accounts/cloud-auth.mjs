import {createCloudSync} from "./cloud-sync.mjs";
import {randomBytes,createHash} from "node:crypto";
import {AccountError} from "./identity-store.mjs";
const random=()=>randomBytes(32).toString("base64url");
const valid=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{43}$/.test(v);
const hash=v=>createHash("sha256").update(v).digest("base64url");
const COOKIE="mafiko_oauth_flow";
export function flowCookie(header){
    const matches=typeof header==="string"?header.split(";").map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+"=")):[];
    const value=matches.length===1?matches[0].slice(COOKIE.length+1):undefined;
    return valid(value)?value:undefined;
}
export const setFlowCookie=value=>COOKIE+"="+(value??"")+"; Path=/api/v1/account; HttpOnly; SameSite=Lax; Max-Age="+(value?600:0);
export function cloudConfig(env=process.env){
    const url=env.MAFIKO_SUPABASE_URL,key=env.MAFIKO_SUPABASE_PUBLISHABLE_KEY;
    if(!url&&!key)return undefined;
    if(typeof url!=="string"||!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url)||typeof key!=="string"||!/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(key))throw Error("Invalid Supabase project URL or publishable key");
    return {url:url.replace(/\/$/,""),key};
}
export function createCloudAuth({config,fetcher=fetch,now=Date.now}){
    // Revalidate even injected configuration. Never accept endpoints or keys from the browser.
    const {url,key}=cloudConfig({MAFIKO_SUPABASE_URL:config.url,MAFIKO_SUPABASE_PUBLISHABLE_KEY:config.key});
    const issuer=url+"/auth/v1",flows=new Map();
    let attempts=[],inFlight=0;
    const prune=()=>{for(const [id,f] of flows)if(f.expires<=now())flows.delete(id);};
    async function limited(fn){
        attempts=attempts.filter(t=>t>now()-60000);
        if(attempts.length>=20||inFlight>=2)throw new AccountError(429,"TRY_LATER");
        attempts.push(now());inFlight++;try{return await fn();}finally{inFlight--;}
    }
    async function request(path,{input,access,signal}={}){
        let res;try{res=await fetcher(issuer+path,{method:input?"POST":"GET",headers:{apikey:key,...(access?{Authorization:"Bearer "+access}:{}),...(input?{"Content-Type":"application/json"}:{})},...(input?{body:JSON.stringify(input)}:{}),redirect:"error",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(12000)]):AbortSignal.timeout(12000)});}catch{throw new AccountError(503,"CLOUD_UNAVAILABLE");}
        if(!res.ok){await res.body?.cancel();throw new AccountError(res.status===429?429:res.status>=500?503:401,res.status===429?"TRY_LATER":res.status>=500?"CLOUD_UNAVAILABLE":"CLOUD_AUTH_FAILED");}
        return res.json();
    }
    async function verified(tokens){
        const started=now();
        if(typeof tokens?.access_token!=="string"||!tokens.access_token||tokens.access_token.length>32768||String(tokens.token_type).toLowerCase()!=="bearer"||!Number.isFinite(tokens.expires_in)||tokens.expires_in<1)throw new AccountError(401,"CLOUD_AUTH_FAILED");
        // Trust only the configured Auth server's authenticated /user response, never a client JWT decode.
        const user=await request("/user",{access:tokens.access_token});
        if(typeof user.id!=="string"||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(user.id)||(user.is_anonymous!==undefined&&user.is_anonymous!==false)||typeof user.email!=="string"||!user.email_confirmed_at||!["google","email"].includes(user.app_metadata?.provider))throw new AccountError(401,"CLOUD_AUTH_FAILED");
        return {user:{id:user.id,issuer,handle:user.email.slice(0,254),provider:user.app_metadata.provider,createdAt:Date.parse(user.created_at)||0},lifetime:Math.max(0,Math.min(tokens.expires_in*1000,3600000)-(now()-started)),accessToken:tokens.access_token};
    }
    const emailAddress=value=>{if(typeof value!=="string"||value.length>254||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw new AccountError(400,"INVALID_EMAIL");return value.trim();};
    async function verify({issuer:expectedIssuer,subject,accessToken,signal,assertCurrent}){
            if(expectedIssuer!==issuer||typeof subject!=="string"||!/^[a-f0-9-]{36}$/i.test(subject))throw new AccountError(401,"CLOUD_IDENTITY_MISMATCH");
            assertCurrent();
            const user=await request("/user",{access:accessToken,signal});
            assertCurrent();
            if(user.id!==subject||user.is_anonymous===true||!user.email_confirmed_at)throw new AccountError(401,"CLOUD_IDENTITY_MISMATCH");
    }
    const sync=createCloudSync({url,key,fetcher,verify});
    return {
        sync,
        // Explicit metadata-only connection test; no financial payload or token returned.
        async probe({issuer:expectedIssuer,subject,accessToken,signal,assertCurrent}){
            await verify({issuer:expectedIssuer,subject,accessToken,signal,assertCurrent});
            const target=new URL(url+"/rest/v1/mafiko_ledgers");
            target.search=new URLSearchParams({select:"owner_id,revision,digest,updated_at",owner_id:"eq."+subject,limit:"2"}).toString();
            let response;
            try{response=await fetcher(target.href,{headers:{apikey:key,Authorization:"Bearer "+accessToken,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});}catch{throw new AccountError(503,"CLOUD_UNAVAILABLE");}
            assertCurrent();
            if(!response.ok){await response.body?.cancel();throw new AccountError(response.status===401||response.status===403?401:503,response.status===401||response.status===403?"CLOUD_AUTH_FAILED":"CLOUD_STORAGE_UNAVAILABLE");}
            const reader=response.body?.getReader();if(!reader)throw new AccountError(503,"CLOUD_STORAGE_UNAVAILABLE");
            let text="",length=0;const decoder=new TextDecoder("utf-8",{fatal:true});
            try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>8192){await reader.cancel();throw Error();}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
            catch{throw new AccountError(503,"CLOUD_STORAGE_UNAVAILABLE");}finally{reader.releaseLock();}
            assertCurrent();
            let rows;try{rows=JSON.parse(text);}catch{throw new AccountError(503,"CLOUD_STORAGE_UNAVAILABLE");}
            if(!Array.isArray(rows)||rows.length>1)throw new AccountError(503,"CLOUD_STORAGE_UNAVAILABLE");
            if(!rows.length)return {connected:true,initialized:false,revision:0};
            const row=rows[0];
            if(row?.owner_id!==subject)throw new AccountError(401,"CLOUD_IDENTITY_MISMATCH");
            if(!Number.isSafeInteger(row.revision)||row.revision<1||typeof row.digest!=="string"||!/^[a-f0-9]{64}$/.test(row.digest)||typeof row.updated_at!=="string"||!Number.isFinite(Date.parse(row.updated_at)))throw new AccountError(503,"CLOUD_STORAGE_UNAVAILABLE");
            return {connected:true,initialized:true,revision:row.revision,digest:row.digest,updatedAt:row.updated_at};
        },
        cancel(id){if(valid(id))flows.delete(hash(id));},
        startGoogle(canonical,previousFlow){
            prune();if(valid(previousFlow))flows.delete(hash(previousFlow));
            if(flows.size>=64)throw new AccountError(429,"TRY_LATER");
            const id=random(),verifier=random(),state=random();
            const callback="http://"+canonical+"/api/v1/account/callback";
            // Supabase owns its upstream OAuth state; our separate correlation value travels in redirect_to.
            const redirect=new URL(callback);redirect.searchParams.set("flow",state);
            const authorize=new URL(issuer+"/authorize");
            authorize.search=new URLSearchParams({provider:"google",redirect_to:redirect.href,code_challenge:hash(verifier),code_challenge_method:"s256"}).toString();
            flows.set(hash(id),{verifier,state,canonical,expires:now()+600000});
            return {id,url:authorize.href};
        },
        async finishGoogle(id,params,canonical){
            prune();const f=valid(id)?flows.get(hash(id)):undefined;
            if(!f||f.canonical!==canonical||params.getAll("flow").length!==1||params.get("flow")!==f.state)throw new AccountError(401,"CLOUD_AUTH_FAILED");
            flows.delete(hash(id));
            const code=params.get("code");
            if(params.has("error")||params.getAll("code").length!==1||!code||code.length>4096)throw new AccountError(401,"CLOUD_AUTH_FAILED");
            return limited(async()=>verified(await request("/token?grant_type=pkce",{input:{auth_code:code,code_verifier:f.verifier}})));
        },
        sendEmail(email,captchaToken){return limited(async()=>{await request("/otp",{input:{email:emailAddress(email),create_user:true,...(captchaToken?{gotrue_meta_security:{captcha_token:captchaToken}}:{})}});});},
        verifyEmail(email,code){return limited(async()=>{
            if(typeof code!=="string"||!/^\d{6,10}$/.test(code))throw new AccountError(400,"INVALID_CODE");
            return verified(await request("/verify",{input:{email:emailAddress(email),token:code,type:"email"}}));
        });}
    };
}
