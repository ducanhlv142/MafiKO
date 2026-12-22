import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {request} from "node:http";
import {createLocalServer} from "./serve.mjs";
import {createAccountService,AccountError} from "../runtime/accounts/account-service.mjs";
import {cloudConfig,createCloudAuth} from "../runtime/accounts/cloud-auth.mjs";
const config={url:"https://abcdefghijklmnopqrst.supabase.co",key:"sb_publishable_synthetic_mock"};
const id="12345678-1234-4234-8234-123456789abc";
let challenge,provider="google",confirmed=true,calls=0,wrongOwner=false,wrongUser=false,restCalls=0;
let holdExchange;
const otherId="87654321-4321-4321-8321-cba987654321";
const mock=async(url,options)=>{
    if(url.startsWith(config.url+"/rest/v1/")){
        restCalls++;const u=new URL(url);
        assert.equal(u.searchParams.get("select"),"owner_id,revision,digest,updated_at");
        assert.equal(u.searchParams.get("owner_id"),"eq."+id);
        assert.equal(options.headers.Authorization,"Bearer synthetic-access");
        assert.equal(options.body,undefined);
        return Response.json([{owner_id:wrongOwner?otherId:id,revision:3,digest:"a".repeat(64),updated_at:"2026-12-16T08:00:00Z"}]);
    }
    assert.ok(url.startsWith(config.url+"/auth/v1/"));
    assert.equal(options.redirect,"error");assert.equal(options.headers.apikey,config.key);
    const data=options.body?JSON.parse(options.body):undefined;
    if(url.endsWith("/token?grant_type=pkce")){
        assert.equal(data.auth_code,"synthetic-code");
        assert.equal(createHash("sha256").update(data.code_verifier).digest("base64url"),challenge);
        calls++;provider="google";
        if(holdExchange){const wait=holdExchange;holdExchange=undefined;wait.signal=options.signal;wait.enter();await wait.release;}
    }else if(url.endsWith("/otp")){assert.deepEqual(data,{email:"user@example.test",create_user:true});return Response.json({});}
    else if(url.endsWith("/verify")){assert.equal(data.type,"email");if(data.token!=="123456")return Response.json({}, {status:400});provider="email";}
    else if(url.endsWith("/user")){assert.equal(options.headers.Authorization,"Bearer synthetic-access");return Response.json({id:wrongUser?otherId:id,email:"user@example.test",email_confirmed_at:confirmed?"2026-01-01":null,is_anonymous:false,app_metadata:{provider},created_at:"2026-01-01"});}
    else throw Error("Unexpected URL");
    return Response.json({access_token:"synthetic-access",refresh_token:"synthetic-refresh",token_type:"bearer",expires_in:600,user:{id:"untrusted"}});
};
assert.equal(cloudConfig({}),undefined);
for(const env of [{MAFIKO_SUPABASE_URL:"https://evil.test",MAFIKO_SUPABASE_PUBLISHABLE_KEY:config.key},{MAFIKO_SUPABASE_URL:config.url,MAFIKO_SUPABASE_PUBLISHABLE_KEY:"sb_secret_notallowed"}])assert.throws(()=>cloudConfig(env));
const dir=await mkdtemp(join(tmpdir(),"mafiko-cloud-auth-"));
const server=createLocalServer({enableAccounts:true,accountOptions:{dir},cloudOptions:{config,fetcher:mock}});
server.listen(0,"127.0.0.1");await once(server,"listening");
const origin="http://127.0.0.1:"+server.address().port;
async function api(path,{input,cookie,csrf,headers={}}={}){
    const r=await fetch(origin+"/api/v1/account/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{Origin:origin,"Content-Type":"application/json"}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{}),...headers},...(input?{body:JSON.stringify(input)}:{})});
    const text=await r.text();return {status:r.status,data:r.headers.get("content-type")?.startsWith("application/json")?JSON.parse(text):undefined,cookies:r.headers.getSetCookie()};
}
const cookieOf=r=>r.cookies[0].split(";")[0];
// Undici fetch sets Sec-Fetch-Mode=cors even when given a navigate header.
// Use raw HTTP to exercise the exact top-level navigation contract.
const callback=(url,cookie,extra={})=>new Promise((resolve,reject)=>{
    const req=request(url,{headers:{"Sec-Fetch-Site":"cross-site","Sec-Fetch-Mode":"navigate","Sec-Fetch-Dest":"document",...(cookie?{Cookie:cookie}:{}),...extra}},res=>{
        res.resume();res.on("end",()=>resolve({status:res.statusCode,headers:{get:key=>res.headers[key],getSetCookie:()=>res.headers["set-cookie"]??[]}}));
    });req.on("error",reject);req.end();
});
try{
    assert.deepEqual((await api("status")).data.providers,{local:true,google:true,email:true});
    assert.equal((await api("cloud/google",{input:{},headers:{Origin:"https://evil.test"}})).status,403);
    assert.equal((await api("cloud/google",{input:{redirect:"https://evil.test"}})).status,400);
    const started=await api("cloud/google",{input:{}});
    assert.equal(started.status,200);assert.match(started.cookies[0],/HttpOnly; SameSite=Lax/);
    const auth=new URL(started.data.authorizationUrl);assert.equal(auth.origin,config.url);assert.equal(auth.pathname,"/auth/v1/authorize");assert.equal(auth.searchParams.get("provider"),"google");assert.equal(auth.searchParams.get("code_challenge_method"),"s256");challenge=auth.searchParams.get("code_challenge");
    const target=new URL(auth.searchParams.get("redirect_to"));assert.equal(target.origin,origin);target.searchParams.set("code","synthetic-code");
    const flowCookie=cookieOf(started);
    assert.equal((await callback(target)).headers.get("location"),"/index.html?account=failed");
    const wrong=new URL(target);wrong.searchParams.set("flow","wrong");
    assert.equal((await callback(wrong,flowCookie)).headers.get("location"),"/index.html?account=failed");
    assert.equal((await callback(target,flowCookie,{"Sec-Fetch-Mode":"cors","Sec-Fetch-Dest":"empty"})).status,403);
    assert.equal(calls,0);
    const done=await callback(target,flowCookie);assert.equal(done.status,303);
    const ready=new URL(done.headers.get("location"),origin),receipt=ready.searchParams.get("receipt");
    assert.equal(ready.pathname,"/index.html");assert.equal(ready.searchParams.get("account"),"ready");assert.match(receipt,/^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(done.headers.getSetCookie(),[]); // Cross-site callback must not set the account cookie.
    assert.equal((await api("status",{cookie:flowCookie})).data.session.active,false);
    assert.equal((await api("cloud/google/complete",{input:{receipt}})).status,401);
    assert.equal((await api("cloud/google/complete",{cookie:flowCookie,input:{receipt:"x".repeat(43)}})).status,401);
    assert.equal((await api("cloud/google/complete",{cookie:flowCookie,input:{receipt},headers:{Origin:"https://evil.test"}})).status,403);
    const complete=await api("cloud/google/complete",{cookie:flowCookie,input:{receipt}});
    assert.equal(complete.status,200);
    assert.match(complete.cookies[0],/HttpOnly; SameSite=Strict/);
    assert.match(complete.cookies[1],/Max-Age=0$/);
    const account=cookieOf(complete);
    assert.equal((await api("cloud/google/complete",{cookie:flowCookie,input:{receipt}})).status,401);
    const session=(await api("status",{cookie:account})).data.session;
    assert.equal(session.user.id,id);assert.equal(session.user.issuer,config.url+"/auth/v1");assert.equal(session.user.provider,"google");assert.ok(session.expiresAt<=Date.now()+600000);
    assert.ok(!JSON.stringify(session).includes("synthetic-access"));
    const replay=await callback(target,flowCookie);assert.equal(replay.headers.get("location"),"/index.html?account=failed");assert.deepEqual(replay.headers.getSetCookie(),[]);assert.equal(calls,1);
    assert.equal((await api("cloud/email/send",{cookie:account,input:{email:"user@example.test"}})).status,409);
    assert.equal((await api("cloud/probe",{input:{}})).status,401);
    assert.equal((await api("cloud/probe",{cookie:account,csrf:"bad",input:{}})).status,403);
    assert.equal((await api("cloud/probe",{cookie:account,csrf:session.csrf,input:{owner:otherId}})).status,409);
    assert.equal(restCalls,0);
    const probe=await api("cloud/probe",{cookie:account,csrf:session.csrf,input:{}});
    assert.equal(probe.status,200);assert.equal(probe.data.storage.revision,3);assert.equal(restCalls,1);
    assert.ok(!JSON.stringify(probe.data).includes("synthetic-access"));assert.equal(probe.data.storage.owner_id,undefined);
    assert.equal((await api("logout",{cookie:account,csrf:session.csrf,input:{}})).status,200);
    assert.equal((await api("cloud/probe",{cookie:account,csrf:session.csrf,input:{}})).status,401);assert.equal(restCalls,1);
    assert.equal((await api("cloud/email/send",{input:{email:"invalid"}})).status,400);
    assert.equal((await api("cloud/email/send",{input:{email:"user@example.test"}})).status,200);
    assert.equal((await api("cloud/email/verify",{input:{email:"user@example.test",code:"wrong"}})).status,400);
    assert.equal((await api("cloud/email/verify",{input:{email:"user@example.test",code:"000000"}})).status,401);
    confirmed=false;assert.equal((await api("cloud/email/verify",{input:{email:"user@example.test",code:"123456"}})).status,401);confirmed=true;
    const email=await api("cloud/email/verify",{input:{email:"user@example.test",code:"123456"}});
    assert.equal(email.status,200);assert.equal(email.data.session.user.id,id);assert.equal(email.data.session.user.provider,"email");
    assert.ok(!JSON.stringify(email.data).includes("synthetic-refresh"));
    const status=await api("status",{cookie:cookieOf(email)});assert.equal(status.data.ledgerMode,"browser-independent-of-account");
    assert.equal((await api("status")).data.session.active,false);
    wrongOwner=true;
    assert.equal((await api("cloud/probe",{cookie:cookieOf(email),csrf:email.data.session.csrf,input:{}})).status,401);
    assert.equal((await api("status",{cookie:cookieOf(email)})).data.session.active,false);wrongOwner=false;
    const again=await api("cloud/email/verify",{input:{email:"user@example.test",code:"123456"}});
    wrongUser=true;const before=restCalls;
    assert.equal((await api("cloud/probe",{cookie:cookieOf(again),csrf:again.data.session.csrf,input:{}})).status,401);
    assert.equal(restCalls,before);wrongUser=false;
    // An older exchanging callback cannot overwrite a newly started flow.
    const startFlow=async(cookie)=>{const start=await api("cloud/google",{input:{},cookie});
        assert.equal(start.status,200);const url=new URL(start.data.authorizationUrl);challenge=url.searchParams.get("code_challenge");
        const target=new URL(url.searchParams.get("redirect_to"));target.searchParams.set("code","synthetic-code");
        return {cookie:cookieOf(start),target};};
    const aFlow=await startFlow();
    let entered,release;
    const inExchange=new Promise(r=>entered=r),blocked=new Promise(r=>release=r);
    const held={enter:entered,release:blocked};holdExchange=held;
    const old=callback(aFlow.target,aFlow.cookie);await inExchange;
    const newFlow=await startFlow(aFlow.cookie);
    assert.equal(held.signal.aborted,true);
    release();const stale=await old;
    assert.equal(stale.headers.get("location"),"/index.html?account=failed");
    assert.deepEqual(stale.headers.getSetCookie(),[]);
    const next=await callback(newFlow.target,newFlow.cookie);
    const nextReceipt=new URL(next.headers.get("location"),origin).searchParams.get("receipt");
    assert.ok(nextReceipt);
    // A different active account must not be silently replaced. Replay and
    // mismatched receipts do not clear cookies or expose the staged bearer.
    const local=await api("register",{input:{handle:"oauth-race-local",password:"synthetic secure local password"}});
    const localCookie=cookieOf(local),localCsrf=local.data.session.csrf;
    const denied=await api("cloud/google/complete",{cookie:localCookie+"; "+newFlow.cookie,input:{receipt:nextReceipt}});
    assert.equal(denied.status,409);assert.deepEqual(denied.cookies,[]);
    assert.equal((await api("status",{cookie:localCookie})).data.session.user.provider,"local");
    // Explicit logout also cancels the staged flow, so a stale ready page
    // cannot silently restore a session afterwards.
    const loggedOut=await api("logout",{cookie:localCookie+"; "+newFlow.cookie,csrf:localCsrf,input:{}});
    assert.equal(loggedOut.status,200);
    assert.equal((await api("cloud/google/complete",{cookie:newFlow.cookie,input:{receipt:nextReceipt}})).status,401);
    // Valid credentials in another sign-in method cancel an already staged flow.
    const finalFlow=await startFlow(),finalReady=await callback(finalFlow.target,finalFlow.cookie);
    const finalReceipt=new URL(finalReady.headers.get("location"),origin).searchParams.get("receipt");
    assert.ok(finalReceipt);
    const replaced=await api("login",{cookie:finalFlow.cookie,input:{handle:"oauth-race-local",password:"synthetic secure local password"}});
    assert.equal(replaced.status,200);
    assert.equal((await api("cloud/google/complete",{cookie:finalFlow.cookie,input:{receipt:finalReceipt}})).status,401);
    // Independent in-memory credentials; revoked operations cannot return stale data.
    let time=0;const svc=createAccountService({dir:join(dir,"scope"),now:()=>time});
    const verified=(subject,accessToken)=>({user:{id:subject,issuer:config.url+"/auth/v1",handle:"synthetic",provider:"email",createdAt:0},accessToken,lifetime:600000});
    try{
        const a=svc.acceptVerified(verified(id,"token-a")),b=svc.acceptVerified(verified(otherId,"token-b"));
        assert.equal(await svc.withCloudAccess(a.id,a.session.csrf,async x=>x.accessToken==="token-a"&&x.subject===id),true);
        assert.equal(await svc.withCloudAccess(b.id,b.session.csrf,async x=>x.accessToken==="token-b"&&x.subject===otherId),true);
        await assert.rejects(svc.withCloudAccess(a.id,b.session.csrf,async()=>true),{code:"CSRF_INVALID"});
        let release,signal;const pending=svc.withCloudAccess(a.id,a.session.csrf,async x=>{signal=x.signal;await new Promise(r=>release=r);return "stale";});
        await assert.rejects(svc.withCloudAccess(a.id,a.session.csrf,async()=>true),{code:"TRY_LATER"});
        svc.logout(a.id,a.session.csrf);assert.equal(signal.aborted,true);release();
        await assert.rejects(pending,{code:"ACCOUNT_REQUIRED"});
        assert.equal(svc.status(b.id).active,true);
        time=600001;await assert.rejects(svc.withCloudAccess(b.id,b.session.csrf,async()=>true),{code:"ACCOUNT_REQUIRED"});
        const local=await svc.register({handle:"localuser",password:"synthetic local password"});
        await assert.rejects(svc.withCloudAccess(local.id,local.session.csrf,async()=>true),{code:"CLOUD_REAUTH_REQUIRED"});
    }finally{await svc.close();}
    let now=0;const expired=createCloudAuth({config,fetcher:mock,now:()=>now});
    const a=expired.startGoogle("127.0.0.1:8000"),url=new URL(new URL(a.url).searchParams.get("redirect_to"));url.searchParams.set("code","synthetic-code");now=600001;
    await assert.rejects(expired.finishGoogle(a.id,url.searchParams,"127.0.0.1:8000"),{code:"CLOUD_AUTH_FAILED"});
    // A staged receipt expires and cannot be used after restart/cancel.
    now=0;const staged=expired.startGoogle("127.0.0.1:8000");const authorize=new URL(staged.url);challenge=authorize.searchParams.get("code_challenge");
    const stagedTarget=new URL(authorize.searchParams.get("redirect_to"));stagedTarget.searchParams.set("code","synthetic-code");
    const readyReceipt=await expired.finishGoogle(staged.id,stagedTarget.searchParams,"127.0.0.1:8000");
    now=120001;assert.throws(()=>expired.completeGoogle(staged.id,readyReceipt.receipt,"127.0.0.1:8000"),{code:"CLOUD_AUTH_FAILED"});
    expired.close();
    console.log("Cloud auth smoke PASS: project allowlist, PKCE, flow binding, one-time callback/receipt, superseded exchange abort, active identity guard, expiry, isolation and no tokens exposed (mock only).");
}finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
