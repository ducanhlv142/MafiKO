import assert from "node:assert/strict";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {createLocalServer} from "./serve.mjs";
import {createAccountService} from "../runtime/accounts/account-service.mjs";
const dir=await mkdtemp(join(tmpdir(),"mafiko-account-test-"));
const password="synthetic password 123",otherPassword="another synthetic password 456";
let server,disabled;
async function start(enableAccounts=true){
    const s=createLocalServer({enableAccounts,accountOptions:{dir}});
    s.listen(0,"127.0.0.1");await once(s,"listening");return s;
}
const base=s=>"http://127.0.0.1:"+s.address().port;
async function request(s,path,{input,cookie,csrf,headers={}}={}){
    const origin=base(s),r=await fetch(origin+"/api/v1/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{Origin:origin,"Content-Type":"application/json"}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{}),...headers},...(input?{body:JSON.stringify(input)}:{})});
    const text=await r.text();return {status:r.status,headers:r.headers,body:r.headers.get("content-type")?.startsWith("application/json")?JSON.parse(text):undefined,cookie:r.headers.get("set-cookie")?.split(";")[0]};
}
const auth=(s,action,handle,password,cookie)=>request(s,"account/"+action,{input:{handle,password},cookie});
try{
    server=await start();disabled=await start(false);
    assert.equal((await request(disabled,"account/status")).status,404);
    assert.equal((await request(server,"account/status")).body.session.active,false);
    assert.equal((await request(server,"account/register",{input:{handle:"alice",password},headers:{Origin:"https://example.test"}})).status,403);
    assert.equal((await auth(server,"register","bad name",password)).status,400);
    assert.equal((await auth(server,"register","alice","short")).status,400);
    const a=await auth(server,"register","Alice",password);
    assert.equal(a.status,201);assert.equal(a.body.session.user.handle,"alice");
    assert.match(a.body.session.user.id,/^[a-f0-9-]{36}$/);assert.match(a.headers.get("set-cookie"),/Path=\/api\/v1\/account; HttpOnly; SameSite=Strict/);
    assert.equal(a.headers.get("cache-control"),"no-store");
    assert.ok(!JSON.stringify(a.body).includes(a.cookie.split("=")[1]));
    assert.equal((await auth(server,"register","ALICE",password)).status,409);
    assert.equal((await auth(server,"login","alice",otherPassword)).body.error,"LOGIN_FAILED");
    assert.equal((await auth(server,"login","unknown",password)).body.error,"LOGIN_FAILED");
    const b=await auth(server,"login","ALICE",password);
    assert.equal(b.status,200);assert.equal(b.body.session.user.id,a.body.session.user.id);
    assert.notEqual(b.cookie,a.cookie);
    const other=await auth(server,"register","bob",otherPassword);
    assert.equal(other.status,201);assert.notEqual(other.body.session.user.id,a.body.session.user.id);
    assert.equal((await request(server,"account/status",{cookie:other.cookie})).body.session.user.handle,"bob");
    assert.equal((await request(server,"account/status",{cookie:a.cookie})).body.ledgerMode,"browser-independent-of-account");
    assert.equal((await request(server,"session",{cookie:a.cookie})).body.session.active,false);
    assert.equal((await request(server,"account/logout",{input:{},cookie:a.cookie,csrf:b.body.session.csrf})).status,403);
    assert.equal((await request(server,"account/logout",{input:{},cookie:a.cookie,csrf:a.body.session.csrf})).status,200);
    assert.equal((await request(server,"account/status",{cookie:a.cookie})).body.session.active,false);
    assert.equal((await request(server,"account/status",{cookie:b.cookie})).body.session.active,true);
    const rotated=await auth(server,"login","alice",password,b.cookie);
    assert.equal(rotated.status,200);assert.equal((await request(server,"account/status",{cookie:b.cookie})).body.session.active,false);
    const file=join(dir,"identity.sqlite"),db=new DatabaseSync(file,{readOnly:true});
    assert.equal(db.prepare("SELECT count(*) AS n FROM users").get().n,2);
    const rows=db.prepare("SELECT salt,password_hash FROM local_credentials").all();
    assert.equal(rows.length,2);assert.equal(rows[0].salt.length,32);assert.notDeepEqual(rows[0].salt,rows[1].salt);
    assert.equal(rows[0].password_hash.length,32);db.close();
    assert.ok(!(await readFile(file)).includes(Buffer.from(password)));
    await new Promise(r=>server.close(r));server=await start();
    assert.equal((await request(server,"account/status",{cookie:rotated.cookie})).body.session.active,false);
    const again=await auth(server,"login","alice",password);assert.equal(again.body.session.user.id,a.body.session.user.id);
    assert.equal((await request(server,"account/status",{cookie:again.cookie})).body.providers.google,false);
    const clockDir=join(dir,"clock");let now=0;
    const service=createAccountService({dir:clockDir,now:()=>now});
    try{
        const session=await service.register({handle:"clock",password});
        now=8*60*60*1000;assert.equal(service.status(session.id).active,false);
        // Invalid input is cheap but still consumes the global authentication budget.
        for(let i=0;i<20;i++)await assert.rejects(service.login({handle:"x",password}),{code:"LOGIN_FAILED"});
        await assert.rejects(service.login({handle:"clock",password}),{code:"TRY_LATER"});
    }finally{await service.close();}
    console.log("Account smoke PASS: persistent UUID across independent cookies/restart, scrypt, SQLite, CSRF, rotation, expiry, rate limit and diagnostic isolation.");
}finally{await Promise.all([server,disabled].filter(Boolean).map(s=>new Promise(r=>s.close(r))));await rm(dir,{recursive:true,force:true});}
