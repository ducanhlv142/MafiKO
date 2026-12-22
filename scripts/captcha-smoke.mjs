import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {request} from "node:http";
import {captchaConfig,createCaptcha} from "../runtime/accounts/captcha.mjs";
import {createLocalServer} from "./serve.mjs";

const config={siteKey:"0xsyntheticLocalSiteKey",secret:"0xsyntheticLocalSecret",providerSiteKey:"0xsyntheticProviderSiteKey"};
const cloudConfig={url:"https://abcdefghijklmnopqrst.supabase.co",key:"sb_publishable_synthetic_key"};
const dir=await mkdtemp(join(tmpdir(),"mafiko-captcha-"));
const requests=[],cloudRequests=[];
const makeToken=(action,kind="valid",n="1")=>[action,kind,n].join(".");
const successful=(action,extras={})=>Response.json({success:true,hostname:"localhost",action,challenge_ts:new Date().toISOString(),...extras});
const verifier=async(url,options)=>{
    assert.equal(url,"https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.equal(options.method,"POST");assert.equal(options.redirect,"error");assert.equal(options.body.get("secret"),config.secret);
    assert.deepEqual([...options.body.keys()].sort(),["response","secret"]);
    const token=options.body.get("response");requests.push(token);
    const [action,kind]=token.split(".");
    if(kind==="offline")throw Error("Network unavailable");
    if(kind==="http")return new Response("unavailable",{status:503});
    if(kind==="malformed")return new Response("not-json");
    if(kind==="oversize")return new Response("x".repeat(17000));
    if(kind==="false")return successful(action,{success:false});
    if(kind==="host")return successful(action,{hostname:"attacker.example"});
    if(kind==="action")return successful("register");
    if(kind==="expired")return successful(action,{challenge_ts:new Date(Date.now()-310000).toISOString()});
    if(kind==="future")return successful(action,{challenge_ts:new Date(Date.now()+90000).toISOString()});
    return successful(action);
};
const cloudFetcher=async(url,options)=>{
    const path=new URL(url).pathname,body=JSON.parse(options.body??"null");cloudRequests.push({path,body});
    if(path.endsWith("/otp")){
        if(body.gotrue_meta_security?.captcha_token!=="provider.valid.1")return Response.json({error:"captcha_failed"},{status:400});
        return Response.json({});
    }
    if(path.endsWith("/verify"))return Response.json({access_token:"synthetic-token",token_type:"bearer",expires_in:60});
    if(path.endsWith("/user"))return Response.json({id:"12345678-1234-4234-8234-123456789abc",email:"captcha@example.test",email_confirmed_at:"2026-01-01",is_anonymous:false,app_metadata:{provider:"email"}});
    throw Error("Unexpected cloud path");
};
assert.equal(captchaConfig({}),undefined);
for(const env of [
    {MAFIKO_TURNSTILE_SITE_KEY:"0xsyntheticSiteKey"},
    {MAFIKO_TURNSTILE_SECRET_KEY:"0xsyntheticSecret"},
    {MAFIKO_SUPABASE_TURNSTILE_SITE_KEY:"0xsyntheticSiteKey"},
    {MAFIKO_TURNSTILE_SITE_KEY:"1x00000000000000000000AA",MAFIKO_TURNSTILE_SECRET_KEY:config.secret},
    {MAFIKO_TURNSTILE_SITE_KEY:config.siteKey,MAFIKO_TURNSTILE_SECRET_KEY:"1x0000000000000000000000000000000AA"}
])assert.throws(()=>captchaConfig(env));
assert.throws(()=>createLocalServer({enableAccounts:true,captchaOptions:{config}}));
let server;
async function start(options){server=createLocalServer(options);server.listen(0,"127.0.0.1");await once(server,"listening");}
async function stop(){if(server){await new Promise(r=>server.close(r));server=undefined;}}
let origin;
async function api(path,input,headers={}){
    const response=await fetch(origin+"/api/v1/account/"+path,{method:input===undefined?"GET":"POST",headers:{"X-MafiKO-Client":"1",...(input===undefined?{}:{Origin:origin,"Content-Type":"application/json"}),...headers},...(input===undefined?{}:{body:JSON.stringify(input)})});
    return {status:response.status,data:response.headers.get("content-type")?.startsWith("application/json")?await response.json():await response.text(),cookie:response.headers.get("set-cookie")};
}
function alias(path,headers={},method="GET"){
    return new Promise((resolve,reject)=>{
        const req=request({hostname:"127.0.0.1",port:server.address().port,path,method,headers:{Host:"localhost:"+server.address().port,...headers}},res=>{
            const parts=[];res.on("data",b=>parts.push(b));res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts).toString("utf8")}));
        });req.on("error",reject);req.end();
    });
}
const credentials={handle:"captcha-user",password:"synthetic passphrase for tests"};
try{
    await start({enableAccounts:true,accountOptions:{dir:join(dir,"off")}});origin="http://127.0.0.1:"+server.address().port;
    assert.deepEqual((await api("status")).data.captcha,{required:false,providerEmail:false});
    assert.equal((await api("register",credentials)).status,201);
    assert.equal((await alias("/captcha/login/local")).status,403);await stop();
    await start({enableAccounts:true,accountOptions:{dir:join(dir,"on")},cloudOptions:{config:cloudConfig,fetcher:cloudFetcher},captchaOptions:{config,fetcher:verifier}});
    origin="http://127.0.0.1:"+server.address().port;
    const status=await api("status");
    assert.deepEqual(status.data.captcha,{required:true,providerEmail:true});
    assert.ok(!JSON.stringify(status.data).includes(config.secret));
    const home=await fetch(origin+"/");
    assert.match(home.headers.get("content-security-policy"),/script-src 'self';/);
    assert.ok(home.headers.get("content-security-policy").includes("frame-src http://localhost:"+server.address().port+";"));
    assert.ok(!home.headers.get("content-security-policy").includes("challenges.cloudflare.com"));
    const widget=await alias("/captcha/login/local",{"Sec-Fetch-Dest":"iframe"});
    assert.equal(widget.status,200);assert.ok(widget.body.includes(config.siteKey));assert.ok(!widget.body.includes(config.secret)&&!widget.body.includes(config.providerSiteKey));
    assert.ok(widget.headers["content-security-policy"].includes("frame-ancestors "+origin+";"));
    assert.equal(widget.headers["x-frame-options"],undefined);assert.equal(widget.headers["cache-control"],"no-store");
    assert.equal((await alias("/captcha/email_send/provider",{"Sec-Fetch-Dest":"iframe"})).status,200);
    for(const path of ["/","/index.html","/api/v1/account/status","/dist-web/storage/backup.js","/sw.js","/captcha/login/provider","/captcha/login/local?secret=oops"])assert.equal((await alias(path)).status,404,path);
    assert.equal((await alias("/captcha/login/local",{"Sec-Fetch-Dest":"document"})).status,403);
    assert.equal((await alias("/captcha/login/local",{Origin:"https://evil.test"})).status,403);
    assert.equal((await alias("/captcha/login/local",{},"POST")).status,403);
    assert.equal((await fetch(origin+"/captcha/login/local")).status,404);
    for(const route of ["register","login","cloud/google","cloud/email/send","cloud/email/verify"]){
        const input=["register","login"].includes(route)?credentials:route.endsWith("google")?{}:route.endsWith("send")?{email:"captcha@example.test"}:{email:"captcha@example.test",code:"123456"};
        const denied=await api(route,input);assert.equal(denied.status,403);assert.equal(denied.data.error,"CAPTCHA_REQUIRED");assert.equal(denied.cookie,null);
    }
    assert.equal(requests.length,0);assert.equal(cloudRequests.length,0);
    for(const kind of ["false","host","action","expired","future","offline","http","malformed","oversize"]){
        const result=await api("login",{...credentials,captchaToken:makeToken("login",kind)});
        assert.equal(result.status,["offline","http","malformed","oversize"].includes(kind)?503:403,kind);
        assert.equal(result.cookie,null);
    }
    assert.equal((await api("register",{...credentials,captchaToken:" ",})).status,403);
    assert.equal((await api("register",{...credentials,captchaToken:"a".repeat(2049)})).status,403);
    const valid=makeToken("register"),registered=await api("register",{...credentials,captchaToken:valid});
    assert.equal(registered.status,201);assert.ok(registered.cookie);
    assert.equal((await api("register",{...credentials,captchaToken:valid})).status,403);
    const signedIn=await api("login",{...credentials,captchaToken:makeToken("login")});assert.equal(signedIn.status,200);
    assert.equal((await api("login",{...credentials,captchaToken:makeToken("login","valid","csrf")},{Origin:"https://evil.test"})).status,403);
    const google=await api("cloud/google",{captchaToken:makeToken("google")});assert.equal(google.status,200);assert.ok(google.data.authorizationUrl.includes("code_challenge="));
    const email="captcha@example.test";
    assert.equal((await api("cloud/email/send",{email,captchaToken:makeToken("email_send","valid","missing")})).status,403);
    const same=makeToken("email_send","valid","same");
    assert.equal((await api("cloud/email/send",{email,captchaToken:same,providerCaptchaToken:same})).status,403);
    assert.equal(cloudRequests.length,0);
    const badProvider=await api("cloud/email/send",{email,captchaToken:makeToken("email_send","valid","bad"),providerCaptchaToken:"provider.invalid.1"});
    assert.equal(badProvider.status,401);
    const sent=await api("cloud/email/send",{email,captchaToken:makeToken("email_send"),providerCaptchaToken:"provider.valid.1"});
    assert.equal(sent.status,200);
    assert.deepEqual(cloudRequests.at(-1).body,{email,create_user:true,gotrue_meta_security:{captcha_token:"provider.valid.1"}});
    assert.ok(!requests.includes("provider.valid.1"));
    assert.equal((await api("cloud/email/send",{email,captchaToken:makeToken("email_send","valid","replay"),providerCaptchaToken:"provider.valid.1"})).status,403);
    const verified=await api("cloud/email/verify",{email,code:"123456",captchaToken:makeToken("email_verify")});assert.equal(verified.status,200);
    assert.deepEqual(cloudRequests.find(r=>r.path.endsWith("/verify")).body,{email,token:"123456",type:"email"});
    assert.ok(!JSON.stringify([registered.data,signedIn.data,verified.data]).includes(config.secret));
    // Direct service rate limit and bounded parallel network work.
    const clock=Date.now();let resolvers=[];
    const limiter=createCaptcha({config,now:()=>clock,fetcher:()=>new Promise(resolve=>resolvers.push(resolve))});
    const a=limiter.verify("login.valid.parallelA","login"),b=limiter.verify("login.valid.parallelB","login");
    await assert.rejects(()=>limiter.verify("login.valid.parallelC","login"),{code:"TRY_LATER"});
    resolvers.forEach(resolve=>resolve(successful("login")));await Promise.all([a,b]);
    const rate=createCaptcha({config,now:()=>clock,fetcher:async()=>successful("login",{challenge_ts:new Date(clock).toISOString()})});
    for(let i=0;i<30;i++)await rate.verify("rate.valid."+i,"login");
    await assert.rejects(()=>rate.verify("rate.valid.30","login"),{code:"TRY_LATER"});
    console.log("CAPTCHA smoke PASS: opt-in/fail-closed config, localhost isolation and CSP, direct API denial, replay, expiry, hostname/action binding, malformed/upstream failures, rate/concurrency, independent Supabase token forwarding (mock only).");
}finally{await stop();await rm(dir,{recursive:true,force:true});}
