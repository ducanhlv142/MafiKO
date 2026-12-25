// Google accounts end to end: two people, two devices, one synthetic provider. No real account or network.
// Builds with a synthetic project, then restores the normal build.
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {delay,launchBrowser,seedLedger,until} from "./browser-harness.mjs";
const project="https://abcdefghijklmnopqrst.supabase.co",npm=process.platform==="win32"?["cmd",["/c","npm"]]:["npm",[]];
const build=env=>execFileSync(npm[0],[...npm[1],"run","build"],{stdio:"ignore",env:{...process.env,...env}});
const passphrase="synthetic ledger passphrase",mina={id:"11111111-1111-4111-8111-111111111111",email:"mina@example.test"},bao={id:"22222222-2222-4222-8222-222222222222",email:"bao@example.test"},an={id:"33333333-3333-4333-8333-333333333333",email:"an@example.test",factor:"44444444-4444-4444-8444-444444444444"};
// ---- Synthetic provider: PKCE, single-use refresh tokens, per-owner rows with compare-and-swap ----
const codes=new Map(),refresh=new Map(),access=new Map(),rows=new Map(),calls=[];let person=mina,refreshes=0;
const b64=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
function session(user,aal="aal1"){
    const token=[b64({alg:"none"}),b64({sub:user.id,iss:project+"/auth/v1",exp:Math.floor(Date.now()/1000)+3600,aal,jti:randomUUID()}),"c2ln"].join("."),next="refresh-"+randomUUID();
    access.set(token,user);refresh.set(next,{user,aal});
    return {access_token:token,refresh_token:next,expires_in:3600,token_type:"bearer"};
}
function answer(method,url,headers,body){
    const path=url.pathname,user=access.get((headers.authorization??headers.Authorization??"").replace("Bearer ",""));
    if(path==="/auth/v1/authorize"){
        const back=new URL(url.searchParams.get("redirect_to")),code=randomUUID();
        assert.equal(back.origin+back.pathname,origin+"/welcome.html");codes.set(code,{user:person,challenge:url.searchParams.get("code_challenge")});back.searchParams.set("code",code);
        return {status:302,headers:{Location:back.href}};
    }
    if(path==="/auth/v1/token"&&url.searchParams.get("grant_type")==="pkce"){
        const entry=codes.get(body.auth_code);codes.delete(body.auth_code);
        if(!entry||createHash("sha256").update(body.code_verifier).digest("base64url")!==entry.challenge)return {status:400,json:{}};
        return {json:session(entry.user)};
    }
    if(path==="/auth/v1/token"){const entry=refresh.get(body.refresh_token);refresh.delete(body.refresh_token);refreshes++;return entry?{json:session(entry.user,entry.aal)}:{status:400,json:{}};}
    if(!user)return {status:401,json:{}};
    if(path==="/auth/v1/user")return {json:{id:user.id,email:user.email,email_confirmed_at:"2026-01-01T00:00:00Z",is_anonymous:false,app_metadata:{provider:"google"},factors:user.factor?[{id:user.factor,status:"verified",factor_type:"totp",friendly_name:"Phone"}]:[]}};
    if(path==="/auth/v1/logout"){for(const [key,value] of access)if(value===user)access.delete(key);for(const [key,value] of refresh)if(value.user===user)refresh.delete(key);return {status:204};}
    if(path.endsWith("/challenge"))return {json:{id:randomUUID()}};
    if(path.endsWith("/verify"))return body.code==="123456"?{json:session(user,"aal2")}:{status:400,json:{}};
    const row=rows.get(user.id);
    if(path==="/rest/v1/mafiko_ledgers"){assert.equal(url.searchParams.get("owner_id"),"eq."+user.id);return {json:row?[row]:[]};}
    if(path==="/rest/v1/rpc/mafiko_write_ledger"){
        if(body.expected_revision!==(row?.revision??0)||body.expected_digest!==(row?.digest??""))return {status:409,json:{}};
        const saved={owner_id:user.id,revision:body.expected_revision+1,digest:createHash("sha256").update(body.encrypted_envelope).digest("hex"),updated_at:new Date().toISOString(),envelope:body.encrypted_envelope};
        rows.set(user.id,saved);return {json:[{revision:saved.revision,digest:saved.digest,updated_at:saved.updated_at}]};
    }
    return {status:404,json:{}};
}
async function device(){
    const browser=await launchBrowser(),{cdp,js}=browser;
    browser.onEvent("Fetch.requestPaused",async ({requestId,request})=>{
        const url=new URL(request.url),body=request.postData?JSON.parse(request.postData):undefined;calls.push(request.method+" "+url.pathname+" "+(request.postData??""));
        let result;try{result=request.method==="OPTIONS"?{status:204}:answer(request.method,url,request.headers,body);}catch(error){console.error(error);result={status:500,json:{}};}
        const headers={...result.headers,"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"*, authorization, apikey, content-type","Access-Control-Allow-Methods":"GET, POST, DELETE","Content-Type":"application/json"};
        await cdp("Fetch.fulfillRequest",{requestId,responseCode:result.status??200,responseHeaders:Object.entries(headers).map(([name,value])=>({name,value})),...(result.json?{body:Buffer.from(JSON.stringify(result.json)).toString("base64")}:{})}).catch(()=>{});
    });
    await cdp("Fetch.enable",{patterns:[{urlPattern:project+"/*"}]});
    const on=path=>until(()=>js("location.pathname==="+JSON.stringify(path)+"&&document.body?.dataset.boot==='ready'"),"Not at "+path,30000).catch(async error=>{throw Error(error.message+" "+await js("location.href+\" \"+document.body?.innerText.slice(0,300)")+" "+browser.exceptions.join("; "));});
    const wait=selector=>until(()=>js("!!document.querySelector("+JSON.stringify(selector)+")"),"Missing "+selector,30000);
    const click=async selector=>{await wait(selector);await js("document.querySelector("+JSON.stringify(selector)+").click()");};
    const type=(selector,value)=>js("(()=>{const i=document.querySelector("+JSON.stringify(selector)+");i.value="+JSON.stringify(value)+";i.dispatchEvent(new Event('input',{bubbles:true}))})()");
    const state=()=>js("document.querySelector('#app-account')?.dataset.state");
    const settled=(value="synced")=>until(async()=>await state()===value,"Sync state is not "+value,40000);
    const visit=path=>cdp("Page.navigate",{url:origin+path});
    /** Applies a real ledger command to this device's active ledger. */
    const command=input=>js(`(async()=>{
        const {openDatabase}=await import('/dist-web/storage/database.js'),{createBackup}=await import('/dist-web/storage/backup.js'),{restoreBackup}=await import('/dist-web/storage/restore.js'),{applySharedCommand}=await import('/dist-web/application/commands/shared-ledger-command.js');
        const db=await openDatabase();try{const before=await createBackup(db);const make=${input};await restoreBackup(db,applySharedCommand(before,make(before),{at:new Date().toISOString(),maxDate:new Date().toISOString().slice(0,10),id:()=>crypto.randomUUID()}),before);}finally{db.close();}})()`);
    const ledger=name=>js(`(async()=>{const {openDatabase}=await import('/dist-web/storage/database.js'),{createBackup}=await import('/dist-web/storage/backup.js');const db=await openDatabase(${name?JSON.stringify(name):""});try{const b=await createBackup(db);return {accounts:b.accounts.length,transactions:b.transactions.map(t=>[t.id,t.amountMinor,t.note]).sort()};}finally{db.close();}})()`);
    const sync=async(expected="synced")=>{await js("document.querySelector('#account-dialog').open||document.querySelector('#app-account').click()");await click("#account-sync");await delay(150);await settled(expected);};
    return {...browser,on,wait,click,type,state,settled,visit,command,ledger,sync,async google(who){person=who;await click("#welcome-google");},
        fresh:async()=>{const before=await js("performance.timeOrigin");await cdp("Page.reload");await until(()=>js("performance.timeOrigin!=="+before+"&&document.body?.dataset.boot==='ready'"),"Reload failed");}};
}
const spend=(amount,note)=>`b=>({type:"transaction.create",accountId:b.accounts.find(a=>a.currency==="VND").id,kind:"expense",amountMinor:${amount},date:new Date().toISOString().slice(0,10),note:${JSON.stringify(note)},categoryId:"food"})`;
let origin,server,pc,phone;
build({MAFIKO_MOBILE_SUPABASE_URL:project,MAFIKO_MOBILE_SUPABASE_PUBLISHABLE_KEY:"sb_publishable_synthetic_mock"});
try{
    const {createLocalServer}=await import("./serve.mjs");
    server=createLocalServer();await new Promise(done=>server.listen(0,"127.0.0.1",done));origin="http://127.0.0.1:"+server.address().port;
    pc=await device();phone=await device();await phone.viewport(390,844,true);

    // First visit chooses; an existing ledger is never moved.
    await pc.visit("/transactions.html");await pc.on("/welcome.html");await pc.wait("#welcome-guest");await pc.shot("welcome-first-visit");
    await pc.click("#welcome-guest");await pc.on("/index.html");await pc.js(seedLedger);await pc.fresh();
    const original=await pc.ledger("mafiko");assert.ok(original.transactions.length>20);
    await pc.click("#app-account");await pc.wait("#account-sign-in");await pc.shot("account-guest");
    assert.equal(calls.length,0,"Guest use must not contact the provider");
    console.log("Guest PASS: chooser shown once, ledger kept, nothing sent.");

    // Sign in, set the passphrase and copy the ledger in.
    await pc.click("#account-sign-in");await pc.on("/welcome.html");await pc.google(mina);await pc.wait("#welcome-ack");
    assert.equal(await pc.js("location.search"),"","The one-time code must leave the address bar");
    await pc.type("#welcome-passphrase",passphrase);await pc.type("#welcome-repeat",passphrase+"x");await pc.js("document.querySelector('#welcome-ack').checked=true");await pc.shot("welcome-passphrase",true);
    await pc.click("#welcome-stage button[type=submit]");await until(()=>pc.js("document.querySelector('#welcome-status').dataset.state==='error'"),"Mismatch accepted");
    await pc.type("#welcome-repeat",passphrase);await pc.click("#welcome-stage button[type=submit]");await pc.on("/index.html");await pc.settled();
    assert.deepEqual(await pc.ledger(),original);assert.deepEqual(await pc.ledger("mafiko"),original);
    const envelope=rows.get(mina.id).envelope,sent=calls.join("\n");
    for(const secret of [passphrase,original.transactions[0][0],"food"])assert.ok(!envelope.includes(secret)&&!sent.includes(secret),"Plaintext reached the provider");
    assert.equal(await pc.js("[localStorage,sessionStorage].some(s=>JSON.stringify(s).includes('refresh-')||JSON.stringify(s).includes("+JSON.stringify(passphrase)+"))"),false,"Secret in web storage");
    await pc.click("#app-account");await pc.wait("#account-sign-out");await pc.shot("account-synced");
    console.log("Sign-in PASS: PKCE, ledger copied and verified, only ciphertext sent, original kept.");

    // Moving between pages does not spend a refresh token each time.
    const spent=refreshes;for(const page of ["/transactions.html","/budgets.html","/index.html"]){await pc.visit(page);await pc.on(page);await pc.settled();}
    assert.equal(refreshes,spent);

    // Second device: wrong passphrase, then the same ledger.
    await phone.visit("/index.html");await phone.on("/welcome.html");await phone.google(mina);await phone.wait("#welcome-passphrase");
    await phone.type("#welcome-passphrase","a wrong synthetic passphrase");await phone.click("#welcome-stage button[type=submit]");
    await until(()=>phone.js("document.querySelector('#welcome-status').dataset.state==='error'"),"Wrong passphrase accepted",30000);await phone.shot("welcome-wrong-passphrase");
    await phone.type("#welcome-passphrase",passphrase);await phone.click("#welcome-stage button[type=submit]");await phone.on("/index.html");
    await until(async()=>(await phone.ledger()).transactions.length===original.transactions.length,"Ledger did not arrive",40000);await phone.settled();await phone.shot("account-phone-dashboard");
    assert.deepEqual(await phone.ledger(),original);
    console.log("Second device PASS: wrong passphrase refused, same ledger arrives.");

    // The opt-in category preset operates on the signed-in account, not the
    // anonymous database. Preview is read-only, repeat is idempotent, and the
    // encrypted cloud sync carries the new hierarchy to the second device.
    const categories=async who=>who.js(`(async()=>{
        const {openDatabase}=await import('/dist-web/storage/database.js'),{createBackup}=await import('/dist-web/storage/backup.js');
        const db=await openDatabase();try{return (await createBackup(db)).categories.sort((a,b)=>a.id.localeCompare(b.id));}finally{db.close();}
    })()`);
    const beforePreset=await categories(pc);
    await pc.visit("/categories.html");await pc.on("/categories.html");
    await until(()=>pc.js("!document.querySelector('#category-controls').disabled"),"Category controls unavailable");
    await pc.js("window.askManually=true");
    await pc.click("#category-preset");await pc.wait("#ask-dialog[open]");
    assert.match(await pc.js("document.querySelector('#ask-title').textContent"),/danh mục|category preset/i);
    assert.deepEqual(await categories(pc),beforePreset);
    await pc.click(".ask-no");await until(()=>pc.js("!document.querySelector('#ask-dialog')"),"Preset cancel failed");
    assert.deepEqual(await categories(pc),beforePreset);
    await pc.click("#category-preset");await pc.wait("#ask-dialog[open]");await pc.click(".ask-yes");
    await until(()=>pc.js("/Đã thêm|Added .* new categories/.test(document.querySelector('#category-status').textContent)"),"Preset not applied",30000);
    const expandedPreset=await categories(pc);
    assert.ok(expandedPreset.length>=286);
    for(const record of beforePreset)assert.deepEqual(expandedPreset.find(r=>r.id===record.id),record);
    assert.equal(expandedPreset.find(r=>r.name==="Ăn sáng")?.parentId,"food");
    assert.equal(expandedPreset.find(r=>r.name==="Lương công việc chính")?.parentId,"salary");
    assert.deepEqual(await pc.ledger(),original);
    await pc.click("#category-preset");
    await until(()=>pc.js("/Không có danh mục mới|No new categories to add/.test(document.querySelector('#category-status').textContent)"),"Preset repeated");
    assert.deepEqual(await categories(pc),expandedPreset);
    await pc.shot("category-preset-desktop");
    await pc.visit("/index.html");await pc.on("/index.html");await pc.sync();
    await phone.sync();await until(async()=>JSON.stringify(await categories(phone))===JSON.stringify(expandedPreset),"Preset hierarchy did not sync",40000);
    await phone.viewport(390,844,true);await phone.visit("/categories.html");await phone.on("/categories.html");
    await until(()=>phone.js("!document.querySelector('#category-controls').disabled"),"Phone category controls unavailable");
    assert.ok(await phone.js("document.documentElement.scrollWidth<=document.documentElement.clientWidth"),"Preset page overflows");
    await phone.shot("category-preset-phone");
    await phone.visit("/index.html");await phone.on("/index.html");
    console.log("Category preset PASS: preview, cancel, apply, repeat, ledger preservation, mobile and second-device sync.");

    // Separate changes on both devices, one of them offline, come together.
    await phone.cdp("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await phone.command(spend(41000,"Phone offline"));await phone.sync("offline");
    await pc.command(spend(52000,"PC expense"));await pc.sync();
    await phone.cdp("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    const notes=async who=>(await who.ledger()).transactions.map(t=>t[2]);
    await until(async()=>(await notes(phone)).includes("PC expense"),"Merge did not reach the phone",40000);await phone.settled();
    await pc.sync();await until(async()=>(await notes(pc)).includes("Phone offline"),"Merge did not reach the PC",40000);
    assert.deepEqual(await pc.ledger(),await phone.ledger());
    console.log("Merge PASS: offline and online changes combined on both devices.");

    // The same item changed on both devices: nothing is overwritten until the person chooses.
    const edit=amount=>`b=>{const t=b.transactions.find(t=>t.note==="PC expense");return {type:"transaction.update",id:t.id,kind:"expense",amountMinor:${amount},date:t.date,note:t.note,categoryId:"food"};}`;
    await pc.fresh();await phone.fresh();await pc.settled();await phone.settled();
    await pc.command(edit(61000));await phone.command(edit(72000));await pc.sync();const revision=rows.get(mina.id).revision;await phone.sync("attention");
    await phone.wait("#account-keep-cloud");await phone.shot("account-conflict");assert.equal(rows.get(mina.id).revision,revision);
    await phone.click("#account-keep-cloud");await until(async()=>JSON.stringify(await phone.ledger())===JSON.stringify(await pc.ledger()),"Choice not applied",40000);
    await phone.settled();await phone.js("document.querySelector('#account-dialog').open||document.querySelector('#app-account').click()");await phone.wait("#account-discarded");
    console.log("Conflict PASS: no silent overwrite, chosen version applied, other version kept.");

    // A revoked session keeps the ledger readable.
    access.clear();refresh.clear();await phone.fresh();await phone.settled("attention");
    assert.ok((await phone.ledger()).transactions.length>20);await phone.js("document.querySelector('#app-account').click()");await phone.wait("#account-again");
    console.log("Revoked session PASS: ledger stays usable, sync asks to sign in.");

    // Another person on the same device never sees the first ledger.
    await phone.click("#account-sign-out");await phone.on("/welcome.html");await phone.visit("/history.html");await phone.on("/welcome.html");
    await phone.google(bao);await phone.wait("#welcome-ack");assert.equal(await phone.js("!!document.querySelector('#welcome-import')"),false);
    await phone.type("#welcome-passphrase","another synthetic passphrase");await phone.type("#welcome-repeat","another synthetic passphrase");await phone.js("document.querySelector('#welcome-ack').checked=true");
    await phone.click("#welcome-stage button[type=submit]");await phone.on("/index.html");await phone.settled();
    assert.deepEqual(await phone.ledger(),{accounts:0,transactions:[]});assert.equal(rows.size,2);
    assert.equal((await categories(phone)).length,11,"Another account must not receive the preset");
    assert.match(await phone.js("document.querySelector('#workspace-mode').textContent"),/bao@example\.test/);
    console.log("Separation PASS: second person starts empty, both cloud ledgers separate.");

    // Two-step verification and an open tab after signing out.
    await phone.js("document.querySelector('#app-account').click()");await phone.click("#account-sign-out");await phone.on("/welcome.html");
    await phone.google(an);await phone.wait("#welcome-code");await phone.type("#welcome-code","000000");await phone.click("#welcome-stage button[type=submit]");
    await until(()=>phone.js("document.querySelector('#welcome-status').dataset.state==='error'"),"Wrong code accepted");
    await phone.type("#welcome-code","123456");await phone.click("#welcome-stage button[type=submit]");await phone.wait("#welcome-ack");
    assert.equal(rows.has(an.id),false);await phone.click("#welcome-later");await phone.on("/index.html");await phone.settled("attention");
    assert.equal(rows.has(an.id),false,"Nothing may be uploaded without a passphrase");
    await phone.js("(()=>{const old=localStorage.getItem('mafiko.account.active');localStorage.removeItem('mafiko.account.active');window.dispatchEvent(new StorageEvent('storage',{key:'mafiko.account.active',oldValue:old,newValue:null}));})()");await phone.on("/welcome.html");
    console.log("Two-step PASS: wrong code refused; other tabs close with the account.");

    for(const width of [320,768,1440]){await phone.viewport(width,900,width<900);await delay(200);assert.ok(await phone.js("document.documentElement.scrollWidth<=document.documentElement.clientWidth"),"Welcome overflow "+width);}
    // Turning Google away must bring the person back, not leave them stuck.
    await phone.visit("/welcome.html?error=access_denied&state=x");await phone.wait("#welcome-google");await until(()=>phone.js("document.querySelector('#welcome-status').dataset.state==='error'"),"Denied sign-in not explained");
    // Chrome reports a skipped page animation when a redirect replaces the page; nothing else is tolerated.
    for(const browser of [pc,phone])assert.deepEqual(browser.exceptions.filter(text=>!text.includes("ViewTransition opt-in disabled")),[]);
    assert.ok([...pc.requests,...phone.requests].every(url=>[origin,project].some(base=>url.startsWith(base))||/^(?:data|blob|about):/.test(url)),"Unexpected host contacted");
    console.log("Google accounts smoke PASS.");
}finally{
    await pc?.close();await phone?.close();server?.closeAllConnections();server?.close();
    build({MAFIKO_CLOUD_CONFIG:process.env.MAFIKO_CLOUD_CONFIG??"",MAFIKO_MOBILE_SUPABASE_URL:"",MAFIKO_MOBILE_SUPABASE_PUBLISHABLE_KEY:""});
}
