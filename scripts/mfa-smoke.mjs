import assert from "node:assert/strict";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {randomBytes,scryptSync} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {createLocalServer} from "./serve.mjs";
import {createAccountService} from "../runtime/accounts/account-service.mjs";
import {base32,hotp,matchingCounter} from "../runtime/accounts/totp.mjs";

const known=Buffer.from("12345678901234567890");
assert.equal(base32(known),"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
for(const [time,value] of [[59,"94287082"],[1111111109,"07081804"],[1111111111,"14050471"],[1234567890,"89005924"],[2000000000,"69279037"],[20000000000,"65353130"]]){
    assert.equal(hotp(known,Math.floor(time/30),8),value);
    assert.equal(hotp(known,Math.floor(time/30)),value.slice(-6));
}
assert.equal(matchingCounter(known,hotp(known,2),60000),2);
assert.equal(matchingCounter(known,hotp(known,2),60000,2),undefined);
assert.equal(matchingCounter(known,hotp(known,5),60000),undefined);
function decodeBase32(text){
    let buffer=0,bits=0;const out=[];
    for(const c of text){buffer=(buffer<<5)|"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);bits+=5;if(bits>=8){bits-=8;out.push((buffer>>>bits)&255);}}
    return Buffer.from(out);
}

const dir=await mkdtemp(join(tmpdir(),"mafiko-mfa-")),file=join(dir,"identity.sqlite");
let clock=Date.now(),server,origin,nonce=0;
const password="synthetic mfa password",nextPassword="synthetic new mfa password",handle="legacy-mfa";
const owner="12345678-1234-1234-1234-123456789abc",salt=randomBytes(32);
// Seed the previous schema exactly; upgrading must preserve UUID and credentials.
{
    const db=new DatabaseSync(file);
    db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY NOT NULL,created_at INTEGER NOT NULL) STRICT;
        CREATE TABLE identities(issuer TEXT NOT NULL,subject TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),PRIMARY KEY(issuer,subject)) STRICT;
        CREATE TABLE local_credentials(user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id),salt BLOB NOT NULL CHECK(length(salt)=32),password_hash BLOB NOT NULL CHECK(length(password_hash)=32)) STRICT;
        PRAGMA user_version=1;`);
    db.prepare("INSERT INTO users VALUES (?,?)").run(owner,clock);
    db.prepare("INSERT INTO identities VALUES (?,?,?)").run("mafiko:local",handle,owner);
    db.prepare("INSERT INTO local_credentials VALUES (?,?,?)").run(owner,salt,scryptSync(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024}));
    db.close();
}
const captchaConfig={siteKey:"0xsyntheticMfaSiteKey",secret:"0xsyntheticMfaSecret"};
async function start(){
    server=createLocalServer({enableAccounts:true,accountOptions:{dir,now:()=>clock},enableLedger:true,ledgerOptions:{dir:join(dir,"finance")},
        captchaOptions:{config:captchaConfig,now:()=>clock,fetcher:async(_url,options)=>Response.json({success:true,hostname:"localhost",action:options.body.get("response").split(".")[0],challenge_ts:new Date(clock).toISOString()})}});
    server.listen(0,"127.0.0.1");await once(server,"listening");origin="http://127.0.0.1:"+server.address().port;
}
async function stop(){if(server){await new Promise(r=>server.close(r));server=undefined;}}
async function api(path,input,session,headers={}){
    const res=await fetch(origin+"/api/v1/account/"+path,{method:input===undefined?"GET":"POST",headers:{"X-MafiKO-Client":"1",...(input===undefined?{}:{Origin:origin,"Content-Type":"application/json"}),...(session?{Cookie:session.cookie,"X-MafiKO-Account-CSRF":session.data.session.csrf}:{}),...headers},...(input===undefined?{}:{body:JSON.stringify(input)})});
    const data=await res.json();
    return {status:res.status,data,cookie:res.headers.get("set-cookie")?.split(";")[0],cache:res.headers.get("cache-control")};
}
function signIn(pass=password,code){return api("login",{handle,password:pass,...(code===undefined?{}:{code}),captchaToken:"login.valid."+(++nonce)});}
const codeAt=secret=>hotp(secret,Math.floor(clock/30000));
const step=()=>{clock+=31000;};
let sibling;
try{
    await start();
    const legacy=await signIn();assert.equal(legacy.status,200);assert.equal(legacy.data.session.user.id,owner);assert.equal(legacy.data.session.user.mfaEnabled,false);
    sibling=createAccountService({dir,now:()=>clock});
    const old=await sibling.login({handle,password});
    const other=await api("register",{handle:"other-mfa",password,captchaToken:"register.valid."+(++nonce)});
    assert.equal(other.status,201);
    assert.equal((await api("mfa/start",{password})).status,401);
    assert.equal((await api("mfa/start",{password},legacy,{"X-MafiKO-Account-CSRF":"bad"})).status,403);
    assert.equal((await api("mfa/start",{password:"incorrect password"},legacy)).status,401);
    const setup=await api("mfa/start",{password},legacy);assert.equal(setup.status,200);assert.equal(setup.cache,"no-store");
    const {id:enrollmentId,setupKey}=setup.data.enrollment;assert.match(setupKey,/^[A-Z2-7]{32}$/);
    const secret=decodeBase32(setupKey);
    assert.equal(base32(secret),setupKey);
    assert.equal((await api("mfa/confirm",{enrollmentId,code:codeAt(secret)},other)).status,409);
    assert.equal((await api("mfa/confirm",{enrollmentId,code:"nototp"},legacy)).data.error,"MFA_INVALID");
    const confirmed=await api("mfa/confirm",{enrollmentId,code:codeAt(secret)},legacy);
    assert.equal(confirmed.status,200);assert.equal(confirmed.data.session.user.mfaEnabled,true);assert.notEqual(confirmed.cookie,legacy.cookie);assert.equal(confirmed.cache,"no-store");
    const codes=confirmed.data.recoveryCodes;assert.equal(codes.length,10);assert.equal(new Set(codes).size,10);assert.ok(codes.every(c=>/^[a-f0-9]{32}$/.test(c)));
    assert.equal((await api("status",undefined,legacy)).data.session.active,false);
    assert.equal(sibling.status(old.id).active,false,"old process session not invalidated");
    assert.equal((await api("status",undefined,other)).data.session.active,true);
    const status=await api("status",undefined,confirmed);
    assert.ok(!JSON.stringify(status.data).includes(setupKey)&&!JSON.stringify(status.data).includes(codes[0]));
    assert.equal((await api("mfa/start",{password},confirmed)).data.error,"MFA_ALREADY_ENABLED");
    assert.equal((await api("login",{handle,password,code:codeAt(secret)})).data.error,"CAPTCHA_REQUIRED");
    const absent=await signIn();assert.equal(absent.data.error,"MFA_REQUIRED");assert.equal(absent.cookie,undefined);
    assert.equal((await api("ledger/read",{})).status,401);
    assert.equal((await signIn(password,"invalid")).data.error,"MFA_INVALID");
    assert.equal((await signIn(password,codeAt(secret))).data.error,"MFA_INVALID","enrollment code accepted twice");
    step();
    const entered=await signIn(password,codeAt(secret));assert.equal(entered.status,200);
    const replay=await signIn(password,codeAt(secret));assert.equal(replay.data.error,"MFA_INVALID");assert.equal(replay.cookie,undefined);
    clock+=61000;
    // Recovery code is consumed once even under concurrent attempts.
    const simultaneous=await Promise.all([signIn(password,codes[0]),signIn(password,codes[0])]);
    assert.equal(simultaneous.filter(r=>r.status===200).length,1);
    assert.equal(simultaneous.filter(r=>r.data.error==="MFA_INVALID").length,1);
    const db=new DatabaseSync(file,{readOnly:true});
    assert.equal(db.prepare("PRAGMA user_version").get().user_version,2);
    const encrypted=db.prepare("SELECT * FROM local_mfa WHERE user_id=?").get(owner);
    assert.equal(encrypted.encrypted.length,36);assert.ok(!Buffer.from(encrypted.encrypted).includes(secret));
    assert.equal(db.prepare("SELECT count(*) AS n FROM local_mfa_recovery WHERE user_id=?").get(owner).n,9);
    assert.ok(db.prepare("SELECT digest FROM local_mfa_recovery").all().every(r=>!codes.includes(r.digest)));
    db.close();
    const raw=await readFile(file);assert.ok(!raw.includes(secret)&&!raw.includes(Buffer.from(setupKey))&&!raw.includes(Buffer.from(codes[1])));
    // Password rotation requires the enrolled factor; its encrypted key is rewrapped.
    assert.equal((await api("change-password",{currentPassword:password,newPassword:nextPassword},entered)).data.error,"MFA_REQUIRED");
    assert.equal((await api("change-password",{currentPassword:password,newPassword:nextPassword,code:codes[1]},entered)).status,200);
    assert.equal((await api("status",undefined,confirmed)).data.session.active,false);
    assert.equal((await signIn(password,codes[2])).data.error,"LOGIN_FAILED");
    const fresh=await signIn(nextPassword,codeAt(secret));assert.equal(fresh.status,200);
    await stop();await start();
    assert.equal((await signIn(nextPassword,codeAt(secret))).data.error,"MFA_INVALID","replay survived restart");
    assert.equal((await signIn(nextPassword,codes[0])).data.error,"MFA_INVALID","used recovery survived restart");
    const recovered=await signIn(nextPassword,codes[2]);assert.equal(recovered.status,200);
    assert.equal((await api("mfa/disable",{password:nextPassword,code:codes[2]},recovered)).data.error,"MFA_INVALID");
    assert.equal((await api("mfa/disable",{password:"wrong password 123",code:codes[3]},recovered)).data.error,"LOGIN_FAILED");
    assert.equal((await api("mfa/disable",{password:nextPassword,code:codes[3]},recovered)).status,200);
    assert.equal((await api("status",undefined,recovered)).data.session.active,false);
    const normal=await signIn(nextPassword);assert.equal(normal.status,200);assert.equal(normal.data.session.user.mfaEnabled,false);
    assert.equal(sibling.status(old.id).active,false,"disable restored the pre-MFA stamp");
    // Expiry, cancellation, and attempt limit never activate a pending factor.
    let pending=(await api("mfa/start",{password:nextPassword},normal)).data.enrollment;
    await api("mfa/cancel",{},normal);
    assert.equal((await api("mfa/confirm",{enrollmentId:pending.id,code:"000000"},normal)).data.error,"MFA_SETUP_EXPIRED");
    pending=(await api("mfa/start",{password:nextPassword},normal)).data.enrollment;
    clock+=301000;
    assert.equal((await api("mfa/confirm",{enrollmentId:pending.id,code:codeAt(decodeBase32(pending.setupKey))},normal)).data.error,"MFA_SETUP_EXPIRED");
    pending=(await api("mfa/start",{password:nextPassword},normal)).data.enrollment;
    for(let i=0;i<5;i++)assert.equal((await api("mfa/confirm",{enrollmentId:pending.id,code:"invalid"},normal)).data.error,"MFA_INVALID");
    assert.equal((await api("mfa/confirm",{enrollmentId:pending.id,code:codeAt(decodeBase32(pending.setupKey))},normal)).data.error,"MFA_SETUP_EXPIRED");
    assert.equal((await api("status",undefined,normal)).data.session.user.mfaEnabled,false);
    const finalDb=new DatabaseSync(file,{readOnly:true});
    assert.equal(finalDb.prepare("SELECT count(*) AS n FROM local_mfa").get().n,0);
    assert.equal(finalDb.prepare("SELECT count(*) AS n FROM local_mfa_recovery").get().n,0);finalDb.close();
    console.log("MFA smoke PASS: RFC 6238 vectors, v1 schema migration, password-encrypted secret, CSRF/CAPTCHA, session revocation, no partial session, replay after restart, atomic single-use recovery, password rewrap, disable, expiry/cancel/attempt limit.");
}finally{await stop();await sibling?.close();await rm(dir,{recursive:true,force:true});}
