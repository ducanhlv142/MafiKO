import assert from "node:assert/strict";
import {once} from "node:events";
import {createLocalServer} from "./serve.mjs";
import {createSessionStore,readSessionCookie,sessionCookie,COOKIE} from "../runtime/sessions.mjs";
let time=0;
const store=createSessionStore({now:()=>time,idleMs:10,absoluteMs:25,maxSessions:2});
const a=store.open(),b=store.open();
assert.notEqual(a.id,b.id);assert.notEqual(a.session.csrf,b.session.csrf);
assert.throws(()=>store.open(),{code:"SESSION_LIMIT"});
assert.throws(()=>store.authorize(a.id,b.session.csrf,"runtime:diagnostic"),{code:"CSRF_INVALID"});
assert.throws(()=>store.authorize(a.id,a.session.csrf,"ai:inference"),{code:"SCOPE_DENIED"});
time=9;assert.equal(store.status(a.id).active,true);
assert.equal(store.authorize(a.id,a.session.csrf,"runtime:diagnostic").idleExpiresAt,19);
time=10;assert.equal(store.status(b.id).active,false);
time=18;store.authorize(a.id,a.session.csrf,"runtime:diagnostic");
time=24;assert.equal(store.authorize(a.id,a.session.csrf,"runtime:diagnostic").idleExpiresAt,25);
time=25;assert.equal(store.status(a.id).active,false);
const c=store.open(),d=store.open(c.id);
assert.notEqual(c.id,d.id);assert.equal(store.status(c.id).active,false);
assert.deepEqual(store.status(d.id).scopes,["runtime:diagnostic"]);
assert.throws(()=>store.close(d.id,"x"),{code:"CSRF_INVALID"});
store.close(d.id,d.session.csrf);assert.equal(store.status(d.id).active,false);
assert.equal(readSessionCookie(COOKIE+"="+c.id),c.id);
assert.equal(readSessionCookie(COOKIE+"="+c.id+"; "+COOKIE+"="+d.id),undefined);
assert.equal(readSessionCookie(COOKIE+"=invalid"),undefined);
assert.match(sessionCookie(c.id),/HttpOnly; SameSite=Strict/);
assert.match(sessionCookie(),/Max-Age=0$/);

const server=createLocalServer(),other=createLocalServer();
for(const s of [server,other]){s.listen(0,"127.0.0.1");await once(s,"listening");}
const origin="http://127.0.0.1:"+server.address().port,otherOrigin="http://127.0.0.1:"+other.address().port;
async function send(path,{method="GET",cookie,csrf,body,base=origin,headers={}}={}){
    const res=await fetch(base+"/api/v1/session"+path,{method,redirect:"error",headers:{"X-MafiKO-Client":"1",...(method==="POST"?{Origin:base,"Content-Type":"application/json"}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{"X-MafiKO-CSRF":csrf}:{}),...headers},...(method==="POST"?{body:body??"{}"}:{})});
    const text=await res.text();
    const data=res.headers.get("content-type")?.startsWith("application/json")?JSON.parse(text):undefined;
    return {status:res.status,headers:res.headers,data};
}
try{
    assert.equal((await send("")).data.session.active,false);
    assert.equal((await send("/probe",{method:"POST"})).status,401);
    assert.equal((await send("/open",{method:"POST",body:'{"scope":"ai:inference"}'})).status,400);
    assert.equal((await send("/open",{method:"POST",headers:{Origin:"https://example.org"}})).status,403);
    const opened=await send("/open",{method:"POST"});
    assert.equal(opened.status,201);assert.equal(opened.headers.get("cache-control"),"no-store");
    const set=opened.headers.get("set-cookie");assert.match(set,/Path=\/api\/v1; HttpOnly; SameSite=Strict/);
    const cookie=set.split(";")[0],csrf=opened.data.session.csrf;
    assert.ok(!JSON.stringify(opened.data).includes(cookie.split("=")[1]));
    assert.equal((await send("",{cookie})).data.session.active,true);
    assert.equal((await send("",{cookie,base:otherOrigin})).data.session.active,false);
    assert.equal((await send("/probe",{method:"POST",cookie})).status,403);
    assert.equal((await send("/probe",{method:"POST",cookie,csrf})).data.result.networkUsed,false);
    assert.equal((await send("/probe",{method:"POST",cookie,csrf,body:'{"provider":"chatgpt"}'})).status,400);
    const rotated=await send("/open",{method:"POST",cookie});
    assert.equal(rotated.status,201);
    assert.equal((await send("",{cookie})).data.session.active,false);
    const nextCookie=rotated.headers.get("set-cookie").split(";")[0],nextCsrf=rotated.data.session.csrf;
    assert.notEqual(nextCookie,cookie);
    assert.equal((await send("/close",{method:"POST",cookie:nextCookie,csrf})).status,403);
    const closed=await send("/close",{method:"POST",cookie:nextCookie,csrf:nextCsrf});
    assert.equal(closed.status,200);assert.match(closed.headers.get("set-cookie"),/Max-Age=0/);
    assert.equal((await send("/probe",{method:"POST",cookie:nextCookie,csrf:nextCsrf})).status,401);
    console.log("Session smoke PASS: expiration, rotation, scope denial, CSRF, bounded storage, cookie policy, server isolation and revocation.");
}finally{server.close();other.close();}
