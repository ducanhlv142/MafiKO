import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {createLocalServer} from "./serve.mjs";
import {BACKUP_STORES} from "../dist-web/storage/backup.js";
import {createDefaultCategories} from "../dist-web/domain/finance/category-catalog.js";
import {protectBackup,unlockBackup} from "../dist-web/storage/protected-backup.js";
import {assertMigrationMatch} from "../dist-web/storage/verified-migration.js";
const dir=await mkdtemp(join(tmpdir(),"mafiko-sync-")),servers=[],rows=new Map();
const config={url:"https://abcdefghijklmnopqrst.supabase.co",key:"sb_publishable_synthetic_mock"};
const ids={alice:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",bob:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"};
const password="synthetic sync passphrase",digest=s=>createHash("sha256").update(s).digest("hex");
const fixture={app:"MafiKO",formatVersion:9,exportedAt:"2026-12-16T00:00:00.000Z",...Object.fromEntries(BACKUP_STORES.map(s=>[s,[]])),categories:createDefaultCategories(),accounts:[{id:"wallet",name:"Private synthetic wallet",kind:"cash",currency:"VND",openingBalanceMinor:1000000,openingBalanceDate:"2026-12-15"}]};
let wrongOwner=false,writeCalls=0;
async function mock(url,options){
    const u=new URL(url),token=options.headers.Authorization?.replace("Bearer ",""),owner=ids[token];
    assert.equal(u.origin,config.url);assert.equal(options.headers.apikey,config.key);assert.equal(options.redirect,"error");
    if(u.pathname==="/auth/v1/verify"){
        const input=JSON.parse(options.body),name=input.email.split("@")[0];assert.equal(input.token,"123456");
        return Response.json({access_token:name,token_type:"bearer",expires_in:600});
    }
    if(!owner)return Response.json({}, {status:401});
    if(u.pathname==="/auth/v1/user")return Response.json({id:owner,email:token+"@example.test",email_confirmed_at:"2026-01-01",is_anonymous:false,app_metadata:{provider:"email"}});
    if(u.pathname==="/rest/v1/mafiko_ledgers"){
        assert.equal(u.searchParams.get("owner_id"),"eq."+owner);
        const row=rows.get(owner);return Response.json(row?[{...row,owner_id:wrongOwner?ids.bob:owner}]:[]);
    }
    if(u.pathname==="/rest/v1/rpc/mafiko_write_ledger"){
        writeCalls++;const input=JSON.parse(options.body);
        assert.deepEqual(Object.keys(input).sort(),["encrypted_envelope","expected_digest","expected_revision"]);
        assert.ok(!options.body.includes(password));assert.ok(!options.body.includes("Private synthetic wallet"));
        const old=rows.get(owner);
        if(input.expected_revision!==(old?.revision??0)||input.expected_digest!==(old?.digest??""))return Response.json({}, {status:409});
        const row={revision:input.expected_revision+1,digest:digest(input.encrypted_envelope),updated_at:"2026-12-16T00:00:00Z",envelope:input.encrypted_envelope};rows.set(owner,row);
        return Response.json([{revision:row.revision,digest:row.digest,updated_at:row.updated_at}]);
    }
    throw Error("Unexpected provider request");
}
async function start(name){const server=createLocalServer({enableAccounts:true,accountOptions:{dir:join(dir,name,"accounts")},enableLedger:true,ledgerOptions:{dir:join(dir,name,"finance")},cloudOptions:{config,fetcher:mock}});servers.push(server);server.listen(0,"127.0.0.1");await once(server,"listening");return server;}
async function api(server,path,input,session,csrf=session?.csrf){
    const origin="http://127.0.0.1:"+server.address().port;
    const r=await fetch(origin+"/api/v1/account/"+path,{method:"POST",headers:{"X-MafiKO-Client":"1","Content-Type":"application/json",Origin:origin,...(session?{Cookie:session.cookie}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{})},body:JSON.stringify(input)});
    return {status:r.status,data:await r.json(),cookie:r.headers.get("set-cookie")?.split(";")[0],cache:r.headers.get("cache-control")};
}
async function login(server,name){const r=await api(server,"cloud/email/verify",{email:name+"@example.test",code:"123456"});assert.equal(r.status,200);return {cookie:r.cookie,csrf:r.data.session.csrf};}
const read=(server,s)=>api(server,"cloud/sync/read",{},s);
const write=(server,s,input)=>api(server,"cloud/sync/write",input,s);
try{
    const pc=await start("pc"),laptop=await start("laptop"),a=await login(pc,"alice"),b=await login(laptop,"alice"),other=await login(pc,"bob");
    assert.equal((await read(pc,undefined)).status,401);
    assert.equal((await api(pc,"cloud/sync/read",{},a,"bad")).status,403);
    assert.equal((await api(pc,"ledger/initialize",{confirm:true,backup:fixture},a)).status,201);
    const local=(await api(pc,"ledger/read",{},a)).data.ledger;
    assert.deepEqual((await read(pc,a)).data.cloud,{initialized:false,revision:0,digest:""});
    const encrypted=await protectBackup(JSON.stringify(fixture),password);
    const input={confirm:true,localRevision:local.revision,localDigest:local.digest,expectedRevision:0,expectedDigest:"",envelope:encrypted};
    assert.equal((await write(pc,a,{...input,envelope:JSON.stringify(fixture)})).status,400);
    assert.equal((await write(pc,a,{...input,localRevision:99})).status,409);
    assert.equal(writeCalls,0);
    assert.equal((await write(pc,a,input)).status,200);
    const remote=await read(laptop,b);assert.equal(remote.status,200);assert.equal(remote.cache,"no-store");
    assert.equal(remote.data.cloud.digest,digest(encrypted));assert.ok(!JSON.stringify(remote.data).includes("Bearer"));
    const backup=JSON.parse(await unlockBackup(remote.data.cloud.envelope,password));assertMigrationMatch(fixture,backup);
    assert.equal((await api(laptop,"ledger/initialize",{confirm:true,backup},b)).status,201);
    assertMigrationMatch(fixture,(await api(laptop,"ledger/read",{},b)).data.ledger.backup);
    assert.equal((await read(pc,other)).data.cloud.initialized,false);
    const baseInput={localRevision:local.revision,localDigest:local.digest,cloudRevision:1,cloudDigest:digest(encrypted)};
    assert.equal((await api(pc,"cloud/sync/save-base",{...baseInput,localRevision:99},a)).status,409);
    assert.equal((await api(pc,"cloud/sync/save-base",baseInput,a)).status,200);
    assert.equal((await api(pc,"cloud/sync/base",{},a)).data.cloud.envelope,encrypted);
    assert.equal((await api(pc,"cloud/sync/base",{},other)).data.cloud.initialized,false);
    assert.equal((await api(laptop,"cloud/sync/base",{},b)).data.cloud.initialized,false);
    assert.equal((await api(laptop,"cloud/sync/save-base",baseInput,b)).status,200);
    assert.equal((await api(laptop,"cloud/sync/base",{},b)).data.cloud.digest,digest(encrypted));
    assert.equal((await write(pc,a,input)).status,409);
    const localB=(await api(laptop,"ledger/read",{},b)).data.ledger;
    const next={...input,expectedRevision:1,expectedDigest:digest(encrypted),localRevision:localB.revision,localDigest:localB.digest};
    const results=await Promise.all([write(pc,a,next),write(laptop,b,next)]);assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
    wrongOwner=true;assert.equal((await read(pc,a)).status,401);wrongOwner=false;
    assert.equal((await read(pc,a)).status,401);assert.equal((await read(laptop,b)).status,200);
    assert.equal((await api(laptop,"logout",{},b)).status,200);assert.equal((await read(laptop,b)).status,401);
    console.log("Cloud sync smoke PASS: two independent PC databases, encrypted transfer, owner isolation, stale CAS, local revision guard, revocation.");
}finally{for(const s of servers)await new Promise(r=>s.close(r));await rm(dir,{recursive:true,force:true});}
