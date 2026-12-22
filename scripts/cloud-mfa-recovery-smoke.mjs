import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {createLocalServer} from "./serve.mjs";
const config={url:"https://abcdefghijklmnopqrst.supabase.co",key:"sb_publishable_synthetic_recovery"};
const issuer=config.url+"/auth/v1",subject="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const main="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",backup="cccccccc-cccc-4ccc-8ccc-cccccccccccc",foreign="dddddddd-dddd-4ddd-8ddd-dddddddddddd",challenge="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const primary={id:main,status:"verified",factor_type:"totp",friendly_name:"Main phone"};
const seed="JBSWY3DPEHPK3PXP";
let factors=[{...primary}],clock=Date.now(),deletes=0,logoutCalls=0,enrollCalls=0,failDelete=false,failLogout=false,removeDuringProof=false,holdChallenge;
const tokens=aal=>({access_token:"e30."+Buffer.from(JSON.stringify({sub:subject,iss:issuer,aal,exp:Math.floor(clock/1000)+600})).toString("base64url")+".test",expires_in:600,token_type:"bearer",refresh_token:"private-refresh"});
async function mock(url,options){
    const path=new URL(url).pathname,input=options.body?JSON.parse(options.body):undefined;
    if(path==="/auth/v1/verify")return Response.json(tokens("aal1"));
    const claims=JSON.parse(Buffer.from(options.headers.Authorization.slice(7).split(".")[1],"base64url"));
    if(path==="/auth/v1/user")return Response.json({id:subject,email:"synthetic@example.test",email_confirmed_at:"2026-01-01",app_metadata:{provider:"email"},is_anonymous:false,factors});
    if(path==="/auth/v1/factors"){
        assert.equal(claims.aal,"aal2");assert.equal(input.factor_type,"totp");assert.equal(input.friendly_name,"Backup phone");enrollCalls++;
        factors.push({id:backup,status:"unverified",factor_type:"totp",friendly_name:input.friendly_name});
        return Response.json({id:backup,totp:{secret:seed}});
    }
    if(path==="/auth/v1/logout"){
        assert.equal(options.method,"POST");assert.equal(new URL(url).searchParams.get("scope"),"global");logoutCalls++;
        return new Response(null,{status:failLogout?503:204});
    }
    const match=/^\/auth\/v1\/factors\/([^/]+)(?:\/(challenge|verify))?$/.exec(path);
    if(!match)throw Error("Unexpected endpoint");
    const factor=factors.find(f=>f.id===match[1]);
    if(!factor)return Response.json({}, {status:404});
    if(match[2]==="challenge"){if(holdChallenge){const lock=holdChallenge;holdChallenge=undefined;lock.enter();await lock.wait;}return Response.json({id:challenge});}
    if(match[2]==="verify"){
        assert.equal(input.challenge_id,challenge);
        if(input.code!==(factor.id===main?"123456":"654321"))return Response.json({}, {status:400});
        factor.status="verified";
        if(removeDuringProof){factors=factors.filter(f=>f.id!==main);removeDuringProof=false;}
        return Response.json(tokens("aal2"));
    }
    if(options.method==="DELETE"){
        deletes++;assert.equal(claims.aal,"aal2");
        factors=factors.filter(f=>f.id!==factor.id);
        if(failDelete)throw Error("Connection lost after provider mutation");
        return Response.json({id:factor.id});
    }
    throw Error("Unexpected endpoint");
}
const dir=await mkdtemp(join(tmpdir(),"mafiko-cloud-recovery-"));
const server=createLocalServer({enableAccounts:true,accountOptions:{dir},cloudOptions:{config,fetcher:mock,now:()=>clock}});
server.listen(0,"127.0.0.1");await once(server,"listening");
const origin="http://127.0.0.1:"+server.address().port;
async function api(path,input,session,csrf=session?.csrf){
    const response=await fetch(origin+"/api/v1/account/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{Origin:origin,"Content-Type":"application/json"}:{}),...(session?{Cookie:session.cookie}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{})},...(input?{body:JSON.stringify(input)}:{})});
    const data=await response.json();
    return {status:response.status,data,session:{cookie:response.headers.getSetCookie()[0]?.split(";")[0],csrf:data.session?.csrf}};
}
const login=()=>api("cloud/email/verify",{email:"synthetic@example.test",code:"123456"});
const confirm=(session,factorId=main,code=factorId===main?"123456":"654321")=>api("cloud/mfa/confirm",{factorId,code},session);
const add=(session,code="123456")=>api("cloud/mfa/start",{name:"Backup phone",proofFactorId:main,code},session);
const remove=(session,factorId=main,proofFactorId=backup,code="654321")=>api("cloud/mfa/remove",{factorId,proofFactorId,code},session);
try{
    const pending=await login();assert.equal(pending.data.session.mfaRequired,true);
    for(const path of ["cloud/mfa/start","cloud/mfa/devices"])assert.equal((await api(path,{},pending.session)).status,403);
    assert.equal((await remove(pending.session)).status,403);
    const full=await confirm(pending.session);assert.equal(full.status,200);assert.equal(full.data.session.factors.length,1);
    assert.equal((await remove(full.session,main,main,"123456")).data.error,"MFA_LAST_FACTOR");
    assert.equal((await api("cloud/mfa/start",{name:"Backup phone"},full.session)).status,403);
    assert.equal((await add(full.session,"000000")).data.error,"MFA_INVALID");
    assert.equal(enrollCalls,0);assert.equal(deletes,0);
    const start=await add(full.session);assert.equal(start.status,200);
    assert.notEqual(start.session.cookie,full.session.cookie);
    assert.equal(start.data.enrollment.setupKey,seed);assert.equal(start.data.session.mfaSetupPending,true);
    assert.ok(!JSON.stringify(start.data).includes("private-refresh"));
    assert.equal((await api("status",undefined,full.session)).data.session.active,false);
    assert.equal((await remove(start.session)).data.error,"MFA_SETUP_IN_PROGRESS");
    assert.equal((await api("cloud/mfa/cancel",{},start.session)).status,200);assert.equal(deletes,1);
    clock+=61000;
    const second=await add(start.session);assert.equal(second.status,200);
    const enabled=await confirm(second.session,backup);assert.equal(enabled.status,200);assert.equal(enabled.data.session.factors.length,2);
    assert.equal(enabled.data.session.factors[1].label,"Backup phone");
    assert.ok(!JSON.stringify(enabled.data).includes(seed));
    const newLogin=await login();assert.equal(newLogin.data.session.factors.length,2);
    const recovered=await confirm(newLogin.session,backup);assert.equal(recovered.status,200);
    let release,entered;const reached=new Promise(r=>entered=r);
    holdChallenge={enter:entered,wait:new Promise(r=>release=r)};
    const concurrent=remove(recovered.session,main,backup,"000000");
    await reached;
    try{assert.equal((await api("cloud/mfa/devices",{},enabled.session)).status,429);}
    finally{release();}
    assert.equal((await concurrent).status,400);
    assert.equal((await remove(recovered.session,main,main,"123456")).data.error,"MFA_DISTINCT_FACTOR_REQUIRED");
    assert.equal((await remove(recovered.session,foreign,backup)).status,400);
    assert.equal((await remove(recovered.session,main,backup,"000000")).status,400);assert.equal(deletes,1);
    assert.equal((await api("cloud/mfa/remove",{factorId:main,proofFactorId:backup,code:"654321"},recovered.session,"bad")).status,403);
    // Fresh metadata must still contain both factors after proof (stale list).
    removeDuringProof=true;assert.equal((await remove(recovered.session)).status,409);assert.equal(deletes,1);
    factors.unshift({...primary});
    const removed=await remove(recovered.session);assert.equal(removed.status,200);assert.equal(removed.data.removed,true);assert.equal(removed.data.sessionsRevoked,true);assert.equal(logoutCalls,1);
    assert.equal(removed.data.session.active,false);assert.equal((await api("status",undefined,enabled.session)).data.session.active,false);
    const after=await login();assert.deepEqual(after.data.session.factors.map(f=>f.id),[backup]);
    assert.equal((await confirm(after.session,main)).status,400);
    assert.equal((await confirm(after.session,backup)).status,200);
    // Ambiguous deletion and logout failure are explicitly disclosed and close local sessions.
    clock+=61000;factors.unshift({...primary});
    const a=await confirm((await login()).session,backup);
    failDelete=true;const uncertain=await remove(a.session);assert.equal(uncertain.data.removed,false);assert.equal(uncertain.data.sessionsRevoked,false);assert.equal((await api("status",undefined,a.session)).data.session.active,false);failDelete=false;
    factors.unshift({...primary});const b=await confirm((await login()).session,backup);
    failLogout=true;const partial=await remove(b.session);assert.equal(partial.data.removed,true);assert.equal(partial.data.sessionsRevoked,false);assert.equal((await api("status",undefined,b.session)).data.session.active,false);
    console.log("Cloud MFA recovery smoke PASS: fresh proof, secondary enrollment, cancellation, backup sign-in, last-factor denial, stale list, CSRF, global signout and ambiguous failures.");
}finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
