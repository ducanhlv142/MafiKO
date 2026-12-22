import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {request} from "node:http";
import {createLocalServer} from "./serve.mjs";
const config={url:"https://abcdefghijklmnopqrst.supabase.co",key:"sb_publishable_synthetic_mock"};
const issuer=config.url+"/auth/v1",subject="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",factor="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",challenge="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const secret="JBSWY3DPEHPK3PXP";
let factors=[],nextAal="aal2",nextSubject=subject,restCalls=0,provider="email";
const jwt=(aal,sub=subject)=>"e30."+Buffer.from(JSON.stringify({sub,iss:issuer,aal,exp:Math.floor(Date.now()/1000)+600})).toString("base64url")+".test";
const tokens=(aal,sub=subject)=>({access_token:jwt(aal,sub),expires_in:600,token_type:"bearer",refresh_token:"not-returned"});
async function mock(url,options){
    const path=new URL(url).pathname,input=options.body?JSON.parse(options.body):undefined;
    if(path=== "/auth/v1/verify"){provider="email";return Response.json(tokens("aal1"));}
    if(path==="/auth/v1/token"){provider="google";return Response.json(tokens("aal1"));}
    const access=options.headers.Authorization?.slice(7);
    assert.ok(access);
    const claims=JSON.parse(Buffer.from(access.split(".")[1],"base64url"));
    if(path==="/auth/v1/user")return Response.json({id:claims.sub,email:"synthetic@example.test",email_confirmed_at:"2026-01-01",app_metadata:{provider},is_anonymous:false,factors});
    if(path==="/auth/v1/factors"){
        assert.equal(input.factor_type,"totp");factors=[{id:factor,status:"unverified",factor_type:"totp"}];return Response.json({id:factor,totp:{secret}});
    }
    if(path==="/auth/v1/factors/"+factor&&options.method==="DELETE"){assert.equal(factors[0].status,"unverified");factors=[];return Response.json({id:factor});}
    if(path==="/auth/v1/factors/"+factor+"/challenge")return Response.json({id:challenge});
    if(path==="/auth/v1/factors/"+factor+"/verify"){
        assert.equal(input.challenge_id,challenge);
        if(input.code!=="123456")return Response.json({}, {status:400});
        factors[0].status="verified";return Response.json(tokens(nextAal,nextSubject));
    }
    if(path==="/rest/v1/mafiko_ledgers"){restCalls++;assert.equal(claims.aal,"aal2");return Response.json([]);}
    throw Error("Unexpected endpoint");
}
const dir=await mkdtemp(join(tmpdir(),"mafiko-cloud-mfa-"));
const server=createLocalServer({enableAccounts:true,accountOptions:{dir},enableLedger:true,ledgerOptions:{dir:join(dir,"finance")},cloudOptions:{config,fetcher:mock}});
server.listen(0,"127.0.0.1");await once(server,"listening");
const origin="http://127.0.0.1:"+server.address().port;
async function api(path,input,session,csrf=session?.csrf){
    const response=await fetch(origin+"/api/v1/account/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{Origin:origin,"Content-Type":"application/json"}:{}),...(session?{Cookie:session.cookie}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{})},...(input?{body:JSON.stringify(input)}:{})});
    const data=await response.json();return {status:response.status,data,session:{cookie:response.headers.getSetCookie()[0]?.split(";")[0],csrf:data.session?.csrf}};
}
const login=()=>api("cloud/email/verify",{email:"synthetic@example.test",code:"123456"});
const confirm=(session,code="123456",factorId=factor)=>api("cloud/mfa/confirm",{factorId,code},session);
try{
    const first=await login(),old=await login();assert.equal(first.data.session.active,true);
    assert.equal((await api("cloud/mfa/start",{},first.session,"bad")).status,403);
    const setup=await api("cloud/mfa/start",{},first.session);assert.equal(setup.data.enrollment.setupKey,secret);
    assert.equal((await api("cloud/mfa/start",{},first.session)).status,409);
    assert.equal((await api("cloud/mfa/cancel",{},first.session)).status,200);
    assert.equal(factors.length,0);
    assert.equal((await api("cloud/mfa/start",{},first.session)).status,200);
    assert.equal((await confirm(first.session,"000000")).status,400);
    const enabled=await confirm(first.session);assert.equal(enabled.status,200);assert.equal(enabled.data.session.user.mfaEnabled,true);
    assert.notEqual(enabled.session.cookie,first.session.cookie);assert.equal((await api("status",undefined,old.session)).data.session.active,false);
    assert.ok(!JSON.stringify(enabled.data).includes(secret));assert.ok(!JSON.stringify(enabled.data).includes("not-returned"));
    const pending=await login();assert.equal(pending.data.session.active,false);assert.equal(pending.data.session.mfaRequired,true);assert.equal(pending.data.session.factors[0].id,factor);
    for(const route of ["ledger/read","cloud/probe","cloud/sync/base","cloud/sync/read","sessions","cloud/mfa/start"])assert.equal((await api(route,{},pending.session)).status,403,route);
    assert.equal(restCalls,0);
    assert.equal((await confirm(pending.session,"123456","dddddddd-dddd-4ddd-8ddd-dddddddddddd")).status,400);
    assert.equal((await api("cloud/mfa/confirm",{factorId:factor,code:"123456"},pending.session,"wrong")).status,403);
    assert.equal((await confirm(pending.session,"000000")).status,400);
    nextAal="aal1";assert.equal((await confirm(pending.session)).status,401);nextAal="aal2";
    nextSubject="dddddddd-dddd-4ddd-8ddd-dddddddddddd";assert.equal((await confirm(pending.session)).status,401);nextSubject=subject;
    const full=await confirm(pending.session);assert.equal(full.data.session.active,true);
    assert.equal((await api("ledger/status",{},full.session)).status,200);
    assert.equal((await api("cloud/probe",{},full.session)).status,200);assert.equal(restCalls,1);
    assert.equal((await api("cloud/probe",{},pending.session)).status,401);
    // A factor enrolled on another device must also revoke AAL1 finance access.
    factors=[];const stale=await login();factors=[{id:factor,factor_type:"totp",status:"verified"}];
    assert.equal((await api("ledger/status",{},stale.session)).status,401);
    assert.equal((await api("status",undefined,stale.session)).data.session.active,false);
    const google=await api("cloud/google",{});
    const flow=google.session.cookie;
    const callbackUrl=new URL(new URL(google.data.authorizationUrl).searchParams.get("redirect_to"));
    callbackUrl.searchParams.set("code","synthetic-google-code");
    const googleReceipt=await new Promise((resolve,reject)=>{
        const req=request(callbackUrl,{headers:{Cookie:flow,"Sec-Fetch-Site":"cross-site","Sec-Fetch-Mode":"navigate","Sec-Fetch-Dest":"document"}},response=>{
            assert.equal(response.statusCode,303);assert.equal(response.headers["set-cookie"],undefined);
            const ready=new URL(response.headers.location,origin);assert.equal(ready.searchParams.get("account"),"ready");
            response.resume();response.on("end",()=>resolve(ready.searchParams.get("receipt")));
        });req.on("error",reject);req.end();
    });
    const googleComplete=await api("cloud/google/complete",{receipt:googleReceipt},{cookie:flow});
    assert.equal(googleComplete.status,200);
    const googleCookie=googleComplete.session.cookie;
    const googlePending=await api("status",undefined,{cookie:googleCookie});
    assert.equal(googlePending.data.session.mfaRequired,true);
    const googleFull=await confirm({cookie:googleCookie,csrf:googlePending.data.session.csrf});
    assert.equal(googleFull.data.session.user.provider,"google");assert.equal(googleFull.data.session.active,true);
    const cancel=await login();assert.equal((await api("logout",{},cancel.session)).status,200);
    assert.equal((await confirm(cancel.session)).status,401);
    console.log("Cloud MFA smoke PASS: setup, cancel, provider AAL2, CSRF, pending isolation, session rotation, stale AAL1, no token exposure");
}finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
