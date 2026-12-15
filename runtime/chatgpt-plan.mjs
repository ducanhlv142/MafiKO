// Official Sign in with ChatGPT open-source flow. No browser cookies, API keys or arbitrary endpoints.
import {randomBytes,createHash,createPublicKey,verify} from "node:crypto";
export const issuer="https://auth.openai.com",resource="https://api.openai.com/v1";
const scopes="openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const random=()=>randomBytes(32).toString("base64url");
export function createAttempt(host,redirect,registration){
    if(!/^urn:uuid:[0-9a-f-]{36}$/.test(host)||!/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/.test(redirect))throw Error("Invalid host or callback");
    const state=random(),nonce=random(),verifier=random();
    const url=new URL(issuer+"/api/accounts/authorize");
    const params={client_id:registration?.clientId??"dynamic_agent_client",ext_agent_host_id:host,response_type:"code",redirect_uri:redirect,scope:scopes,resource,state,nonce,code_challenge_method:"S256",code_challenge:createHash("sha256").update(verifier).digest("base64url")};
    if(!registration)params.agent_name_hint="MafiKO";
    url.search=new URLSearchParams(params).toString();
    return {state,nonce,verifier,redirect,registration,url:url.href};
}
const isClient=id=>typeof id==="string"&&/^oaiapp_[A-Za-z0-9_-]{1,250}$/.test(id);
export function validateCallback(attempt,url){
    if(url.origin+url.pathname!==attempt.redirect)throw Error("Callback mismatch");
    const p=url.searchParams;
    for(const k of ["state","code","client_id","error"])if(p.getAll(k).length>1)throw Error("Duplicate callback parameter");
    if(p.get("state")!==attempt.state)throw Error("Invalid state");
    if(p.has("error"))throw Error("Authorization declined");
    const code=p.get("code"),clientId=p.get("client_id")??attempt.registration?.clientId;
    if(!code||code.length>4096||!isClient(clientId)||attempt.registration&&clientId!==attempt.registration.clientId)throw Error("Invalid authorization response");
    return {code,clientId};
}
export function validateIdentity(jwt,keys,{clientId,nonce,now=Date.now()/1000}){
    if(typeof jwt!=="string"||jwt.length>32768)throw Error("Invalid ID token");
    const parts=jwt.split(".");
    if(parts.length!==3||parts.some(p=>!p||!/^[A-Za-z0-9_-]+$/.test(p)))throw Error("Invalid ID token");
    const [h,p,s]=parts,header=JSON.parse(Buffer.from(h,"base64url")),claims=JSON.parse(Buffer.from(p,"base64url"));
    if(header.alg!=="RS256"||typeof header.kid!=="string"||header.crit!==undefined)throw Error("Unexpected token algorithm");
    const matching=keys.filter(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256")&&(!k.use||k.use==="sig"));
    if(matching.length!==1||!verify("RSA-SHA256",Buffer.from(h+"."+p),createPublicKey({key:matching[0],format:"jwk"}),Buffer.from(s,"base64url")))throw Error("ID token signature rejected");
    const aud=Array.isArray(claims.aud)?claims.aud:[claims.aud];
    if(claims.iss!==issuer||!aud.includes(clientId)||(aud.length>1||claims.azp!==undefined)&&claims.azp!==clientId||!Number.isFinite(claims.exp)||claims.exp<=now||!Number.isFinite(claims.iat)||claims.iat>now+60||(claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now))||claims.nonce!==nonce||typeof claims.sub!=="string"||!claims.sub)throw Error("ID token claims rejected");
    return {subjectHash:createHash("sha256").update(issuer+"\0"+claims.sub).digest("hex"),email:typeof claims.email==="string"?claims.email.replace(/[\x00-\x1f\x7f]/g,"").slice(0,254):""};
}
export function requirePlan(tokens){
    const granted=new Set(typeof tokens.scope==="string"?tokens.scope.split(/\s+/):[]);
    if(!granted.has("chatgpt.tokens.use.direct")||!granted.has("resource.invoke")||typeof tokens.access_token!=="string"||!tokens.access_token||String(tokens.token_type).toLowerCase()!=="bearer"||!Number.isFinite(tokens.expires_in)||tokens.expires_in<=0)throw Error("ChatGPT plan permission not granted");
}
async function fetchChecked(fetcher,url,options={}){
    const response=await fetcher(url,{...options,redirect:"error",signal:AbortSignal.timeout(30000)});
    if(!response.ok){await response.body?.cancel();throw Error("OpenAI request refused (HTTP "+response.status+"). Check account permissions or usage limits.");}
    return response;
}
export async function exchangeCode(fetcher,attempt,callback){
    return (await fetchChecked(fetcher,issuer+"/api/accounts/oauth/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",client_id:callback.clientId,code:callback.code,code_verifier:attempt.verifier,redirect_uri:attempt.redirect,resource})})).json();
}
export async function getKeys(fetcher){return (await (await fetchChecked(fetcher,issuer+"/.well-known/jwks.json")).json()).keys;}
export async function getModels(fetcher,tokens){
    requirePlan(tokens);
    const data=await (await fetchChecked(fetcher,resource+"/models",{headers:{Authorization:"Bearer "+tokens.access_token}})).json();
    if(!Array.isArray(data.models))throw Error("Unexpected model catalog");
    return data.models.filter(m=>m.visibility==="list"&&typeof m.slug==="string"&&typeof m.display_name==="string").map(m=>({slug:m.slug,name:m.display_name}));
}
export async function readCompletedResponse(body){
    const reader=body.getReader(),decoder=new TextDecoder();let buffer="",result="",size=0,completed=false;
    function event(block){
        const data=block.split(/\r?\n/).filter(l=>l.startsWith("data:")).map(l=>l.slice(5).trimStart()).join("\n");
        if(!data||data==="[DONE]")return;
        const e=JSON.parse(data);
        if(["response.failed","response.incomplete","error"].includes(e.type))throw Error("Inference failed or incomplete; check plan limits.");
        if(e.type==="response.output_text.delta"&&typeof e.delta==="string"){result+=e.delta;if(result.length>65536)throw Error("Response too large");}
        if(e.type==="response.completed")completed=true;
    }
    try{
        while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2*1024*1024)throw Error("Stream too large");buffer+=decoder.decode(value,{stream:true});
            let m;while((m=/\r?\n\r?\n/.exec(buffer))){event(buffer.slice(0,m.index));buffer=buffer.slice(m.index+m[0].length);}
        }
        buffer+=decoder.decode();if(buffer.trim())event(buffer);
        if(!completed)throw Error("Stream ended without completion");
        return result;
    }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function runPlanRequest(fetcher,tokens,model,models,prompt){
    requirePlan(tokens);
    if(!models.some(m=>m.slug===model))throw Error("Model not in account catalog");
    const response=await fetcher(resource+"/responses",{method:"POST",headers:{Authorization:"Bearer "+tokens.access_token,"Content-Type":"application/json"},body:JSON.stringify({model,input:[{role:"user",content:prompt}],store:false,stream:true}),redirect:"error",signal:AbortSignal.timeout(120000)});
    if(!response.ok||!response.body||!response.headers.get("content-type")?.includes("text/event-stream")){await response.body?.cancel();throw Error("Plan inference refused (HTTP "+response.status+")");}
    return readCompletedResponse(response.body);
}
export function runSyntheticProbe(fetcher,tokens,model,models){return runPlanRequest(fetcher,tokens,model,models,"Say exactly: MafiKO connection test.");}
export async function revoke(fetcher,tokens,clientId){
    if(typeof tokens.refresh_token!=="string"||!tokens.refresh_token)return false;
    try{const r=await fetcher(issuer+"/api/accounts/oauth/revoke",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token:tokens.refresh_token,token_type_hint:"refresh_token",client_id:clientId}),redirect:"error",signal:AbortSignal.timeout(10000)});await r.body?.cancel();return r.status===200;}catch{return false;}
}
