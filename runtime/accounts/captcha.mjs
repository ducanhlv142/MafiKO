import {createHash,randomBytes} from "node:crypto";
import {AccountError} from "./identity-store.mjs";

const SITEVERIFY="https://challenges.cloudflare.com/turnstile/v0/siteverify";
const CHALLENGES="https://challenges.cloudflare.com";
const actions=Object.freeze(["login","register","google","email_send","email_verify"]);
const keyValid=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{10,128}$/.test(value)&&!/^\dx0{10,}[A-Z]+$/.test(value);
export const validCaptchaToken=value=>typeof value==="string"&&value.length>=1&&value.length<=2048&&/^[A-Za-z0-9._~-]+$/.test(value);

// Deliberate opt-in: never require network access for default offline sign-in.
// If ANY setting is supplied, incomplete or known public test keys fail startup.
export function captchaConfig(env=process.env){
    const siteKey=env.MAFIKO_TURNSTILE_SITE_KEY,secret=env.MAFIKO_TURNSTILE_SECRET_KEY,providerSiteKey=env.MAFIKO_SUPABASE_TURNSTILE_SITE_KEY;
    if(siteKey===undefined&&secret===undefined&&providerSiteKey===undefined)return undefined;
    if(!keyValid(siteKey)||!keyValid(secret)||(providerSiteKey!==undefined&&!keyValid(providerSiteKey)))
        throw Error("Invalid Turnstile configuration (both real site and secret keys required)");
    return Object.freeze({siteKey,secret,...(providerSiteKey?{providerSiteKey}:{})});
}
export function createCaptcha({config,fetcher=fetch,now=Date.now}){
    const checked=captchaConfig({MAFIKO_TURNSTILE_SITE_KEY:config.siteKey,MAFIKO_TURNSTILE_SECRET_KEY:config.secret,MAFIKO_SUPABASE_TURNSTILE_SITE_KEY:config.providerSiteKey});
    const {siteKey,secret,providerSiteKey}=checked;
    let attempts=[],inFlight=0;
    const used=new Map();
    const fail=()=>new AccountError(403,"CAPTCHA_FAILED");
    function consume(token){
        if(!validCaptchaToken(token))throw new AccountError(403,"CAPTCHA_REQUIRED");
        const time=now(),hash=createHash("sha256").update(token).digest("hex");
        for(const [digest,expiry] of used)if(expiry<=time)used.delete(digest);
        if(used.has(hash))throw fail();
        if(used.size>=320)throw new AccountError(429,"TRY_LATER");
        used.set(hash,time+300000);
    }
    async function verify(token,action){
        if(!actions.includes(action))throw fail();
        if(!validCaptchaToken(token))throw new AccountError(403,"CAPTCHA_REQUIRED");
        const time=now();attempts=attempts.filter(t=>t>time-60000);
        if(attempts.length>=30||inFlight>=2)throw new AccountError(429,"TRY_LATER");
        consume(token);attempts.push(time);inFlight++;
        try{
            let response,result;
            try{
                response=await fetcher(SITEVERIFY,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({secret,response:token}),redirect:"error",signal:AbortSignal.timeout(8000)});
                if(!response.ok){await response.body?.cancel();throw Error("Verification HTTP failure");}
                const reader=response.body?.getReader();if(!reader)throw Error("Missing response");
                const decoder=new TextDecoder("utf-8",{fatal:true});let bytes=0,raw="";
                try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>16384){await reader.cancel();throw Error("Response too large");}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();}
                finally{reader.releaseLock();}
                result=JSON.parse(raw);
            }catch{throw new AccountError(503,"CAPTCHA_UNAVAILABLE");}
            const ts=typeof result?.challenge_ts==="string"?Date.parse(result.challenge_ts):NaN,current=now();
            if(result?.success!==true||result.hostname!=="localhost"||result.action!==action||!Number.isFinite(ts)||ts>current+30000||current-ts>300000)throw fail();
        }finally{inFlight--;}
    }
    return Object.freeze({
        status:()=>({required:true,providerEmail:!!providerSiteKey}),
        verify,
        // A SECOND, unredeemed token is passed to Supabase only on OTP send.
        // We never redeem this token at Siteverify: Supabase owns that verification.
        providerToken(token,localToken){
            if(!providerSiteKey){if(token!==undefined)throw new AccountError(400,"INVALID_INPUT");return undefined;}
            if(token===localToken)throw fail();
            consume(token);return token;
        },
        widget(action,kind){
            if(!actions.includes(action)||!["local","provider"].includes(kind)||kind==="provider"&&(action!=="email_send"||!providerSiteKey))return undefined;
            return {siteKey:kind==="provider"?providerSiteKey:siteKey,action:kind==="provider"?"email_send_provider":action};
        }
    });
}

// Only the literal localhost alias exposes this isolated, non-financial document.
// No app scripts, storage, account credentials, cookies or query inputs are used.
export function serveCaptchaWidget(req,res,canonical,captcha){
    if(req.headers.host!=="localhost:"+req.socket.localPort)return false;
    if(!captcha||!["127.0.0.1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress)||req.method!=="GET"||
        (req.headers["sec-fetch-dest"]&&req.headers["sec-fetch-dest"]!=="iframe")||
        (req.headers.origin&&req.headers.origin!=="http://"+canonical)){
        res.writeHead(403).end("Forbidden");return true;
    }
    const path=/^\/captcha\/(login|register|google|email_send|email_verify)\/(local|provider)$/.exec(req.url??"");
    const widget=path&&captcha.widget(path[1],path[2]);
    if(!widget){res.writeHead(404).end("Not found");return true;}
    const nonce=randomBytes(18).toString("base64"),parent="http://"+canonical;
    res.removeHeader("X-Frame-Options");
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store",
        "Referrer-Policy":"no-referrer",
        "Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}' ${CHALLENGES}; frame-src ${CHALLENGES}; connect-src ${CHALLENGES}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors ${parent}; object-src 'none'`});
    // All interpolated values are from validated configuration or fixed path/port enums.
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MafiKO anti-bot challenge</title><style>body{margin:0;padding:4px;font:14px sans-serif;color:#334155}#widget{max-width:100%}</style><div id="widget" aria-label="Anti-bot verification"></div><script nonce="${nonce}">
    const send=(token,error)=>window.parent.postMessage({type:"mafiko-captcha-v1",action:${JSON.stringify(path[1])},kind:${JSON.stringify(path[2])},token,error},${JSON.stringify(parent)});
    window.mafikoTurnstileReady=()=>{try{turnstile.render("#widget",{sitekey:${JSON.stringify(widget.siteKey)},action:${JSON.stringify(widget.action)},size:"flexible",theme:"auto",callback:token=>send(token), "error-callback":()=>send(undefined,"CAPTCHA_UNAVAILABLE"),"expired-callback":()=>send(undefined,"CAPTCHA_FAILED"),"timeout-callback":()=>send(undefined,"CAPTCHA_FAILED")});}catch{send(undefined,"CAPTCHA_UNAVAILABLE");}};
    </script><script nonce="${nonce}" src="${CHALLENGES}/turnstile/v0/api.js?render=explicit&amp;onload=mafikoTurnstileReady" async defer></script></html>`);
    return true;
}
