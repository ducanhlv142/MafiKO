import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {createLocalServer} from "./serve.mjs";
import {createDefaultCategories} from "../dist-web/domain/finance/category-catalog.js";
import {BACKUP_STORES} from "../dist-web/storage/backup.js";
import {openLedgerStore} from "../runtime/finance/ledger-store.mjs";
const dir=await mkdtemp(join(tmpdir(),"mafiko-ledger-test-")),identityDir=join(dir,"accounts"),financeDir=join(dir,"finance");
const password="synthetic ledger password";
const fixture={app:"MafiKO",formatVersion:9,exportedAt:"2026-12-15T08:00:00.000Z",...Object.fromEntries(BACKUP_STORES.map(store=>[store,[]])),categories:createDefaultCategories(),accounts:[{id:"wallet",name:"Synthetic wallet",kind:"cash",currency:"VND",openingBalanceMinor:95500000,openingBalanceDate:"2026-12-15"}],transactions:[{id:"expense",accountId:"wallet",kind:"expense",categoryId:"food",amountMinor:100000,date:"2026-12-15",note:"Synthetic expense"}]};
let server;
async function start(){const s=createLocalServer({enableAccounts:true,accountOptions:{dir:identityDir},enableLedger:true,ledgerOptions:{dir:financeDir}});s.listen(0,"127.0.0.1");await once(s,"listening");return s;}
async function request(path,input,session,csrf=session?.csrf){
    const base="http://127.0.0.1:"+server.address().port;
    const res=await fetch(base+"/api/v1/account/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{Origin:base,"Content-Type":"application/json"}:{}),...(session?{Cookie:session.cookie}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{})},...(input?{body:JSON.stringify(input)}:{})});
    return {status:res.status,headers:res.headers,data:await res.json(),cookie:res.headers.get("set-cookie")?.split(";")[0]};
}
async function auth(action,handle){const r=await request(action,{handle,password});assert.ok([200,201].includes(r.status));return {cookie:r.cookie,csrf:r.data.session.csrf,user:r.data.session.user};}
try{
    server=await start();
    assert.equal((await request("ledger/status",{})).status,401);
    const a=await auth("register","alice"),b=await auth("login","alice"),c=await auth("register","bob");
    assert.equal(a.user.id,b.user.id);assert.notEqual(a.user.id,c.user.id);
    assert.equal((await request("ledger/status",{},a,"bad")).status,403);
    assert.deepEqual((await request("ledger/status",{},a)).data.ledger,{initialized:false,revision:0});
    assert.equal((await request("ledger/initialize",{confirm:false,backup:fixture},a)).status,400);
    assert.equal((await request("ledger/initialize",{confirm:true,backup:fixture,owner:c.user.id},a)).status,400);
    const invalid=structuredClone(fixture);invalid.transactions[0].accountId="missing";
    assert.equal((await request("ledger/initialize",{confirm:true,backup:invalid},a)).data.error,"LEDGER_INVALID");
    const results=await Promise.all([request("ledger/initialize",{confirm:true,backup:fixture},a),request("ledger/initialize",{confirm:true,backup:fixture},b)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
    const summary=await request("ledger/status",{},b);
    assert.equal(summary.headers.get("cache-control"),"no-store");assert.equal(summary.data.ledger.revision,1);
    assert.equal(summary.data.ledger.currencyTotals[0].netWorthMinor,95400000);
    assert.equal(summary.data.ledger.counts.length,12);assert.equal(summary.data.ledger.backup,undefined);
    assert.deepEqual((await request("ledger/read",{},a)).data.ledger.backup,fixture);
    assert.deepEqual((await request("ledger/read",{},b)).data.ledger.backup,fixture);
    assert.deepEqual((await request("ledger/read",{},c)).data.ledger,{initialized:false,revision:0});
    const different=structuredClone(fixture);different.accounts[0].openingBalanceMinor=200000;
    assert.equal((await request("ledger/initialize",{confirm:true,backup:different},c)).status,201);
    assert.equal((await request("ledger/status",{},c)).data.ledger.currencyTotals[0].netWorthMinor,100000);
    assert.equal((await request("ledger/initialize",{confirm:true,backup:different},a)).status,409);
    assert.equal((await request("ledger/status",{},a)).data.ledger.currencyTotals[0].netWorthMinor,95400000);
    const command=(session,expectedRevision,command)=>request("ledger/command",{confirm:true,expectedRevision,command},session);
    const create={type:"transaction.create",accountId:"wallet",kind:"expense",amountMinor:400000,date:"2026-12-15",note:"Shared expense",categoryId:"food"};
    assert.equal((await command(a,1,{...create,owner:c.user.id})).status,400);
    assert.equal((await command(a,1,{type:"account.delete",id:"wallet"})).status,400);
    const race=await Promise.all([command(a,1,create),command(b,1,create)]);
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
    const edited=await request("ledger/read",{},b);
    assert.equal(edited.data.ledger.revision,2);
    assert.equal(edited.data.ledger.currencyTotals[0].netWorthMinor,95000000);
    const tx=edited.data.ledger.backup.transactions.find(t=>t.note==="Shared expense");
    assert.equal(tx.revision,1);assert.equal(edited.data.ledger.backup.recordHistory[0].operation,"create");
    assert.equal((await command(a,1,{type:"transaction.delete",id:tx.id})).status,409);
    assert.equal((await command(c,1,{type:"transaction.delete",id:tx.id})).status,400);
    assert.equal((await command(b,2,{type:"transaction.update",id:tx.id,kind:"expense",amountMinor:500000,date:tx.date,note:"Edited",categoryId:"food"})).status,200);
    assert.equal((await request("ledger/status",{},a)).data.ledger.currencyTotals[0].netWorthMinor,94900000);
    assert.equal((await command(a,3,{type:"transaction.delete",id:tx.id})).status,200);
    const restored=(await request("ledger/read",{},b)).data.ledger;
    assert.equal(restored.revision,4);assert.deepEqual(restored.backup.transactions,fixture.transactions);
    assert.deepEqual(restored.backup.recordHistory.map(e=>e.operation),["create","update","delete"]);
    assert.equal((await request("ledger/status",{},c)).data.ledger.currencyTotals[0].netWorthMinor,100000);
    assert.equal((await request("logout",{},a)).status,200);
    assert.equal((await request("ledger/read",{},a)).status,401);
    await new Promise(r=>server.close(r));server=await start();
    const again=await auth("login","alice");assert.deepEqual((await request("ledger/read",{},again)).data.ledger.backup,restored.backup);
    const db=await openLedgerStore(financeDir);
    try{assert.equal(db.read({issuer:"https://synthetic.example/auth/v1",subject:again.user.id}).initialized,false);}finally{db.close();}
    const raw=new DatabaseSync(join(financeDir,"finance.sqlite"));
    assert.equal(raw.prepare("SELECT count(*) n FROM ledgers").get().n,2);
    raw.prepare("UPDATE ledgers SET digest=? WHERE issuer=? AND subject=?").run("0".repeat(64),"mafiko:local",again.user.id);raw.close();
    assert.equal((await request("ledger/read",{},again)).data.error,"LEDGER_CORRUPT");
    console.log("SQLite ledger smoke PASS: independent sessions share exact snapshot, issuer/account isolation, atomic initialize, no overwrite, invalid data, CSRF, persistence and corruption detection.");
}finally{if(server)await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
