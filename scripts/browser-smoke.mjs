// Real browser smoke tests. Uses the Chromium installation on CI, no npm dependency.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {createLocalServer} from "./serve.mjs";
import {mkdtemp,readFile,writeFile,mkdir,rm,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,extname,sep,join} from "node:path";
import {once} from "node:events";
const identityDir=await mkdtemp(join(tmpdir(),"mafiko-browser-identity-"));
const mockCloudConfig={url:"https://abcdefghijklmnopqrst.supabase.co",key:"sb_publishable_synthetic_mock"};
let mockCloudRow,mockCloudFactors=[],mockCloudProvider="email",mockGoogleChallenge;
const backupBrowserFactor="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const browserFactorId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",browserChallenge="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const browserAal2=()=>"e30."+Buffer.from(JSON.stringify({sub:"12345678-1234-4234-8234-123456789abc",iss:mockCloudConfig.url+"/auth/v1",aal:"aal2",exp:Math.floor(Date.now()/1000)+600})).toString("base64url")+".synthetic";
const mockCloud=async(url,options)=>{
    if(url.startsWith(mockCloudConfig.url+"/rest/v1/")){
        assert.equal(options.headers.Authorization,"Bearer synthetic-browser-token");
        if(url.endsWith("/rpc/mafiko_write_ledger")){
            const input=JSON.parse(options.body);assert.equal(input.expected_revision,mockCloudRow?.revision??0);
            mockCloudRow={owner_id:"12345678-1234-4234-8234-123456789abc",revision:input.expected_revision+1,digest:createHash("sha256").update(input.encrypted_envelope).digest("hex"),updated_at:"2026-12-16T00:00:00Z",envelope:input.encrypted_envelope};
            return Response.json([{revision:mockCloudRow.revision,digest:mockCloudRow.digest,updated_at:mockCloudRow.updated_at}]);
        }
        return Response.json(mockCloudRow?[mockCloudRow]:[]);
    }
    assert.ok(url.startsWith(mockCloudConfig.url+"/auth/v1/"));
    if(url.endsWith("/otp"))return Response.json({});
    if(url.endsWith("/token?grant_type=pkce")){
        const input=JSON.parse(options.body);assert.equal(input.auth_code,"synthetic-browser-google");
        assert.equal(createHash("sha256").update(input.code_verifier).digest("base64url"),mockGoogleChallenge);
        mockCloudProvider="google";
        return Response.json({access_token:"synthetic-browser-token",token_type:"bearer",expires_in:600});
    }
    if(url.endsWith("/factors")){
        const {friendly_name}=JSON.parse(options.body),id=mockCloudFactors.length?backupBrowserFactor:browserFactorId;
        mockCloudFactors.push({id,factor_type:"totp",status:"unverified",friendly_name});
        return Response.json({id,totp:{secret:"JBSWY3DPEHPK3PXP"}});
    }
    if(url.endsWith("/challenge"))return Response.json({id:browserChallenge});
    if(url.endsWith("/factors/"+browserFactorId+"/verify")||url.endsWith("/factors/"+backupBrowserFactor+"/verify")){
        const input=JSON.parse(options.body),id=url.split("/").at(-2);assert.equal(input.challenge_id,browserChallenge);
        const factor=mockCloudFactors.find(f=>f.id===id);
        if(!factor||input.code!==(id===browserFactorId?"123456":"654321"))return Response.json({}, {status:400});
        factor.status="verified";
        return Response.json({access_token:browserAal2(),token_type:"bearer",expires_in:600});
    }
    if(url.endsWith("/factors/"+browserFactorId)&&options.method==="DELETE"){
        mockCloudFactors=mockCloudFactors.filter(f=>f.id!==browserFactorId);return Response.json({id:browserFactorId});
    }
    if(url.endsWith("/logout?scope=global"))return new Response(null,{status:204});
    if(url.endsWith("/verify")){
        assert.deepEqual(JSON.parse(options.body),{email:"smoke@example.test",token:"123456",type:"email"});
        mockCloudProvider="email";
        return Response.json({access_token:"synthetic-browser-token",token_type:"bearer",expires_in:600});
    }
    if(url.endsWith("/user"))return Response.json({id:"12345678-1234-4234-8234-123456789abc",email:"smoke@example.test",email_confirmed_at:"2026-01-01",is_anonymous:false,app_metadata:{provider:mockCloudProvider},factors:mockCloudFactors});
    throw Error("Unexpected mock cloud request");
};
const makeServer=()=>createLocalServer({enableAccounts:true,accountOptions:{dir:identityDir},enableLedger:true,ledgerOptions:{dir:join(identityDir,"finance")},cloudOptions:{config:mockCloudConfig,fetcher:mockCloud}});
let server=makeServer();
server.listen(0,"127.0.0.1");await once(server,"listening");
const port=server.address().port,origin="http://127.0.0.1:"+port;
// Test-only fixture restarts: Chromium can leave active/speculative sockets
// open. No financial user sessions are present at the update stage. Close
// every synthetic HTTP connection rather than waiting indefinitely.
async function stopServer(instance){
    if(!instance?.listening)return;
    await new Promise((ok,fail)=>{
        const timer=setTimeout(()=>fail(Error("Synthetic HTTP server did not close in 10s")),10000);
        instance.close(error=>{clearTimeout(timer);error?fail(error):ok();});
        instance.closeAllConnections();
    });
}
async function restartServer(){
    await stopServer(server);
    server=makeServer();server.listen(port,"127.0.0.1");await once(server,"listening");
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,message,ms=12000){
    const start=Date.now();let error;
    while(Date.now()-start<ms){try{const result=await fn();if(result)return result;}catch(e){error=e;}await delay(80);}
    throw new Error(message+(error?": "+error.message:""));
}
async function stopChrome(instance){
    if(!instance)return;
    const {child,profile}=instance;
    if(child.exitCode===null&&child.signalCode===null&&child.pid){
        const done=once(child,"exit").catch(()=>{});
        child.kill();
        await Promise.race([done,delay(2000)]);
        if(child.exitCode===null&&child.signalCode===null){child.kill("SIGKILL");await Promise.race([done,delay(2000)]);}
    }
    await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(e=>console.warn("Chrome profile cleanup:",e.message));
}
async function launchChrome(){
    // Retry only process startup, never a failed assertion. Fresh profile per attempt.
    for(let attempt=1;attempt<=2;attempt++){
        const profile=await mkdtemp(join(tmpdir(),"mafiko-ui-"));
        const child=spawn(process.env.CHROME_BIN||"google-chrome",["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--host-resolver-rules=MAP challenges.cloudflare.com ~NOTFOUND","--no-first-run","--no-default-browser-check","--user-data-dir="+profile,"--remote-debugging-port=0","about:blank"],{stdio:["ignore","ignore","pipe"]});
        let stderr="",spawnError;
        child.stderr.on("data",chunk=>{stderr=(stderr+chunk.toString()).slice(-16000);});
        child.on("error",e=>{spawnError=e;});
        try{
            const deadline=Date.now()+30000;
            let port;
            while(Date.now()<deadline){
                if(spawnError)throw spawnError;
                if(child.exitCode!==null||child.signalCode!==null)throw new Error("Chrome exited: "+child.exitCode+" / "+child.signalCode);
                try{port=Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]);}catch{}
                if(Number.isInteger(port)&&port>0)break;
                await delay(100);
            }
            if(!port)throw new Error("Chrome did not create DevToolsActivePort in 30s");
            const target=await until(async()=>(await (await fetch("http://127.0.0.1:"+port+"/json/list",{signal:AbortSignal.timeout(2000)})).json()).find(t=>t.type==="page"),"No Chrome page");
            console.log("Chrome ready on attempt "+attempt);
            return {child,profile,target};
        }catch(e){
            console.warn("Chrome startup attempt "+attempt+" failed:",e.message,"\nChrome stderr:\n"+stderr);
            await stopChrome({child,profile});
            if(attempt===2)throw e;
        }
    }
}
let instance,mobileServer,captchaServer;
let ws,seq=0;const pending=new Map(),exceptions=[];
try{
    instance=await launchChrome();
    const {target}=instance;
    ws=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok,fail)=>{ws.addEventListener("open",ok,{once:true});ws.addEventListener("error",fail,{once:true});});
    ws.addEventListener("message",e=>{
        const m=JSON.parse(e.data);
        if(m.id){const cb=pending.get(m.id);if(cb){pending.delete(m.id);m.error?cb.reject(new Error(m.error.message)):cb.resolve(m.result);}}
        if(m.method==="Runtime.exceptionThrown")exceptions.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);
    });
    ws.addEventListener("close",()=>{
        for(const callback of pending.values())callback.reject(Error("Chrome DevTools connection closed"));
        pending.clear();
    });
    const cdp=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
        const id=++seq;
        // A promised CDP evaluation must not consume the entire workflow TTL.
        const timer=setTimeout(()=>{pending.delete(id);reject(Error("Chrome DevTools timed out: "+method));},45000);
        const finish=callback=>value=>{clearTimeout(timer);callback(value);};
        pending.set(id,{resolve:finish(resolve),reject:finish(reject)});
        try{ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));}
        catch(error){pending.delete(id);clearTimeout(timer);reject(error);}
    });
    async function js(expression){
        const r=await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
        if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);
        return r.result.value;
    }
    await cdp("Page.enable");await cdp("Runtime.enable");
    const viewport=async(width,height,mobile=false)=>cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});
    const assertKuvkoFooter=async()=>{
        await until(()=>js(`(() => {
            const footer=document.querySelector('footer.kuvko-footer');
            if(!footer||footer.getAttribute('aria-label')!=='by KUVKO'||footer.textContent.trim()!=='by KUVKO')return false;
            const images=[...footer.querySelectorAll('img')];
            const visible=images.filter(img=>getComputedStyle(img).display!=='none');
            const dark=getComputedStyle(document.documentElement).colorScheme==='dark';
            return images.length===2&&visible.length===1&&visible[0].naturalWidth>0&&
                visible[0].getAttribute('src')==='/assets/brand/svg/kuvko-symbol-small-'+(dark?'on-dark':'color')+'.svg'&&
                visible[0].getBoundingClientRect().width===24;
        })()`),"KUVKO footer missing, incorrect theme variant, or broken image");
    };
    const navigationMetrics=[];
    const navigate=async(path,base=origin)=>{
        const previous=await js("performance.timeOrigin");
        await cdp("Page.navigate",{url:base+"/"+path});
        await until(()=>js("location.pathname.endsWith("+JSON.stringify("/"+path.split("?")[0])+ ") && document.readyState==='complete' && document.body.classList.contains('shell-ready') && document.body.dataset.boot==='ready' && performance.timeOrigin!=="+previous),"Page did not initialize: "+path);
        await delay(200);
        assert.equal(await js("document.querySelectorAll('#app-nav a[aria-current=page]').length"),1,path+" active navigation");
        assert.equal(await js("document.querySelectorAll('#app-nav .nav-link').length"),13,path+" nav entries");
        await assertKuvkoFooter();
        assert.equal(await js("document.querySelector('.brand-logo').getAttribute('src')"),"./assets/mafiko-mark.svg");
        assert.equal(await js("document.querySelector('link[rel=icon]').getAttribute('href')"),"./assets/mafiko-mark.svg");
        const duplicate=await js("Array.from(document.querySelectorAll('[id]')).map(e=>e.id).filter((id,i,a)=>a.indexOf(id)!==i)");
        assert.deepEqual(duplicate,[],path+" duplicate IDs");
        navigationMetrics.push({path,...await js("(()=>{const n=performance.getEntriesByType('navigation')[0];return {width:innerWidth,language:document.documentElement.lang,loadMs:n.loadEventEnd,domInteractiveMs:n.domInteractive,resourceBytes:performance.getEntriesByType('resource').reduce((sum,r)=>sum+r.transferSize,0)}})()")});
    };
    const change=(selector,value)=>js("(()=>{const e=document.querySelector("+JSON.stringify(selector)+");e.value="+JSON.stringify(value)+";e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    const click=selector=>js("document.querySelector("+JSON.stringify(selector)+").click()");
    // Appearance is previewed first and saved only by Apply.
    const appearance=async(name,value)=>{
        await click("#app-appearance");
        await js("(()=>{const e=document.querySelector("+JSON.stringify("input[name=app-"+name+"][value="+value+"]")+");if(!e.checked)e.click();})()");
        await js("(()=>{const e=document.querySelector('#appearance-apply');if(e.disabled)document.querySelector('#appearance-cancel').click();else e.click();})()");
        await until(()=>js("!document.querySelector('#appearance-dialog').open"),"Appearance dialog did not close");
    };
    async function screenshot(name){
        await delay(350); // capture settled theme, modal and page animations
        const r=await cdp("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
        await mkdir("ui-smoke",{recursive:true});await writeFile("ui-smoke/"+name+".png",Buffer.from(r.data,"base64"));
    }
    const pages=["index.html","account-demo.html","transactions.html","budgets.html","loans.html","savings.html","goals.html","recurring.html","adjustments.html","categories.html","integrity.html","history.html"];
    await viewport(1440,900);
    // Regression: missing compiled shell must not leave a blank, unnavigable page.
    await cdp("Network.enable");
    await cdp("Network.setCacheDisabled",{cacheDisabled:true});
    await cdp("Network.setBlockedURLs",{urls:["*dist-web/presentation/shared/app-shell.js*"]});
    await cdp("Page.navigate",{url:origin+"/index.html"});
    await until(()=>js("document.body?.dataset.boot==='failed'"),"Missing-build warning not shown");
    assert.equal(await js("document.querySelector('#boot-status').hidden"),false);
    assert.equal(await js("document.querySelectorAll('#app-nav a').length"),13);
    await screenshot("missing-build-recovery");
    const bootLanguage=await js("document.documentElement.lang");
    assert.ok(["vi","en"].includes(bootLanguage));
    assert.equal(await js("document.querySelector('#boot-status strong').textContent"),bootLanguage==="en"?"MafiKO could not start":"Không khởi động được MafiKO");
    await cdp("Network.setBlockedURLs",{urls:[]});
    await cdp("Network.setCacheDisabled",{cacheDisabled:false});
    await navigate("index.html");
    await until(()=>js("!document.querySelector('#welcome').hidden"),"Empty dashboard welcome not shown");
    await until(()=>js("document.querySelector('.welcome-visual img').naturalWidth>0"),"Welcome image did not load");
    await until(()=>js("!!document.querySelector('#runtime-check')"),"Runtime panel not rendered");
    assert.equal(await js("document.querySelector('#runtime-status').dataset.state"),"idle");
    await click("#runtime-check");
    await until(()=>js("document.querySelector('#runtime-status').dataset.state==='ready'"),"Local runtime diagnostic failed");
    assert.equal(await js("document.querySelectorAll('#runtime-providers li').length"),3);
    await click("#session-open");
    await until(()=>js("document.querySelector('#session-status').dataset.state==='active'"),"Local session creation failed");
    assert.ok(await js("!document.cookie.includes('mafiko_runtime_session')"));
    await navigate("index.html");
    await until(()=>js("!!document.querySelector('#session-verify')"),"Session controls missing after reload");
    await click("#session-verify");
    await until(()=>js("document.querySelector('#session-status').dataset.state==='active'"),"Session did not survive page navigation");
    await click("#session-close");
    await until(()=>js("document.querySelector('#session-status').dataset.state==='inactive'"),"Session revocation failed");
    await until(()=>js("!!document.querySelector('#automation-refresh')"),"Browser reminders missing");
    await click("#automation-refresh");
    await until(()=>js("document.querySelector('#automation-status').dataset.state==='ready'"),"Browser reminders failed");
    await until(()=>js("!!document.querySelector('#ai-prepare')"),"AI panel missing");
    assert.equal(await js("document.querySelector('#ai-preview').hidden"),true);
    await click("#ai-prepare");
    await until(()=>js("!document.querySelector('#ai-preview').hidden"),"Local AI preview missing");
    assert.equal(await js("document.querySelector('#ai-copy').disabled"),true);
    assert.match(await js("document.querySelector('#ai-preview').value"),/currencyTotals/);
    await js("document.querySelector('#ai-consent').click()");
    assert.equal(await js("document.querySelector('#ai-copy').disabled"),false);
    await click("#ai-clear");assert.equal(await js("document.querySelector('#ai-copy').disabled"),true);
    assert.equal(await js("document.querySelector('#ai-preview').value"),"");
    await click("#ai-direct-check");
    await until(()=>js("document.querySelector('#ai-direct-status').textContent.includes('--ai')"),"Default AI runtime should be disabled");
    assert.equal(await js("document.querySelector('#ai-direct-send').hidden"),true);
    await until(()=>js("!!document.querySelector('#identity-check')"),"Identity panel missing");
    await click("#identity-check");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Local account status missing");
    await change("#identity-handle","smoke-user");await change("#identity-password","synthetic identity password");
    await js("window.confirm=()=>true;document.querySelector('#identity-register').click()");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Local account registration failed");
    assert.equal(await js("document.querySelector('#identity-password').value"),"");
    assert.equal(await js("document.querySelector('#identity-google').disabled"),true);
    assert.equal(await js("document.querySelector('#welcome').hidden"),false);
    await screenshot("account-identity-local");
    await navigate("index.html");await until(()=>js("!!document.querySelector('#identity-check')"),"Identity panel missing after navigation");
    await click("#identity-check");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Local account session lost");
    await click("#identity-list-sessions");
    await until(()=>js("document.querySelector('#identity-sessions').children.length===1"),"Session list missing");
    await change("#identity-old-password","synthetic identity password");
    await change("#identity-new-password","synthetic changed password");
    await change("#identity-confirm-password","synthetic changed password");
    await js("window.confirm=()=>true;document.querySelector('#identity-change-password').click()");
    await until(()=>js("document.querySelector('#identity-status').textContent.includes('Password changed')"),"Local password change failed");
    assert.equal(await js("document.querySelector('#identity-new-password').value"),"");
    await change("#identity-handle","smoke-user");await change("#identity-password","synthetic changed password");
    await click("#identity-login");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Login after password change failed");
    await screenshot("account-security");
    // Real local 2FA UI: manual Authenticator setup, recovery, and explicit disable.
    await js("document.querySelector('#identity-mfa').open=true");
    await change("#identity-mfa-password","synthetic changed password");
    await click("#identity-mfa-start");
    await until(()=>js("document.querySelector('#identity-mfa-setup-key').textContent.length===32"),"MFA setup key missing");
    const mfaKey=await js("document.querySelector('#identity-mfa-setup-key').textContent");
    const mfaBytes=(()=>{let value=0,bits=0;const bytes=[];for(const c of mfaKey){value=(value<<5)|"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);bits+=5;if(bits>=8){bits-=8;bytes.push((value>>>bits)&255);}}return Buffer.from(bytes);})();
    const {hotp}=await import("../runtime/accounts/totp.mjs");
    const mfaCode=hotp(mfaBytes,Math.floor(Date.now()/30000));mfaBytes.fill(0);
    await change("#identity-mfa-confirm-code",mfaCode);
    await js("window.confirm=()=>true;document.querySelector('#identity-mfa-confirm').click()");
    await until(()=>js("document.querySelector('#identity-mfa-recovery-codes').textContent.trim().split('\\n').length===10"),"MFA recovery codes missing");
    const mfaRecovery=(await js("document.querySelector('#identity-mfa-recovery-codes').textContent")).split("\n");
    assert.equal(await js("document.querySelector('#identity-mfa-setup-key').textContent"),"");
    await click("#identity-mfa-dismiss");
    assert.equal(await js("document.querySelector('#identity-mfa-recovery-codes').textContent"),"");
    await screenshot("account-mfa-enabled");
    await click("#identity-logout");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"MFA sign-out failed");
    await change("#identity-handle","smoke-user");await change("#identity-password","synthetic changed password");await click("#identity-login");
    await until(()=>js("document.querySelector('#identity-status').textContent.includes('Google Authenticator or recovery code')"),"Password-only MFA login not blocked");
    await change("#identity-password","synthetic changed password");await change("#identity-mfa-code",mfaRecovery[0]);await click("#identity-login");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Recovery login failed");
    assert.equal(await js("document.querySelector('#identity-mfa-code').value"),"");
    await js("document.querySelector('#identity-mfa').open=true");
    await change("#identity-mfa-password","synthetic changed password");await change("#identity-mfa-disable-code",mfaRecovery[1]);
    await click("#identity-mfa-disable");
    await until(()=>js("document.querySelector('#identity-status').textContent.includes('2FA disabled')"),"MFA disable failed");
    await change("#identity-password","synthetic changed password");await click("#identity-login");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Login after MFA disable failed");
    console.log("Local MFA UI smoke PASS: setup, recovery display/clear, password-only denial, recovery login and disable.");
    await click("#identity-logout");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Local logout failed");
    assert.equal(await js("document.querySelector('#identity-google').disabled"),false);
    await click("#identity-email");
    await change("#identity-cloud-email","smoke@example.test");
    await click("#identity-send-code");
    await until(()=>js("document.querySelector('#identity-status').textContent.includes('Code requested')"),"Mock email OTP request failed");
    await change("#identity-cloud-code","123456");await click("#identity-verify-code");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Mock email OTP login failed");
    assert.match(await js("document.querySelector('#identity-status').textContent"),/smoke@example\.test/);
    assert.equal(await js("document.querySelector('#identity-cloud-code').value"),"");
    assert.equal(await js("document.querySelector('#welcome').hidden"),false);
    await click("#identity-cloud-probe");
    await until(()=>js("document.querySelector('#identity-cloud-probe-status').dataset.state==='ready'"),"Cloud storage probe failed");
    assert.match(await js("document.querySelector('#identity-cloud-probe-status').textContent"),/no cloud ledger yet/);
    await screenshot("account-identity-email");
    // Synthetic test setup initializes only this cloud identity's SQLite ledger.
    assert.equal(await js(`(async()=>{const s=(await (await fetch('/api/v1/account/status',{headers:{'X-MafiKO-Client':'1'}})).json()).session;const {openDatabase}=await import('/dist-web/storage/database.js');const {createBackup}=await import('/dist-web/storage/backup.js');const db=await openDatabase();const b=await createBackup(db);db.close();return (await fetch('/api/v1/account/ledger/initialize',{method:'POST',headers:{'X-MafiKO-Client':'1','Content-Type':'application/json','X-MafiKO-Account-CSRF':s.csrf},body:JSON.stringify({confirm:true,backup:b})})).status;})()`),201);
    await click("#cloud-sync-preview");
    await until(()=>js("document.querySelector('#cloud-sync-status').dataset.state==='preview'"),"Cloud sync preview missing");
    await change("#cloud-sync-password","synthetic browser sync passphrase");await change("#cloud-sync-confirm-password","synthetic browser sync passphrase");
    await js("window.confirm=()=>true;document.querySelector('#cloud-sync-apply').click()");
    await until(()=>js("document.querySelector('#cloud-sync-status').dataset.state==='synced'"),"Cloud sync upload failed",30000);
    assert.equal(mockCloudRow.revision,1);
    await change("#cloud-sync-password","synthetic browser sync passphrase");await click("#cloud-sync-preview");
    await until(()=>js("document.querySelector('#cloud-sync-status').dataset.state==='identical'"),"Cloud sync readback mismatch",30000);
    await js("window.confirm=()=>true;document.querySelector('#cloud-sync-save-base').click()");
    await until(()=>js("document.querySelector('#cloud-sync-status').dataset.state==='base-saved'"),"Common sync base save failed");
    await screenshot("cloud-sync-verified");
    // Independent audited edits on the desktop and the synthetic remote device.
    assert.equal(await js(`(async()=>{const s=(await (await fetch('/api/v1/account/status',{headers:{'X-MafiKO-Client':'1'}})).json()).session;return (await fetch('/api/v1/account/ledger/command',{method:'POST',headers:{'X-MafiKO-Client':'1','Content-Type':'application/json','X-MafiKO-Account-CSRF':s.csrf},body:JSON.stringify({confirm:true,expectedRevision:1,command:{type:'account.create',name:'Merge PC',kind:'cash',currency:'VND',openingBalanceMinor:100000,openingBalanceDate:'2026-12-15'}})})).status;})()`),200);
    const {unlockBackup,protectBackup}=await import("../dist-web/storage/protected-backup.js");
    const {applySharedCommand}=await import("../dist-web/application/commands/shared-ledger-command.js");
    const remoteSource=JSON.parse(await unlockBackup(mockCloudRow.envelope,"synthetic browser sync passphrase"));
    let remoteSequence=0;
    const remoteEdited=applySharedCommand(remoteSource,{type:"account.create",name:"Merge cloud",kind:"cash",currency:"VND",openingBalanceMinor:200000,openingBalanceDate:"2026-12-15"},{at:"2026-12-16T00:00:00.000Z",maxDate:"2026-12-16",id:()=>"remote-merge-"+(++remoteSequence)});
    const remoteEnvelope=await protectBackup(JSON.stringify(remoteEdited),"synthetic browser sync passphrase");
    mockCloudRow={...mockCloudRow,revision:2,envelope:remoteEnvelope,digest:createHash("sha256").update(remoteEnvelope).digest("hex")};
    await change("#cloud-sync-password","synthetic browser sync passphrase");await click("#cloud-sync-preview");
    await until(()=>js("document.querySelector('#cloud-sync-status').dataset.state==='preview' && Array.from(document.querySelector('#cloud-sync-direction').options).some(o=>o.value==='merge')"),"Three-way merge preview missing",30000);
    assert.match(await js("document.querySelector('#cloud-sync-summary').textContent"),/300000 VND/);
    await change("#cloud-sync-direction","merge");
    assert.equal(await js("document.querySelector('#cloud-sync-apply').disabled"),true);
    const mergeDownloads=join(instance.profile,"merge-downloads");await mkdir(mergeDownloads,{recursive:true});
    await cdp("Page.setDownloadBehavior",{behavior:"allow",downloadPath:mergeDownloads});
    await change("#cloud-sync-password","synthetic merge safety passphrase");await click("#cloud-sync-backup");
    const mergeFile=await until(async()=>{const names=await readdir(mergeDownloads);return names.find(n=>n.startsWith("mafiko-sync-safety-")&&n.endsWith(".json"));},"Merge safety file missing",30000);
    const mergeDoc=await cdp("DOM.getDocument");
    const mergeNode=await cdp("DOM.querySelector",{nodeId:mergeDoc.root.nodeId,selector:"#cloud-sync-verify-file"});
    await cdp("DOM.setFileInputFiles",{nodeId:mergeNode.nodeId,files:[join(mergeDownloads,mergeFile)]});
    await click("#cloud-sync-verify");
    await until(()=>js("document.querySelector('#cloud-sync-status').dataset.state==='verified'"),"Merge safety verification failed");
    await js("window.confirm=()=>true;document.querySelector('#cloud-sync-apply').click()");
    await until(()=>js("document.querySelector('#cloud-sync-status').dataset.state==='merged'"),"Merged local ledger not verified",30000);
    assert.equal(mockCloudRow.revision,2);
    assert.equal(mockCloudRow.envelope,remoteEnvelope);
    const mergeEvidence=await js(`(async()=>{const s=(await (await fetch('/api/v1/account/status',{headers:{'X-MafiKO-Client':'1'}})).json()).session;const l=(await (await fetch('/api/v1/account/ledger/read',{method:'POST',headers:{'X-MafiKO-Client':'1','Content-Type':'application/json','X-MafiKO-Account-CSRF':s.csrf},body:'{}'})).json()).ledger;return {revision:l.revision,names:l.backup.accounts.map(a=>a.name).sort(),history:l.backup.recordHistory.length};})()`);
    assert.deepEqual(mergeEvidence,{revision:3,names:["Merge PC","Merge cloud"],history:2});
    await screenshot("cloud-sync-merged");
    await click("#identity-logout");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Mock cloud logout failed");
    assert.equal(await js("document.querySelector('#identity-cloud-probe-status').textContent"),"");
    assert.equal(await js("document.querySelector('#cloud-sync').hidden"),true);
    assert.equal(await js("document.querySelector('#cloud-sync-summary').children.length"),0);
    // Complete a provider-synthetic Google redirect via real browser
    // navigation and the dashboard's same-origin completion POST.
    const googleStart=await js(`(async()=>{const r=await fetch('/api/v1/account/cloud/google',{method:'POST',headers:{'X-MafiKO-Client':'1','Content-Type':'application/json'},body:'{}'});return (await r.json()).authorizationUrl;})()`);
    const googleAuth=new URL(googleStart);mockGoogleChallenge=googleAuth.searchParams.get("code_challenge");
    const googleCallback=new URL(googleAuth.searchParams.get("redirect_to"));googleCallback.searchParams.set("code","synthetic-browser-google");
    const previousOrigin=await js("performance.timeOrigin");
    await cdp("Page.navigate",{url:googleCallback.href});
    await until(()=>js("performance.timeOrigin!=="+previousOrigin+" && location.pathname==='/index.html' && document.querySelector('#identity-status')?.dataset.state==='active' && document.querySelector('#identity-status').textContent.includes('(google)')"),"Google callback completion failed",20000);
    assert.equal(await js("!location.search.includes('receipt') && !location.search.includes('account=') && !location.search.includes('code=')"),true);
    const authCookies=(await cdp("Network.getCookies",{urls:[origin+"/api/v1/account/status"]})).cookies;
    const accountCookie=authCookies.find(c=>c.name==="mafiko_account_session");
    assert.equal(accountCookie?.httpOnly,true);assert.equal(accountCookie?.sameSite,"Strict");
    assert.equal(authCookies.some(c=>c.name==="mafiko_oauth_flow"),false);
    await click("#identity-logout");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Google session logout failed");
    console.log("Google OAuth UI smoke PASS: two-stage completion, clean callback URL and HttpOnly cookies (mock provider).");
    // Cloud 2FA browser UI: setup with synthetic key, then require a new
    // provider challenge on subsequent email sign-in.
    await click("#identity-email");await change("#identity-cloud-email","smoke@example.test");await change("#identity-cloud-code","123456");await click("#identity-verify-code");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Cloud MFA setup login failed");
    await js("window.confirm=()=>true;document.querySelector('#identity-cloud-mfa-start').click()");
    await until(()=>js("document.querySelector('#identity-cloud-mfa code').textContent==='JBSWY3DPEHPK3PXP'"),"Cloud MFA setup key unavailable");
    await change("#identity-cloud-mfa-code","123456");await click("#identity-cloud-mfa-confirm");
    await until(()=>js("!document.querySelector('#identity-cloud-mfa-start').hidden && document.querySelector('#identity-cloud-device-proof').options.length===1 && !document.querySelector('#identity-cloud-mfa code').textContent && document.querySelector('#identity-status').dataset.state==='active'"),"Cloud MFA setup did not confirm");
    await click("#identity-logout");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Cloud MFA logout failed");
    await click("#identity-email");await change("#identity-cloud-email","smoke@example.test");await change("#identity-cloud-code","123456");await click("#identity-verify-code");
    await until(()=>js("!document.querySelector('#identity-cloud-mfa').hidden && !document.querySelector('#identity-cloud-mfa-confirm').hidden && document.querySelector('#identity-status').dataset.state==='inactive'"),"Cloud MFA challenge missing");
    assert.equal(await js("document.querySelector('#identity-security').hidden"),true);
    assert.equal(await js("document.querySelector('#cloud-sync').hidden"),true);
    await change("#identity-cloud-mfa-code","000000");await click("#identity-cloud-mfa-confirm");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='error'"),"Wrong cloud MFA code accepted");
    await change("#identity-cloud-mfa-code","123456");await click("#identity-cloud-mfa-confirm");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Cloud MFA challenge failed");
    await click("#identity-logout");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Cloud MFA final logout failed");
    // Return with the primary authenticator, enroll a named backup using
    // a fresh primary code, then recover through the backup and remove primary.
    await click("#identity-email");await change("#identity-cloud-email","smoke@example.test");await change("#identity-cloud-code","123456");await click("#identity-verify-code");
    await until(()=>js("!document.querySelector('#identity-cloud-mfa-confirm').hidden"),"Recovery login challenge missing");
    await change("#identity-cloud-mfa-code","123456");await click("#identity-cloud-mfa-confirm");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Recovery primary login failed");
    await change("#identity-cloud-device-name","Backup phone");await change("#identity-cloud-device-code","123456");
    await click("#identity-cloud-mfa-start");
    await until(()=>js("document.querySelector('#identity-cloud-mfa code').textContent==='JBSWY3DPEHPK3PXP'"),"Backup setup key unavailable");
    await change("#identity-cloud-mfa-code","654321");await click("#identity-cloud-mfa-confirm");
    await until(()=>js("document.querySelector('#identity-cloud-device-proof').options.length===2 && !document.querySelector('#identity-cloud-mfa code').textContent"),"Backup enrollment not reflected");
    await click("#identity-logout");await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Backup logout failed");
    await click("#identity-email");await change("#identity-cloud-email","smoke@example.test");await change("#identity-cloud-code","123456");await click("#identity-verify-code");
    await until(()=>js("Array.from(document.querySelector('#identity-cloud-mfa select[aria-label]').options).length===2"),"Backup login factors missing");
    await js(`document.querySelector('#identity-cloud-mfa select[aria-label]').value="${backupBrowserFactor}"`);
    await change("#identity-cloud-mfa-code","654321");await click("#identity-cloud-mfa-confirm");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Backup sign in failed");
    await change("#identity-cloud-device-proof",backupBrowserFactor);await change("#identity-cloud-device-target",browserFactorId);
    await change("#identity-cloud-device-code","654321");await click("#identity-cloud-device-remove");
    await until(()=>js("document.querySelector('#identity-status').textContent.includes('Device removed and sessions revoked')"),"Remove lost device failed");
    assert.deepEqual(mockCloudFactors.map(f=>f.id),[backupBrowserFactor]);
    console.log("Cloud MFA UI smoke PASS: enrollment, inactive pending session, wrong code, backup enrollment/sign-in and lost device removal.");
    await screenshot("dashboard-empty");
    await navigate("account-demo.html");
    await until(()=>js("!document.querySelector('#save').disabled"),"Account form not ready");
    const beforeLanguageReload=await js("performance.timeOrigin");
    await click("#app-language");
    assert.equal(await js("document.querySelector('#language-dialog').open"),true);
    assert.equal(await js("document.querySelectorAll('#language-dialog img.language-flag').length"),2);
    await until(()=>js("Array.from(document.querySelectorAll('#language-dialog img')).every(i=>i.complete&&i.naturalWidth>0)"),"Flag images did not load");
    await screenshot("language-menu");
    await click('#language-dialog [data-language="vi"]');
    await until(()=>js("performance.timeOrigin!=="+beforeLanguageReload+" && document.body?.dataset.boot==='ready' && !document.querySelector('#save').disabled && document.querySelector('#app-language').dataset.preference==='vi'"),"Language did not reload");
    await click("#app-appearance");assert.equal(await js("document.querySelector('#appearance-dialog').open"),true);
    await appearance("season","classic");
    await appearance("theme","light");
    await js("document.querySelector('#appearance-dialog').close()");
    assert.equal(await js("document.documentElement.dataset.theme"),"light");
    await change("#account-form [name=name]","Smoke Wallet");
    await change("#account-form [name=currency]","VND");
    await change("#account-form [name=balance]","1000000");
    await click("#save");
    await until(()=>js("document.querySelector('#accounts').textContent.includes('Smoke Wallet')"),"Account save failed");
    await navigate("transactions.html");
    await until(()=>js("!document.querySelector('#save').disabled"),"Transaction form not ready");
    await change("#entry-category","food");await change("#entry [name=amount]","100000");await change("#entry [name=note]","Smoke lunch");
    await click("#save");
    await until(()=>js("document.querySelector('#history').textContent.includes('Smoke lunch')"),"Transaction save failed");
    await js("(()=>{const e=document.querySelector('#history-search');e.value='no-match';e.dispatchEvent(new Event('input'));})()");
    assert.equal(await js("document.querySelectorAll('#history li:not([hidden])').length"),0);
    await js("(()=>{const e=document.querySelector('#history-search');e.value='Smoke lunch';e.dispatchEvent(new Event('input'));})()");
    assert.equal(await js("document.querySelectorAll('#history li:not([hidden])').length"),1);
    await screenshot("transactions-desktop");
    await navigate("account-demo.html");
    await until(()=>js("document.querySelector('.wallet-value')?.textContent?.includes('900')"),"Wallet balance not updated");
    assert.match(await js("document.querySelector('.wallet-value').textContent"),/900[.,\s]000/);
    await screenshot("accounts-desktop");
    await navigate("budgets.html");await screenshot("budgets-desktop");
    await navigate("index.html");
    await until(()=>js("!document.querySelector('#result').hidden"),"Dashboard did not read ledger");
    assert.equal(await js("document.querySelector('#currency').value"),"VND");
    assert.match(await js("document.querySelector('#worth').textContent"),/900[.,\s]000/);
    await until(()=>js("!!document.querySelector('#identity-check')"),"Account panel missing for shared ledger");
    await click("#identity-check");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Account form unavailable for shared ledger");
    await change("#identity-handle","smoke-user");await change("#identity-password","synthetic changed password");await click("#identity-login");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Shared ledger sign-in failed");
    await click("#shared-ledger-check");
    await until(()=>js("document.querySelector('#shared-ledger-status').dataset.state==='empty'"),"Expected no shared ledger");
    await click("#shared-ledger-prepare");
    await until(()=>js("document.querySelector('#shared-ledger-status').dataset.state==='preview'"),"Shared ledger preview failed");
    assert.match(await js("document.querySelector('#shared-ledger-summary').textContent"),/900000 VND/);
    assert.equal(await js("document.querySelector('#shared-ledger-initialize').hidden"),true);
    const migrationDownloads=join(instance.profile,"migration-downloads");await mkdir(migrationDownloads,{recursive:true});
    await cdp("Page.setDownloadBehavior",{behavior:"allow",downloadPath:migrationDownloads});
    await change("#migration-backup-password","synthetic migration password");await change("#migration-backup-confirm","synthetic migration password");
    await click("#migration-download");
    const migrationFile=await until(async()=>{const names=await readdir(migrationDownloads);return names.find(n=>n.startsWith("mafiko-migration-safety-")&&n.endsWith(".json"));},"Migration backup not downloaded",30000);
    const migrationText=await readFile(join(migrationDownloads,migrationFile),"utf8");
    assert.equal(JSON.parse(migrationText).app,"MafiKO-ProtectedBackup");
    assert.equal(await js("document.querySelector('#shared-ledger-initialize').hidden"),true);
    const migrationDoc=await cdp("DOM.getDocument");
    const migrationNode=await cdp("DOM.querySelector",{nodeId:migrationDoc.root.nodeId,selector:"#migration-verify-file"});
    await cdp("DOM.setFileInputFiles",{nodeId:migrationNode.nodeId,files:[join(migrationDownloads,migrationFile)]});
    await click("#migration-verify");
    await until(()=>js("document.querySelector('#migration-evidence').dataset.state==='verified'"),"Migration backup verification failed");
    await js("window.confirm=()=>true;document.querySelector('#shared-ledger-initialize').click()");
    await until(()=>js("document.querySelector('#shared-ledger-status').dataset.migration==='verified'"),"Shared ledger readback reconciliation failed");
    assert.equal(await js("document.querySelector('#shared-ledger-status').dataset.state"),"ready");
    assert.match(await js("document.querySelector('#shared-ledger-summary').textContent"),/900000 VND/);
    await until(()=>js("!document.querySelector('#shared-ledger-editor').hidden"),"Shared editor missing");
    await change("#shared-command-type","transaction.create");
    await change("#shared-command-kind","expense");await change("#shared-command-category","food");
    await change("#shared-command-amount","10000");await change("#shared-command-note","SQLite-only expense");
    await js("window.confirm=()=>true;document.querySelector('#shared-command-submit').click()");
    await until(()=>js("document.querySelector('#shared-ledger-status').dataset.revision==='2'"),"Shared SQLite write failed");
    assert.match(await js("document.querySelector('#shared-ledger-summary').textContent"),/890000 VND/);
    assert.match(await js("document.querySelector('#worth').textContent"),/900[.,\s]000/);
    await screenshot("account-shared-ledger");
    // Account mode uses the same route set, but never imports the old controllers.
    await navigate("index.html?workspace=shared");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.revision==='2'"),"Shared workspace did not load");
    await click("#automation-refresh");
    await until(()=>js("document.querySelector('#automation-status').dataset.state==='ready'"),"Shared reminders failed");
    assert.match(await js("document.querySelector('#automation-status').textContent"),/revision 2/);
    assert.equal(await js("document.querySelector('#shared-ledger-status').dataset.revision"),"2");
    await screenshot("automation-shared");
    await click("#ai-prepare");
    await until(()=>js("!document.querySelector('#ai-preview').hidden"),"Shared AI preview missing");
    assert.match(await js("document.querySelector('#ai-preview').value"),/"netWorth": "890000"/);
    assert.ok(!(await js("document.querySelector('#ai-preview').value")).includes("SQLite-only expense"));
    await click("#ai-clear");
    assert.equal(await js("document.querySelector('#ai-preview').value"),"");
    assert.equal(await js("document.body.dataset.workspace"),"shared");
    assert.equal(await js("document.querySelector('#worth')"),null);
    assert.match(await js("document.querySelector('#shared-ledger-summary').textContent"),/890000 VND/);
    assert.equal(await js("Array.from(document.querySelectorAll('#app-nav .nav-link')).every(a=>new URL(a.href).searchParams.get('workspace')==='shared')"),true);
    for(const page of pages){
        await navigate(page+"?workspace=shared");
        await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.revision==='2'"),"Shared data missing: "+page);
        assert.equal(await js("document.body.dataset.workspace"),"shared");
        assert.equal(await js("document.querySelector('#shared-workspace-view').hidden"),false);
        assert.ok(await js("document.querySelector('#shared-workspace-records').textContent.length>0"));
        assert.equal(await js("performance.getEntriesByType('resource').some(r=>/\\/storage\\/[a-z-]+-browser\\.js$/.test(r.name))"),false);
    }
    await navigate("budgets.html?workspace=shared");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.revision==='2'"),"Shared budget editor unavailable");
    await change("#advanced-command-type","budget.save");
    await change("#advanced-field-month","2026-12");await change("#advanced-field-currency","VND");await change("#advanced-field-categoryId","food");await change("#advanced-field-limitMinor","200000");
    await js("window.confirm=()=>true;document.querySelector('#advanced-command-submit').click()");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.revision==='3'"),"Shared budget save failed");
    assert.match(await js("document.querySelector('#shared-workspace-records').textContent"),/200[.,\\s]000/);
    assert.match(await js("document.querySelector('#shared-ledger-summary').textContent"),/890000 VND/);
    await navigate("transactions.html?workspace=shared");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.revision==='3'"),"Shared transactions unavailable");
    assert.match(await js("document.querySelector('#shared-workspace-records').textContent"),/SQLite-only expense/);
    assert.equal(await js("!!document.querySelector('#entry')"),false);
    const sharedDownloads=join(instance.profile,"shared-downloads");await mkdir(sharedDownloads,{recursive:true});
    await cdp("Page.setDownloadBehavior",{behavior:"allow",downloadPath:sharedDownloads});
    await change("#shared-backup-password","synthetic shared backup password");await change("#shared-backup-confirm","synthetic shared backup password");await click("#shared-backup-export");
    const sharedFile=await until(async()=>{const names=await readdir(sharedDownloads);return names.find(n=>n.startsWith("mafiko-sqlite-protected-")&&n.endsWith(".json"));},"SQLite encrypted backup not downloaded",30000);
    const sharedText=await readFile(join(sharedDownloads,sharedFile),"utf8");
    assert.equal(JSON.parse(sharedText).app,"MafiKO-ProtectedBackup");
    assert.ok(!sharedText.includes("SQLite-only expense"));
    const sharedEvidence=await js(`(async()=>{const {unlockBackup}=await import('/dist-web/storage/protected-backup.js');const {parseBackup}=await import('/dist-web/storage/restore.js');const {buildFinanceOverview}=await import('/dist-web/domain/finance/finance-overview.js');const b=parseBackup(await unlockBackup(${JSON.stringify(sharedText)},'synthetic shared backup password'));return {balance:buildFinanceOverview(b).currencyTotals[0].netWorthMinor,expense:b.transactions.some(t=>t.note==='SQLite-only expense'),history:b.recordHistory.length,budget:b.budgets.some(x=>x.month==='2026-12'&&x.limitMinor===200000)};})()`);
    assert.equal(sharedEvidence.balance,890000);assert.equal(sharedEvidence.expense,true);assert.ok(sharedEvidence.history>0);assert.equal(sharedEvidence.budget,true);
    await screenshot("unified-shared-transactions");
    await navigate("account-demo.html?workspace=shared");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.revision==='3'"),"Recovery workspace unavailable");
    await change("#shared-command-type","transaction.create");await change("#shared-command-kind","expense");await change("#shared-command-category","food");await change("#shared-command-amount","1000");await change("#shared-command-note","Before restore");
    await js("window.confirm=()=>true;document.querySelector('#shared-command-submit').click()");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.revision==='4'"),"Recovery test write failed");
    assert.match(await js("document.querySelector('#shared-ledger-summary').textContent"),/889000 VND/);
    const recoveryDocument=await cdp("DOM.getDocument");
    const recoveryNode=await cdp("DOM.querySelector",{nodeId:recoveryDocument.root.nodeId,selector:"#shared-restore-file"});
    await cdp("DOM.setFileInputFiles",{nodeId:recoveryNode.nodeId,files:[join(sharedDownloads,sharedFile)]});
    await change("#shared-restore-password","synthetic shared backup password");
    await click("#shared-restore-preview");
    await until(()=>js("!document.querySelector('#shared-restore-confirm').hidden"),"Encrypted restore preview missing",30000);
    assert.match(await js("document.querySelector('#shared-restore-diff').textContent"),/890000 VND/);
    await js("window.confirm=()=>true;document.querySelector('#shared-restore-confirm').click()");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.revision==='5'"),"Encrypted SQLite restore failed");
    assert.match(await js("document.querySelector('#shared-ledger-summary').textContent"),/890000 VND/);
    await click("#shared-restore-checkpoint");
    await until(()=>js("!document.querySelector('#shared-restore-confirm').hidden"),"Restore checkpoint preview missing");
    assert.match(await js("document.querySelector('#shared-restore-diff').textContent"),/889000 VND/);
    // SQLite vault requires a verified, separately password-protected recovery file.
    await click("#vault-setup-toggle");
    assert.equal(await js("document.querySelector('#vault-enable').disabled"),true);
    await change("#vault-backup-password","synthetic vault backup password");await change("#vault-backup-confirm","synthetic vault backup password");
    await click("#vault-download");
    const vaultFile=await until(async()=>{const names=await readdir(sharedDownloads);return names.find(n=>n.startsWith("mafiko-vault-safety-")&&n.endsWith(".json"));},"Vault safety backup not downloaded",30000);
    const vaultText=await readFile(join(sharedDownloads,vaultFile),"utf8");
    assert.equal(JSON.parse(vaultText).app,"MafiKO-ProtectedBackup");
    const vaultDoc=await cdp("DOM.getDocument"),vaultNode=await cdp("DOM.querySelector",{nodeId:vaultDoc.root.nodeId,selector:"#vault-file"});
    await cdp("DOM.setFileInputFiles",{nodeId:vaultNode.nodeId,files:[join(sharedDownloads,sharedFile)]});
    await click("#vault-verify");
    await until(()=>js("!document.querySelector('#vault-verify').disabled"),"Vault verification did not finish");
    assert.equal(await js("document.querySelector('#vault-enable').disabled"),true);
    await cdp("DOM.setFileInputFiles",{nodeId:vaultNode.nodeId,files:[join(sharedDownloads,vaultFile)]});
    await click("#vault-verify");
    await until(()=>js("!document.querySelector('#vault-enable').disabled"),"Vault safety file verification failed");
    await change("#vault-password","synthetic vault passphrase");await change("#vault-confirm","synthetic vault passphrase");
    await js("window.confirm=()=>true;document.querySelector('#vault-enable').click()");
    await until(()=>js("document.querySelector('#vault-setup-toggle').parentElement.hidden && document.querySelector('#shared-ledger-status').dataset.state==='ready'"),"Vault activation failed");
    await click("#identity-logout");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Vault sign out failed");
    await change("#identity-handle","smoke-user");await change("#identity-password","synthetic changed password");await click("#identity-login");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.state==='locked'"),"Vault not locked after new sign-in");
    assert.equal(await js("document.querySelector('#shared-ledger-summary').children.length"),0);
    await change("#vault-unlock-password","synthetic incorrect passphrase");await click("#vault-unlock");
    await until(()=>js("!document.querySelector('#vault-unlock').disabled"),"Wrong vault passphrase did not finish");
    assert.equal(await js("document.querySelector('#shared-ledger-status').dataset.state"),"locked");
    await change("#vault-unlock-password","synthetic vault passphrase");await click("#vault-unlock");
    await until(()=>js("document.querySelector('#shared-ledger-status')?.dataset.state==='ready'"),"Vault unlock failed");
    assert.match(await js("document.querySelector('#shared-ledger-summary').textContent"),/890000 VND/);

    await screenshot("shared-ledger-recovery");
    await click("#identity-logout");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Shared workspace logout failed");
    assert.equal(await js("document.querySelector('#shared-workspace-view').hidden"),true);
    assert.equal(await js("document.querySelector('#shared-workspace-records').children.length"),0);
    assert.equal(await js("!!document.querySelector('#entry')"),false);
    await navigate("index.html");
    await until(()=>js("!document.querySelector('#result').hidden && !!document.querySelector('#identity-check')"),"Browser ledger and account controls did not load after switching workspace");
    assert.match(await js("document.querySelector('#worth').textContent"),/900[.,\s]000/);
    await click("#identity-check");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Browser mode account state missing");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"Shared ledger logout failed");
    assert.equal(await js("document.querySelector('#shared-ledger').hidden"),true);
    assert.equal(await js("document.querySelector('#shared-ledger-summary').children.length"),0);
    assert.match(await js("document.querySelector('#worth').textContent"),/900[.,\s]000/);
    await until(()=>js("document.querySelector('.brand-logo').naturalWidth>0"),"Logo did not load");
    assert.equal(await js("document.querySelectorAll('#worth-chart .worth-line').length"),1);
    await js("window.scrollTo(0,0)");
    assert.ok(await js("!!(document.querySelector('#result').compareDocumentPosition(document.querySelector('#identity-panel')) & Node.DOCUMENT_POSITION_FOLLOWING)"));
    assert.ok(await js("!document.querySelector('#dashboard-account-link').hidden && document.querySelector('#workspace-mode').parentElement.classList.contains('dashboard-context')"));
    await screenshot("dashboard-light-desktop");
    const seasonWorth=await js("document.querySelector('#worth').textContent");
    await click("#app-appearance");
    await js("document.querySelector('input[name=app-season][value=christmas]').click()");
    await until(()=>js("document.documentElement.dataset.season==='christmas'"),"Theme preview missing");
    assert.equal(await js("document.documentElement.dataset.theme"),"light");
    await screenshot("appearance-christmas");
    await click("#appearance-apply");
    assert.equal(await js("document.querySelector('#worth').textContent"),seasonWorth);
    assert.match(await js("getComputedStyle(document.querySelector('.hero .scene')).backgroundImage"),/christmas-banner\.webp/);
    const themeImage=await fetch(origin+"/assets/christmas-banner.webp");
    assert.equal(themeImage.status,200);assert.match(themeImage.headers.get("content-type"),/image\/webp/);await themeImage.arrayBuffer();
    await screenshot("dashboard-christmas-light");
    await navigate("account-demo.html");
    assert.equal(await js("document.documentElement.dataset.season"),"christmas");
    await navigate("index.html");
    await until(()=>js("!document.querySelector('#result').hidden"),"Seasonal dashboard not ready");
    await appearance("theme","dark");
    await screenshot("dashboard-christmas-dark");
    for(const width of [390,320]){
        await viewport(width,844,true);
        await js("window.scrollTo(0,0)");
        // A page transition briefly paints a snapshot as wide as the old window. Judge the settled page.
        await until(()=>js("document.documentElement.scrollWidth<=document.documentElement.clientWidth+2"),"Christmas horizontal overflow "+width);
        const filters=await js("(()=>{const month=document.querySelector('#month').getBoundingClientRect(),currency=document.querySelector('#currency').getBoundingClientRect(),trend=document.querySelector('#trend').getBoundingClientRect();return {monthWidth:month.width,monthBottom:month.bottom,currencyTop:currency.top,trendTop:trend.top,height:month.height};})()");
        assert.ok(filters.monthWidth>240&&filters.height>=44&&filters.monthBottom<filters.currencyTop&&Math.abs(filters.currencyTop-filters.trendTop)<2,"Responsive filters "+width+" "+JSON.stringify(filters));
        await screenshot("dashboard-christmas-mobile-"+width);
    }
    await viewport(1440,900);
    await appearance("season","classic");
    assert.equal(await js("document.documentElement.hasAttribute('data-season')"),false);
    assert.equal(await js("document.documentElement.dataset.theme"),"dark");
    await appearance("theme","dark");assert.equal(await js("document.documentElement.dataset.theme"),"dark");
    await assertKuvkoFooter();
    await screenshot("dashboard-dark-desktop");
    assert.equal(await js("getComputedStyle(document.querySelector('#status')).display"),"none");
    await click("#app-search");
    assert.equal(await js("document.querySelector('#app-palette').open"),true);
    await js("(()=>{const e=document.querySelector('#app-palette input');e.value='tiet kiem';e.dispatchEvent(new Event('input'));})()");
    assert.equal(await js("document.querySelector('#app-palette .palette-link').getAttribute('href')"),"./savings.html");
    await screenshot("command-palette");
    await js("document.querySelector('#app-palette').close()");
    const originBeforeLink=await js("performance.timeOrigin");
    await click('#app-nav a[href="./savings.html"]');
    await until(()=>js("location.pathname.endsWith('/savings.html')&&document.body?.dataset.boot==='ready'&&performance.timeOrigin!=="+originBeforeLink),"Link navigation failed");
    assert.equal(await js("document.querySelector('#app-nav [aria-current=page]').getAttribute('href')"),"./savings.html");
    for(const page of pages){
        await navigate(page);assert.equal(await js("document.documentElement.dataset.theme"),"dark",page+" theme persistence");
        if(page!=="index.html")assert.ok(await js("document.querySelectorAll('main .workspace-panel').length>0"),page+" workspace layout");
        if(!["index.html","account-demo.html","transactions.html","budgets.html"].includes(page))await screenshot("workspace-"+page.replace(".html",""));
    }
    await viewport(390,844,true);
    await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    for(const page of pages){
        await navigate(page);
        const widths=await js("({viewport:document.documentElement.clientWidth,body:document.documentElement.scrollWidth})");
        assert.ok(widths.body<=widths.viewport+2,page+" horizontal page overflow "+JSON.stringify(widths));
        assert.equal(await js("getComputedStyle(document.querySelector('#app-nav')).visibility"),"hidden",page+" mobile nav closed");
    }
    await navigate("index.html");await until(()=>js("!document.querySelector('#result').hidden"),"Mobile dashboard unavailable");
    await screenshot("dashboard-dark-mobile");
    assert.equal(await js("getComputedStyle(document.querySelector('#mobile-tabs')).display"),"grid");
    assert.equal(await js("document.querySelectorAll('#mobile-tabs .mobile-tab').length"),5);
    assert.ok(await js("Array.from(document.querySelectorAll('#mobile-tabs .mobile-tab')).every(e=>e.getBoundingClientRect().height>=44)"));
    assert.equal(await js("document.querySelector('#mobile-tabs [aria-current=page]').getAttribute('href')"),"./index.html");
    await click("#mobile-more");
    await until(()=>js("document.querySelector('#mobile-tabs').inert && document.querySelector('#mobile-more').getAttribute('aria-expanded')==='true'"),"Mobile More did not open the drawer");
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    assert.equal(await js("document.querySelector('#mobile-tabs').inert"),false);
    const beforeMobileTab=await js("performance.timeOrigin");
    await click('#mobile-tabs a[href="./account-demo.html"]');
    await until(()=>js("location.pathname.endsWith('/account-demo.html')&&document.body?.dataset.boot==='ready'&&performance.timeOrigin!=="+beforeMobileTab),"Mobile wallet tab navigation failed");
    assert.equal(await js("document.querySelector('#mobile-tabs [aria-current=page]').getAttribute('href')"),"./account-demo.html");
    await navigate("index.html");
    assert.equal(await js("document.querySelector('#refresh').getAttribute('aria-label')"),"Tải lại");
    await click("#nav-toggle");await until(()=>js("getComputedStyle(document.querySelector('#app-nav')).visibility==='visible'"),"Mobile navigation did not open");
    assert.equal(await js("document.querySelector('#nav-toggle').getAttribute('aria-expanded')"),"true");
    await screenshot("mobile-navigation");
    assert.equal(await js("document.querySelector('main').inert"),true);
    assert.equal(await js("document.activeElement.id"),"nav-toggle");
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}))");
    assert.equal(await js("document.querySelector('#app-nav').contains(document.activeElement)"),true);
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    assert.equal(await js("document.querySelector('main').inert"),false);
    assert.equal(await js("document.activeElement.id"),"nav-toggle");
    await click("#nav-toggle");
    await click(".nav-shade");await until(()=>js("getComputedStyle(document.querySelector('#app-nav')).visibility==='hidden'"),"Mobile navigation did not close");
    assert.equal(await js("document.querySelector('.nav-shade').hidden"),true);
    await navigate("account-demo.html");await until(()=>js("!!document.querySelector('.wallet-value')"),"Mobile wallet not ready");await screenshot("accounts-mobile");
    await navigate("transactions.html");await until(()=>js("!document.querySelector('#save').disabled"),"Mobile transactions not ready");await screenshot("transactions-mobile");
    await navigate("index.html");
    // Explicit English mode, verify every workspace headline and preserve user records.
    const beforeEnglish=await js("performance.timeOrigin");
    await click("#app-language");await click('#language-dialog [data-language="en"]');
    await until(()=>js("performance.timeOrigin!=="+beforeEnglish+" && document.body?.dataset.boot==='ready' && document.documentElement.lang==='en'"),"English reload failed");
    await viewport(1440,900);
    const englishHeadings=["Financial dashboard","My accounts","Transaction ledger","Manage budgets","Manage loans and receivables","Manage savings","Financial goals","Recurring transactions","Refunds & splits","Manage categories","Data integrity","History / Trash"];
    for(const [index,path] of pages.entries()){
        await navigate(path);
        assert.equal(await js("document.documentElement.lang"),"en",path+" language");
        if(path!=="index.html")assert.equal(await js("document.querySelector('main h1').textContent.trim()"),englishHeadings[index],path+" heading");
    }
    await navigate("account-demo.html");
    await until(()=>js("document.querySelector('#accounts').textContent.includes('Smoke Wallet')"),"Account name changed");
    assert.equal(await js("document.querySelector('#save').textContent.trim()"),"Add account");
    await screenshot("accounts-english");
    // Exercise the actual local ExcelJS browser bundle under the new CSP.
    const exchange=await js(`(async()=>{
        const {openDatabase}=await import('/dist-web/storage/database.js');
        const {createBackup}=await import('/dist-web/storage/backup.js');
        const {createExcelWorkbook}=await import('/dist-web/storage/export-excel.js');
        const {prepareExcelImport}=await import('/dist-web/storage/import-excel.js');
        const db=await openDatabase();
        try{
            const backup=await createBackup(db);
            const blob=await createExcelWorkbook(backup);
            const result=await prepareExcelImport(await blob.arrayBuffer(),backup);
            return {bytes:blob.size,rows:result.rows.length,duplicates:result.duplicates.size,newRows:result.newRows.length,conflicts:result.conflicts.size};
        }finally{db.close();}
    })()`);
    assert.ok(exchange.bytes>0);
    assert.equal(exchange.rows,1);
    assert.equal(exchange.duplicates,1);
    assert.equal(exchange.newRows,0);
    assert.equal(exchange.conflicts,0);
    // Exercise the encrypted backup UI without downloading any synthetic secrets.
    const synthetic=await js(`(async()=>{
        const {openDatabase}=await import('/dist-web/storage/database.js');
        const {createBackup}=await import('/dist-web/storage/backup.js');
        const {protectBackup}=await import('/dist-web/storage/protected-backup.js');
        const db=await openDatabase();
        try{return await protectBackup(JSON.stringify(await createBackup(db)),'smoke password 12345');}
        finally{db.close();}
    })()`);
    await js("(()=>{const data=new DataTransfer();data.items.add(new File(["+JSON.stringify(synthetic)+"],'protected.json',{type:'application/json'}));const input=document.querySelector('#backup-file');input.files=data.files;input.dispatchEvent(new Event('change'));})()");
    await until(()=>js("!document.querySelector('#unlock-panel').hidden"),"Encrypted backup was not detected");
    assert.equal(await js("document.querySelector('#restore-backup').disabled"),true);
    await change("#unlock-password","wrong password 12345");await click("#unlock-backup");
    await until(()=>js("document.querySelector('#restore-preview').textContent.includes('Incorrect password')"),"Wrong password not rejected");
    assert.equal(await js("document.querySelector('#restore-backup').disabled"),true);
    await change("#unlock-password","smoke password 12345");await click("#unlock-backup");
    await until(()=>js("!document.querySelector('#restore-backup').disabled"),"Encrypted backup preview failed");
    assert.equal(await js("document.querySelector('#unlock-password').value"),"");
    await screenshot("protected-backup-preview");
    await js("(()=>{const input=document.querySelector('#backup-file');input.value='';input.dispatchEvent(new Event('change'));})()");
    assert.equal(await js("document.querySelector('#restore-backup').disabled"),true);
    await change("#protect-password","smoke password 12345");await change("#protect-confirm","different password 12345");await click("#export-protected");
    assert.equal(await js("document.querySelector('#protected-status').textContent"),"Passwords do not match.");
    assert.equal(await js("document.querySelector('#protect-password').value"),"");
    await navigate("transactions.html");
    await until(()=>js("document.querySelector('#history').textContent.includes('Smoke lunch')"),"Transaction note changed");
    assert.equal(await js("document.querySelector('#save').textContent.trim()"),"Save transaction");
    assert.match(await js("document.querySelector('#report-totals').textContent"),/Income:.*Expenses:.*Net:/);
    await js("(()=>{const e=document.querySelector('#history-search');e.value='Smoke lunch';e.dispatchEvent(new Event('input'));})()");
    assert.equal(await js("document.querySelector('#history-filter-status').textContent"),"1 matching transaction");
    await screenshot("transactions-english");
    await navigate("budgets.html");
    await until(()=>js("/Limit:.*Used:.*Remaining:/.test(document.querySelector('#budget-totals').textContent)"),"English budget totals not rendered");
    await until(()=>js("!document.querySelector('#budget-save').disabled"),"Budget form not ready");
    await change("#budget-category","food");await change("#budget-limit","200000");await click("#budget-save");
    await until(()=>js("document.querySelector('#budget-status').textContent==='Budget created.'"),"Budget creation failed");
    assert.match(await js("document.querySelector('#budget-totals').textContent"),/200[.,\s]000/);
    await navigate("loans.html");
    await until(()=>js("/Principal payable:.*Principal receivable:.*Net loan value:/.test(document.querySelector('#loan-totals').textContent)"),"English loan totals not rendered");
    await navigate("categories.html");
    await until(()=>js("!document.querySelector('#category-controls').disabled"),"Category form not ready");
    await change("#category-name","Danh mục kiểm thử");await click("#category-save");
    await until(()=>js("document.querySelector('#category-list').textContent.includes('Danh mục kiểm thử')"),"Category creation or name preservation failed");
    await navigate("goals.html");
    await until(()=>js("!document.querySelector('#fields').disabled"),"Goal form not ready");
    await change('#goal-form [name=currency]',"VND");await change('#goal-form [name=name]',"Smoke Goal");
    await change('#goal-form [name=target]',"500000");await change('#goal-form [name=saved]',"100000");
    await click('#goal-form button[type=submit]');
    await until(()=>js("document.querySelector('#goals').textContent.includes('Smoke Goal')"),"Goal creation failed");
    await navigate("integrity.html");await click("#inspect");
    await until(()=>js("document.querySelector('#integrity-status').textContent.includes('No problems found')"),"Integrity check failed after browser writes");
    assert.match(await js("document.querySelector('#database-health').textContent"),/Database version: 11 \/ 11/);
    assert.match(await js("document.querySelector('#database-health').textContent"),/Schema: valid · 12 stores/);
    assert.match(await js("document.querySelector('#database-health').textContent"),/History records: [1-9]/);
    await screenshot("database-health");
    await navigate("index.html");
    await appearance("theme","system");assert.equal(await js("document.documentElement.hasAttribute('data-theme')"),false);
    await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:"dark"},{name:"prefers-reduced-motion",value:"reduce"}]});
    await until(()=>js("getComputedStyle(document.documentElement).colorScheme==='dark'"),"System color mode change not followed");
    await until(()=>js("!document.querySelector('#result').hidden"),"Final dashboard not ready");
    assert.match(await js("document.querySelector('#worth').textContent"),/900[.,\s]000/);
    // Conditional asset retrieval must never serve stale compiled code or cache HTML.
    const asset=await fetch(origin+"/app-shell.css");assert.equal(asset.status,200);
    const etag=asset.headers.get("etag");assert.ok(etag);await asset.arrayBuffer();
    const validated=await fetch(origin+"/app-shell.css",{headers:{"If-None-Match":etag}});
    assert.equal(validated.status,304);assert.equal((await validated.arrayBuffer()).byteLength,0);
    const html=await fetch(origin+"/index.html");assert.equal(html.headers.get("cache-control"),"no-store");await html.arrayBuffer();
    // Compare the old and new atomic snapshot readers on an isolated synthetic database.
    // No benchmark writes to the application database or the user's records.
    const benchmark=await js(`(async()=>{
        const {createBackup,BACKUP_STORES}=await import('/dist-web/storage/backup.js');
        const {readDashboardSnapshot}=await import('/dist-web/infrastructure/indexeddb/finance-query.js');
        const name='mafiko-smoke-perf-'+crypto.randomUUID();
        const db=await new Promise((ok,fail)=>{const req=indexedDB.open(name,1);req.onupgradeneeded=()=>{for(const store of BACKUP_STORES)req.result.createObjectStore(store,{keyPath:'id'});};req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);});
        try{
            await new Promise((ok,fail)=>{const tx=db.transaction('recordHistory','readwrite');tx.oncomplete=ok;tx.onabort=()=>fail(tx.error);for(let i=0;i<2000;i++)tx.objectStore('recordHistory').put({id:String(i),payload:'x'.repeat(512)});});
            const old=[],optimized=[];let baseline,projected;
            for(let i=0;i<7;i++){
                const runOld=async()=>{const t=performance.now();baseline=await createBackup(db);old.push(performance.now()-t);};
                const runNew=async()=>{const t=performance.now();projected=await readDashboardSnapshot(db);optimized.push(performance.now()-t);};
                if(i%2===0){await runOld();await runNew();}else{await runNew();await runOld();}
            }
            const median=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
            return {syntheticAuditRows:baseline.recordHistory.length,optimizedIncludesAudit:'recordHistory' in projected,identicalFinancialStores:Object.keys(projected).every(k=>JSON.stringify(projected[k])===JSON.stringify(baseline[k])),baselineMs:old,optimizedMs:optimized,baselineMedianMs:median(old),optimizedMedianMs:median(optimized)};
        }finally{db.close();indexedDB.deleteDatabase(name);}
    })()`);
    assert.equal(benchmark.syntheticAuditRows,2000);
    assert.equal(benchmark.optimizedIncludesAudit,false);
    assert.equal(benchmark.identicalFinancialStores,true);
    await mkdir("ui-smoke",{recursive:true});
    await writeFile("ui-smoke/performance.json",JSON.stringify({navigation:navigationMetrics,dashboardSnapshot:benchmark},null,2));
    console.log("Synthetic snapshot benchmark:",JSON.stringify(benchmark));
    // The complete app shell, not user data, is pre-cached. Test a cold navigation
    // with the network disabled and verify new finance writes stay local.
    await until(()=>js("(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.active)()"),"PWA did not install",30000);
    await navigate("index.html");
    await until(()=>js("!!navigator.serviceWorker.controller && document.querySelector('#pwa-status')?.dataset.state==='ready'"),"PWA is not controlling the page",30000);
    const precache=await js(`(async()=>{
        const names=(await caches.keys()).filter(n=>n.startsWith('mafiko-shell-v1-'));
        const cache=await caches.open(names[0]);
        const keys=(await cache.keys()).map(r=>new URL(r.url).pathname);
        const html=await (await cache.match(location.origin+'/index.html')).text();
        const manifest=await (await cache.match(location.origin+'/manifest.webmanifest')).json();
        return {names,keys,containsUserData:html.includes('Smoke Wallet')||html.includes('Smoke lunch'),manifest};
    })()`);
    assert.equal(precache.names.length,1);
    for(const path of pages)assert.ok(precache.keys.includes("/"+path),path+" not precached");
    assert.ok(precache.keys.includes("/dist-web/vendor/exceljs.min.js"));
    assert.ok(precache.keys.includes("/dist-web/storage/protected-backup.js"));
    for(const variant of ["color","on-dark"])assert.ok(precache.keys.includes("/assets/brand/svg/kuvko-symbol-small-"+variant+".svg"));
    assert.equal(precache.containsUserData,false);
    assert.equal(precache.manifest.display,"standalone");
    assert.equal(precache.manifest.start_url,"/index.html");
    for(const icon of precache.manifest.icons){
        const response=await fetch(origin+icon.src);assert.equal(response.status,200);
        const png=Buffer.from(await response.arrayBuffer());const size=Number(icon.sizes.split("x")[0]);
        assert.equal(png.readUInt32BE(16),size);assert.equal(png.readUInt32BE(20),size);
    }
    await cdp("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await navigate("index.html");
    await until(()=>js("!document.querySelector('#result').hidden"),"Offline dashboard not ready");
    assert.match(await js("document.querySelector('#worth').textContent"),/900[.,\s]000/);
    await until(()=>js("!!document.querySelector('#runtime-check')"),"Offline runtime panel not rendered");
    await click("#runtime-check");
    await until(()=>js("document.querySelector('#runtime-status').dataset.state==='unavailable'"),"Runtime did not fail closed offline");
    await click("#session-verify");
    await until(()=>js("document.querySelector('#session-status').dataset.state==='unavailable'"),"Session did not fail closed offline");
    await navigate("transactions.html");
    await until(()=>js("!document.querySelector('#save').disabled"),"Offline transaction form not ready");
    await change("#entry-category","food");await change("#entry [name=amount]","10000");await change("#entry [name=note]","Offline smoke expense");
    await click("#save");
    await until(()=>js("document.querySelector('#history').textContent.includes('Offline smoke expense')"),"Offline transaction not persisted");
    await navigate("account-demo.html");
    await until(()=>js("document.querySelector('.wallet-value')?.textContent.includes('890')"),"Offline balance not updated");
    assert.match(await js("document.querySelector('.wallet-value').textContent"),/890[.,\s]000/);
    const offlineExcel=await js(`(async()=>{
        const {openDatabase}=await import('/dist-web/storage/database.js');
        const {createBackup}=await import('/dist-web/storage/backup.js');
        const {createExcelWorkbook}=await import('/dist-web/storage/export-excel.js');
        const db=await openDatabase();try{return (await createExcelWorkbook(await createBackup(db))).size;}finally{db.close();}
    })()`);
    assert.ok(offlineExcel>0);
    await screenshot("pwa-offline-account");
    for(const path of pages)await navigate(path);
    await cdp("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await navigate("index.html");
    await until(()=>js("!document.querySelector('#result').hidden"),"Reconnected dashboard not ready");
    assert.match(await js("document.querySelector('#worth').textContent"),/890[.,\s]000/);
    console.log("PWA offline navigation/write passed; beginning synthetic update fixtures.");
    // Simulate a second valid worker version on this isolated CI origin.
    // It must wait; existing controlled pages cannot be forced into a new shell.
    const workerPath=resolve("dist-web/pwa/sw.js");
    const worker=await readFile(workerPath,"utf8");
    const manifestPath=resolve("dist-web/pwa/ASSET-INTEGRITY.json"),manifestBytes=await readFile(manifestPath,"utf8");
    const build=/const BUILD = "([a-f0-9]{32})";/.exec(worker)[1];
    const nextBuild=(build[0]==="0"?"1":"0")+build.slice(1);
    const nextCache="mafiko-shell-v1-"+nextBuild;
    const cssPath=resolve("frontend/styles/app-shell.css"),originalCss=await readFile(cssPath,"utf8");
    const digest=value=>createHash("sha256").update(value).digest("hex");
    const currentHash=digest(originalCss),nextCss=originalCss+"\n/* synthetic PWA update */\n";
    const oldCssMapping=JSON.stringify("/app-shell.css")+":"+JSON.stringify(currentHash);
    assert.ok(worker.includes(oldCssMapping));
    const versioned=(id,hash)=>worker.replace('const BUILD = "'+build+'";','const BUILD = "'+id+'";').replace(oldCssMapping,JSON.stringify("/app-shell.css")+":"+JSON.stringify(hash));
    const badBuild=(build[0]==="2"?"3":"2")+build.slice(1),badCache="mafiko-shell-v1-"+badBuild;
    // A running server pins its release manifest. Publish a fresh synthetic
    // release + restart on the same origin, not an in-place live code edit.
    const installFixture=async(id,workerText,css)=>{
        await stopServer(server);
        await writeFile(cssPath,css);await writeFile(workerPath,workerText);
        const manifest=JSON.parse(manifestBytes);manifest.build=id;manifest.files["sw.js"]=digest(workerText);manifest.files["app-shell.css"]=digest(css);
        await writeFile(manifestPath,JSON.stringify(manifest,null,2)+"\n");await restartServer();
    };
    try{
        // An incorrect asset digest must fail install and preserve the old cache.
        await installFixture(badBuild,versioned(badBuild,"0".repeat(64)),originalCss);
        console.log("PWA bad-build fixture published and server restarted.");
        const rejected=await js(`(async()=>{
            const r=await navigator.serviceWorker.getRegistration('/');
            const outcome=new Promise(resolve=>{
                r.addEventListener('updatefound',()=>{
                    const w=r.installing;if(!w){resolve('missing');return;}
                    const observe=()=>{if(w.state==='redundant'||w.state==='installed')resolve(w.state);};w.addEventListener('statechange',observe);observe();
                },{once:true});
            });
            await r.update();
            return Promise.race([outcome,new Promise(resolve=>setTimeout(()=>resolve('timeout'),20000))]);
        })()`);
        assert.equal(rejected,"redundant","Corrupted shell update should be rejected");
        assert.equal(await js("(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.waiting)()"),false);
        // Redundant may be observable before a concurrent browser update check
        // finishes its install cleanup. Require actual cleanup before proceeding.
        await until(()=>js("(async()=>{const names=await caches.keys();return names.includes("+JSON.stringify(precache.names[0])+")&&!names.includes("+JSON.stringify(badCache)+")})()"),"Rejected update cache was not cleaned while preserving the active cache",30000);
        const afterFailure=await js("caches.keys()");
        assert.ok(afterFailure.includes(precache.names[0]));assert.ok(!afterFailure.includes(badCache));
        console.log("PWA bad-build rejected; publishing valid update.");
        await installFixture(nextBuild,versioned(nextBuild,digest(nextCss)),nextCss);
        console.log("PWA valid fixture published and server restarted.");
        await js("(async()=>{const r=await navigator.serviceWorker.getRegistration('/');await r.update();})()");
        await until(()=>js("(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.waiting)()"),"PWA update did not enter waiting state",30000);
        await until(()=>js("document.querySelector('#pwa-status')?.dataset.state==='update'"),"PWA update status not shown");
        const waitingCaches=await js("caches.keys()");
        assert.ok(waitingCaches.includes(precache.names[0]));assert.ok(waitingCaches.includes(nextCache));
        assert.equal(await js("fetch('/app-shell.css').then(r=>r.text()).then(t=>t.includes('synthetic PWA update'))"),false,"Old window must retain its own CSS");
        await screenshot("pwa-update-waiting");
        // Leave the old controlled document and wait for activation before reopening.
        await cdp("Page.navigate",{url:"about:blank"});
        await until(()=>js("location.href==='about:blank'"),"Could not leave old PWA window");
        await delay(1000);
        await navigate("index.html");
        await until(()=>js("(async()=>{const names=await caches.keys();return !!navigator.serviceWorker.controller&&names.includes("+JSON.stringify(nextCache)+")&&!names.includes("+JSON.stringify(precache.names[0])+")})()"),"PWA update did not activate/clean old cache",30000);
        await until(()=>js("!document.querySelector('#result').hidden"),"Updated dashboard not ready");
        assert.match(await js("document.querySelector('#worth').textContent"),/890[.,\s]000/);
        assert.equal(await js("fetch('/app-shell.css').then(r=>r.text()).then(t=>t.includes('synthetic PWA update'))"),true,"New shell must use new CSS");
    }finally{
        await stopServer(server);
        await writeFile(workerPath,worker);await writeFile(cssPath,originalCss);await writeFile(manifestPath,manifestBytes);
        await restartServer();
    }
    console.log("PWA valid update activated; original fixture restored.");
    // Deliberately remove only one synthetic shell entry and exercise recovery.
    await js("(async()=>{await caches.open('unrelated-test-cache');const cache=await caches.open("+JSON.stringify(nextCache)+");await cache.delete(location.origin+'/index.html');})()");
    await cdp("Page.navigate",{url:origin+"/index.html"});
    await until(()=>js("document.title==='MafiKO recovery'"),"Missing cache did not show recovery page");
    await cdp("Page.navigate",{url:origin+"/offline-repair.html"});
    await until(()=>js("typeof document.querySelector('#repair-shell')?.onclick==='function'"),"Recovery page not ready");
    await assertKuvkoFooter();
    await js("window.confirm=()=>true;document.querySelector('#repair-shell').click()");
    await until(()=>js("document.querySelector('#repair-result').textContent.includes('Shell cache repaired')"),"Repair action failed");
    const repaired=await js("caches.keys()");
    assert.ok(repaired.includes("unrelated-test-cache"));
    assert.ok(!repaired.some(name=>name.startsWith("mafiko-shell-v1-")));
    await cdp("Page.navigate",{url:"about:blank"});
    await until(()=>js("location.href==='about:blank'"),"Recovery window not closed");
    await navigate("index.html");
    await until(()=>js("!document.querySelector('#result').hidden"),"Recovered dashboard not ready");
    assert.match(await js("document.querySelector('#worth').textContent"),/890[.,\s]000/);
    await until(()=>js("(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.active)()"),"Shell not reinstalled",30000);
    await writeFile("ui-smoke/pwa-evidence.json",JSON.stringify({cachedAssets:precache.keys.length,pages:pages.length,offlineWrite:true,offlineExcelBytes:offlineExcel,updatedBalance:890000,badUpdateRejected:true,waitingUpdate:true,oldCacheRemoved:true,versionIsolation:true,repairPreservedData:true,financialDataInShell:false},null,2));
    console.log("PWA smoke PASS: all 12 ledger pages offline, persisted expense, install manifest and icons, safe waiting update and old cache cleanup.");
    // Use the exact exported static package, on a second origin. This is a
    // browser emulation test, not a claim of real iOS/Android installation.
    const encrypted=await js(`(async()=>{
        const {openDatabase}=await import('/dist-web/storage/database.js');
        const {createBackup}=await import('/dist-web/storage/backup.js');
        const {protectBackup}=await import('/dist-web/storage/protected-backup.js');
        const db=await openDatabase();try{return await protectBackup(JSON.stringify(await createBackup(db)),'mobile transfer smoke password');}finally{db.close();}
    })()`);
    mobileServer=createLocalServer({assetRoot:resolve("dist/mobile-deploy/public"),workerAtRoot:true});
    mobileServer.listen(0,"127.0.0.1");await once(mobileServer,"listening");
    const mobileOrigin="http://127.0.0.1:"+mobileServer.address().port;
    assert.notEqual(mobileOrigin,origin);
    for(const path of ["/package.json","/package-lock.json","/.git/config","/node_modules/exceljs/dist/exceljs.min.js","/dist-web/storage/backup.js.map","/backup.json"]){
        const response=await fetch(mobileOrigin+path);assert.equal(response.status,404,path+" should not be distributed");await response.arrayBuffer();
    }
    const delivered=await fetch(mobileOrigin+"/sw.js");assert.equal(delivered.status,200);assert.match(delivered.headers.get("content-security-policy"),/frame-ancestors 'none'/);await delivered.arrayBuffer();
    await viewport(320,640,true);
    await navigate("index.html",mobileOrigin);
    await js("localStorage.setItem('mafiko.preferences.language','en')");
    await navigate("index.html",mobileOrigin);
    await until(()=>js("!document.querySelector('#welcome').hidden"),"Separate mobile origin should begin with an empty ledger");
    await until(()=>js("!!document.querySelector('#runtime-check')"),"Mobile runtime panel not rendered");
    await click("#runtime-check");
    await until(()=>js("document.querySelector('#runtime-status').dataset.state==='unavailable'"),"Static package must not expose a backend");
    await click("#session-open");
    await until(()=>js("document.querySelector('#session-status').dataset.state==='unavailable'"),"Static package must not open a local session");
    await until(()=>js("(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.active)()"),"Static package PWA install failed",30000);
    for(const path of pages){
        await navigate(path,mobileOrigin);
        const widths=await js("({viewport:document.documentElement.clientWidth,body:document.documentElement.scrollWidth})");
        assert.ok(widths.body<=widths.viewport+2,path+" narrow mobile overflow "+JSON.stringify(widths));
        assert.equal(await js("getComputedStyle(document.querySelector('#mobile-tabs')).display"),"grid");
    }
    await navigate("account-demo.html",mobileOrigin);
    await until(()=>js("!document.querySelector('#save').disabled"),"Mobile restore form not ready");
    await js("(()=>{const data=new DataTransfer();data.items.add(new File(["+JSON.stringify(encrypted)+"],'mobile-transfer.json',{type:'application/json'}));const input=document.querySelector('#backup-file');input.files=data.files;input.dispatchEvent(new Event('change'));})()");
    await until(()=>js("!document.querySelector('#unlock-panel').hidden"),"Mobile encrypted backup not detected");
    await change("#unlock-password","mobile transfer smoke password");await click("#unlock-backup");
    await until(()=>js("!document.querySelector('#restore-backup').disabled"),"Mobile backup preview failed");
    assert.equal(await js("document.querySelector('#restore-differences').rows.length"),12);
    assert.equal(await js("document.querySelector('#restore-checkpoint').hidden"),true);
    await js("window.confirm=()=>true;document.querySelector('#restore-backup').click()");
    await until(()=>js("document.querySelector('#restore-preview').textContent==='Ledger restored.'"),"Mobile encrypted restore failed");
    await until(()=>js("document.querySelector('.wallet-value')?.textContent.includes('890')"),"Mobile restored wallet missing");
    await screenshot("mobile-restored-wallet");
    await cdp("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await navigate("transactions.html",mobileOrigin);
    await until(()=>js("!document.querySelector('#save').disabled"),"Packaged mobile offline ledger not ready");
    await change("#entry-category","food");await change("#entry [name=amount]","1000");await change("#entry [name=note]","Mobile-only expense");
    await click("#save");
    await until(()=>js("document.querySelector('#history').textContent.includes('Mobile-only expense')"),"Mobile offline write failed");
    await navigate("index.html",mobileOrigin);
    await until(()=>js("!document.querySelector('#result').hidden"),"Mobile dashboard not ready");
    assert.match(await js("document.querySelector('#worth').textContent"),/889[.,\s]000/);
    await screenshot("mobile-pwa-offline-320");
    // Replace the now-different mobile ledger while still offline. Require a
    // real encrypted download and reselect the saved file via Chromium's picker.
    await navigate("account-demo.html",mobileOrigin);
    await until(()=>js("!document.querySelector('#save').disabled"),"Mobile safety copy form not ready");
    await js("(()=>{const data=new DataTransfer();data.items.add(new File(["+JSON.stringify(encrypted)+"],'mobile-transfer.json',{type:'application/json'}));const input=document.querySelector('#backup-file');input.files=data.files;input.dispatchEvent(new Event('change'));})()");
    await until(()=>js("!document.querySelector('#unlock-panel').hidden"),"Replacement backup not detected");
    await change("#unlock-password","mobile transfer smoke password");await click("#unlock-backup");
    await until(()=>js("!document.querySelector('#restore-checkpoint').hidden"),"Safety copy requirement not shown");
    assert.equal(await js("document.querySelector('#restore-backup').disabled"),true);
    assert.match(await js("document.querySelector('#restore-totals').textContent"),/889[.,\s]000.*890[.,\s]000/);
    assert.equal(await js("document.querySelector('[data-store=transactions]').cells[3].textContent"),"1");
    const downloads=join(instance.profile,"safety-downloads");await mkdir(downloads,{recursive:true});
    await cdp("Page.setDownloadBehavior",{behavior:"allow",downloadPath:downloads});
    await change("#checkpoint-password","mobile safety password 123");await change("#checkpoint-confirm","mobile safety password 123");
    await click("#checkpoint-export");
    await until(()=>js("!document.querySelector('#checkpoint-file').disabled"),"Encrypted safety copy creation failed");
    const saved=await until(async()=>{const names=await readdir(downloads);return names.find(name=>/^mafiko-before-restore-.*\.json$/.test(name));},"Safety copy file was not downloaded",30000);
    const savedPath=join(downloads,saved),savedText=await readFile(savedPath,"utf8");
    assert.equal(JSON.parse(savedText).app,"MafiKO-ProtectedBackup");
    assert.ok(!savedText.includes("Mobile-only expense"));
    await js("(()=>{const data=new DataTransfer();data.items.add(new File(['{}'],'wrong.json'));const input=document.querySelector('#checkpoint-file');input.files=data.files;input.dispatchEvent(new Event('change'));})()");
    await until(()=>js("document.querySelector('#checkpoint-status').textContent.includes('does not match')"),"Unrelated safety file accepted");
    assert.equal(await js("document.querySelector('#restore-backup').disabled"),true);
    const {root:doc}=await cdp("DOM.getDocument");const {nodeId}=await cdp("DOM.querySelector",{nodeId:doc.nodeId,selector:"#checkpoint-file"});
    await cdp("DOM.setFileInputFiles",{nodeId,files:[savedPath]});
    await until(()=>js("!document.querySelector('#restore-backup').disabled"),"Saved safety copy not verified");
    const recovered=await js(`(async()=>{
        const {unlockBackup}=await import('/dist-web/storage/protected-backup.js');
        const {parseBackup}=await import('/dist-web/storage/restore.js');
        const {buildFinanceOverview}=await import('/dist-web/domain/finance/finance-overview.js');
        const b=parseBackup(await unlockBackup(${JSON.stringify(savedText)},'mobile safety password 123'));
        return {balance:buildFinanceOverview(b).currencyTotals[0].netWorthMinor,expense:b.transactions.some(t=>t.note==='Mobile-only expense')};
    })()`);
    assert.deepEqual(recovered,{balance:889000,expense:true});
    await screenshot("portability-verified-safety");
    await js("window.confirm=()=>true;document.querySelector('#restore-backup').click()");
    await until(()=>js("document.querySelector('#restore-preview').textContent==='Ledger restored.'"),"Verified replacement failed");
    await until(()=>js("document.querySelector('.wallet-value')?.textContent.includes('890')"),"Replacement balance missing");
    await writeFile("ui-smoke/portability-evidence.json",JSON.stringify({storesCompared:12,emptyTargetImport:true,nonemptyCheckpointRequired:true,downloadedEncryptedFile:true,wrongFileRejected:true,actualFileVerified:true,checkpointBalance:889000,replacementBalance:890000,offline:true},null,2));
    console.log("Data portability smoke PASS: encrypted safety file downloaded and verified offline before replacing independent ledger.");
    await cdp("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    // The account workspace is standalone; it does not mount the 12-page guest shell.
    await cdp("Page.navigate",{url:mobileOrigin+"/mobile-cloud.html"});
    await until(()=>js("document.querySelector('#cloud-status')?.textContent.includes('HTTPS required')"),"Mobile cloud must fail closed on HTTP");
    await assertKuvkoFooter();
    assert.equal(await js("document.querySelector('#google-login').disabled"),true);
    assert.equal(await js("document.querySelector('#mobile-ledger').hidden&&document.querySelector('#mobile-sync').hidden"),true);
    const accountSync=await js(`(async()=>{
        const {MobileAccountLedger}=await import('/dist-web/infrastructure/indexeddb/mobile-account-ledger.js');
        const {createEncryptedLedgerTransport}=await import('/dist-web/infrastructure/cloud/encrypted-ledger.js');
        const {compareMobileSync,applyMobileSync}=await import('/dist-web/application/mobile-sync.js');
        const {parseBackup}=await import('/dist-web/storage/restore.js');
        const {unlockBackup}=await import('/dist-web/storage/protected-backup.js');
        const config={url:'https://abcdefghijklmnopqrst.supabase.co',publishableKey:'sb_publishable_synthetic_mock'};
        const subject='12345678-1234-1234-1234-123456789abc';
        const identity={issuer:config.url+'/auth/v1',subject,expiresAt:Date.now()+60000};
        const controller=new AbortController(),signal=controller.signal;
        const local=new MobileAccountLedger(identity,signal);
        const other=new MobileAccountLedger({...identity,subject:'22345678-1234-1234-1234-123456789abc'},signal);
        const b=parseBackup(await unlockBackup(${JSON.stringify(encrypted)},'mobile transfer smoke password'));
        const password='synthetic mobile cloud passphrase';
        let row=null,plaintext=false;
        const mock=async(input,opts)=>{
            if(opts.method==='GET')return Response.json(row?[row]:[]);
            const payload=JSON.parse(opts.body);
            plaintext=opts.body.includes(password)||opts.body.includes(b.accounts[0].id);
            if(payload.expected_revision!==(row?.revision??0)||payload.expected_digest!==(row?.digest??''))return Response.json({}, {status:409});
            const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload.encrypted_envelope))),x=>x.toString(16).padStart(2,'0')).join('');
            row={owner_id:subject,revision:payload.expected_revision+1,digest:hash,updated_at:new Date().toISOString(),envelope:payload.encrypted_envelope};
            return Response.json([{revision:row.revision,digest:row.digest,updated_at:row.updated_at}]);
        };
        const cloud=createEncryptedLedgerTransport(config,mock);
        const remote={read:()=>cloud.read('synthetic.token',password,subject,signal),write:(data,expected)=>cloud.write('synthetic.token',password,data,expected,true,signal)};
        await local.write(b,{revision:0,digest:''},true);
        const plan=await compareMobileSync(local,remote,signal);
        await applyMobileSync(local,remote,plan,'push',undefined,true,signal);
        const equal=(await compareMobileSync(local,remote,signal)).state==='equal';
        const isolated=(await other.read())===null;
        controller.abort();let revoked=false;try{await local.read();}catch{revoked=true;}
        return {equal,isolated,revoked,plaintext};
    })()`);
    assert.deepEqual(accountSync,{equal:true,isolated:true,revoked:true,plaintext:false});
    console.log("Mobile account smoke PASS: default HTTP locked, real browser IndexedDB account isolation and encrypted CAS with mock cloud.");
    // Mount the real UI with a synthetic, correlated session only inside the
    // test page. The production entry point above must remain locked on HTTP.
    await js(`(async()=>{
        const {MobileAuthController}=await import('/dist-web/application/mobile-auth-controller.js');
        const {MobileOAuthFlow}=await import('/dist-web/application/mobile-oauth-flow.js');
        const {mountMobileLedgerPanel}=await import('/dist-web/presentation/mobile-ledger-panel.js');
        const {mountMobileSync}=await import('/dist-web/presentation/mobile-sync-panel.js');
        const {MobileWorkspaceGate}=await import('/dist-web/presentation/mobile-workspace-gate.js');
        const {MobileVaultSession}=await import('/dist-web/infrastructure/indexeddb/mobile-vault.js');
        const {MobileAccountLedger}=await import('/dist-web/infrastructure/indexeddb/mobile-account-ledger.js');
        const {createEncryptedLedgerTransport}=await import('/dist-web/infrastructure/cloud/encrypted-ledger.js');
        const {applySharedCommand}=await import('/dist-web/application/commands/shared-ledger-command.js');
        const issuer='https://abcdefghijklmnopqrst.supabase.co/auth/v1';
        const redirect='https://mobile.example.test/mobile-cloud.html';
        let subject='32345678-1234-1234-1234-123456789abc';
        const auth=new MobileAuthController(new MobileOAuthFlow(sessionStorage,redirect),{
            authorize:(target,state)=>target+'?state='+state+'&code=synthetic',
            exchange:async()=>({identity:{issuer,subject,expiresAt:Date.now()+120000},accessToken:'synthetic.token'})
        });
        const gate=new MobileWorkspaceGate();
        const vault=new MobileVaultSession();
        let sync;
        const panel=mountMobileLedgerPanel(auth,gate,vault,()=>sync?.clear());
        const config={url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_synthetic_mock'};
        const pass='synthetic mobile merge password';
        let row=null;
        const mock=async(input,opts)=>{
            if(opts.method==='GET')return Response.json(row&&new URL(input).searchParams.get('owner_id')==='eq.'+row.owner_id?[row]:[]);
            const payload=JSON.parse(opts.body);
            if(payload.expected_revision!==(row?.revision??0)||payload.expected_digest!==(row?.digest??''))return Response.json({}, {status:409});
            const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload.encrypted_envelope))),x=>x.toString(16).padStart(2,'0')).join('');
            row={owner_id:subject,revision:payload.expected_revision+1,digest,updated_at:new Date().toISOString(),envelope:payload.encrypted_envelope};
            return Response.json([{revision:row.revision,digest:row.digest,updated_at:row.updated_at}]);
        };
        const client=createEncryptedLedgerTransport({url:config.url,publishableKey:config.key},mock);
        sync=mountMobileSync(auth,config,gate,()=>panel.invalidate(),mock,vault);
        const signIn=async()=>{if(!await auth.finishGoogle(await auth.startGoogle(),()=>{}))throw Error('Synthetic login failed');panel.update();sync.update();};
        await signIn();
        window.confirm=()=>true;
        window.__mobileTestSwitch=async()=>{auth.signOut();panel.update();sync.update();subject='42345678-1234-1234-1234-123456789abc';await signIn();};
        window.__mobileTestSeed=()=>auth.withAuthorization(async(identity,token,signal)=>{
            const snapshot=await new MobileAccountLedger(identity,signal,undefined,undefined,vault).read();
            await client.write(token,pass,snapshot.backup,{revision:0,digest:''},true,signal);
        });
        window.__mobileTestCloudEdit=()=>auth.withAuthorization(async(identity,token,signal)=>{
            const cloud=await client.read(token,pass,identity.subject,signal);
            const now=new Date(),day=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
            const changed=applySharedCommand(cloud.backup,{type:'transaction.create',accountId:cloud.backup.accounts[0].id,kind:'income',amountMinor:111,date:day,note:'Synthetic PC merge income',categoryId:null},{at:now.toISOString(),maxDate:day,id:()=>crypto.randomUUID()});
            await client.write(token,pass,changed,cloud,true,signal);
        });
        window.__mobileTestMergeCheck=()=>auth.withAuthorization(async(identity,token,signal)=>{
            const local=await new MobileAccountLedger(identity,signal,undefined,undefined,vault).read(),cloud=await client.read(token,pass,identity.subject,signal);
            return {localName:local.backup.accounts[0].name,cloudName:cloud.backup.accounts[0].name,localIncome:local.backup.transactions.some(t=>t.note==='Synthetic PC merge income'),cloudRevision:cloud.revision};
        });
        const input=document.querySelector('#mobile-ledger-file'),transfer=new DataTransfer();
        transfer.items.add(new File([${JSON.stringify(encrypted)}],'mobile-test.json',{type:'application/json'}));
        input.files=transfer.files;
        document.querySelector('#mobile-ledger-password').value='mobile transfer smoke password';
        document.querySelector('#mobile-ledger-init').click();
    })()`);
    await until(()=>js("document.querySelector('#mobile-ledger-status').textContent.includes('Initialized and verified')"),"Account initialization did not complete");
    assert.equal(await js("document.querySelector('#shared-command-form').closest('section').hidden"),false,"Editor should render immediately after initialization");
    assert.ok(await js("!document.querySelector('#advanced-ledger-editor').hidden && document.querySelector('#advanced-command-type').options.length>20"),"Advanced mobile commands missing");
    await change("#shared-command-type","account.rename");
    await change("#shared-command-name","Synthetic mobile edit");
    await click("#shared-command-submit");
    await until(()=>js("document.querySelector('#mobile-ledger-status').textContent.includes('Saved · r2')"),"Mobile edit failed");
    assert.ok(await js("document.querySelector('#shared-account-balances').textContent.includes('Synthetic mobile edit')"));
    await viewport(320,720,true);
    // Export, reselect and enable the real signed-in browser vault.
    await change("#mobile-ledger-password","synthetic vault backup password");
    await change("#mobile-ledger-repeat","synthetic vault backup password");
    await click("#mobile-ledger-export");
    const vaultBackup=await until(async()=>{const names=await readdir(downloads);return names.find(name=>name==="MafiKO-mobile-r2.json");},"Vault backup was not downloaded",30000);
    await until(()=>js("!document.querySelector('#mobile-ledger-file').disabled"),"Vault backup operation still busy");
    const {root:mobileVaultDoc}=await cdp("DOM.getDocument");const {nodeId:mobileVaultFile}=await cdp("DOM.querySelector",{nodeId:mobileVaultDoc.nodeId,selector:"#mobile-ledger-file"});
    await cdp("DOM.setFileInputFiles",{nodeId:mobileVaultFile,files:[join(downloads,vaultBackup)]});
    await js("document.querySelector('#mobile-vault').open=true");
    await change("#mobile-ledger-password","synthetic vault backup password");
    await change("#mobile-vault-password","synthetic device vault password");
    await change("#mobile-vault-repeat","synthetic device vault password");
    await click("#mobile-vault-enable");
    await until(()=>js("document.querySelector('#mobile-ledger-status').textContent.includes('Vault enabled and verified · r3')"),"Vault migration failed");
    await until(()=>js("!document.querySelector('#mobile-vault-lock').disabled"),"Vault still busy");
    await click("#mobile-vault-lock");
    assert.equal(await js("document.querySelector('#shared-account-balances').textContent"),"");
    await click("#mobile-ledger-read");
    await until(()=>js("document.querySelector('#mobile-ledger-status').textContent.includes('Vault locked')"),"Locked vault exposed ledger");
    await change("#mobile-vault-password","synthetic wrong vault password");await click("#mobile-vault-unlock");
    await until(()=>js("document.querySelector('#mobile-ledger-status').textContent.includes('Operation failed')"),"Wrong vault password accepted");
    await change("#mobile-vault-password","synthetic device vault password");await click("#mobile-vault-unlock");
    await until(()=>js("document.querySelector('#mobile-ledger-status').textContent.includes('Vault unlocked · r3')"),"Vault unlock failed");
    assert.ok(await js("document.querySelector('#shared-account-balances').textContent.includes('Synthetic mobile edit')"));
    const rawVault=await js(`(async()=>{
        const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('mafiko-mobile-accounts',2);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
        try{
            const rows=await new Promise((resolve,reject)=>{const tx=db.transaction(['ledgers','checkpoints']);const key=['https://abcdefghijklmnopqrst.supabase.co/auth/v1','32345678-1234-1234-1234-123456789abc'];const ledger=tx.objectStore('ledgers').get(key),checkpoint=tx.objectStore('checkpoints').get(key);tx.oncomplete=()=>resolve([ledger.result,checkpoint.result]);tx.onabort=()=>reject(tx.error);});
            return rows.every(row=>row.vault.version===1&&!JSON.stringify(row).includes('Synthetic mobile edit')&&!row.payload.startsWith('{'))&&rows[0].vault.iv!==rows[1].vault.iv;
        }finally{db.close();}
    })()`);
    assert.equal(rawVault,true,"Vault persisted plaintext or repeated IV");
    await screenshot("mobile-device-vault");

    assert.ok(await js("document.documentElement.scrollWidth<=innerWidth+2"),"Account workspace overflows at 320px");
    await screenshot("mobile-account-synthetic");
    // Real UI: save an equal encrypted base, change both branches, verify a
    // downloaded local checkpoint, merge locally and leave cloud untouched.
    await js("window.__mobileTestSeed()");
    await change("#mobile-sync-password","synthetic mobile merge password");await click("#mobile-sync-save-base");
    await until(()=>js("document.querySelector('#mobile-sync-status').textContent.includes('Encrypted common base saved')"),"Mobile common base save failed");
    await change("#shared-command-type","account.rename");await change("#shared-command-name","Synthetic merged wallet");await click("#shared-command-submit");
    await until(()=>js("document.querySelector('#mobile-ledger-status').textContent.includes('Saved · r4')"),"Second mobile edit failed");
    await js("window.__mobileTestCloudEdit()");
    await change("#mobile-sync-direction","merge");await change("#mobile-sync-password","synthetic mobile merge password");await click("#mobile-sync-compare");
    await until(()=>js("document.querySelector('#mobile-sync-status').textContent.includes('Mergeable: 1 mobile / 1 cloud')"),"Safe merge preview missing");
    await change("#mobile-sync-password","synthetic mobile merge password");await change("#mobile-sync-backup-password","synthetic destination backup password");await click("#mobile-sync-backup");
    const mergeBackup=await until(async()=>{const names=await readdir(downloads);return names.find(name=>name==="MafiKO-destination-backup.json");},"Mobile merge backup was not downloaded",30000);
    await until(()=>js("!document.querySelector('#mobile-sync-password').disabled"),"Mobile backup operation still busy");
    const {root:mobileMergeDoc}=await cdp("DOM.getDocument");const {nodeId:mobileMergeInput}=await cdp("DOM.querySelector",{nodeId:mobileMergeDoc.nodeId,selector:"#mobile-sync-safety"});
    await cdp("DOM.setFileInputFiles",{nodeId:mobileMergeInput,files:[join(downloads,mergeBackup)]});
    await change("#mobile-sync-password","synthetic mobile merge password");await change("#mobile-sync-backup-password","synthetic destination backup password");
    await click("#mobile-sync-apply");
    await until(()=>js("document.querySelector('#mobile-sync-status').textContent.includes('Merged locally · r5')"),"Mobile merge did not finish");
    assert.equal(await js("document.querySelector('#shared-ledger-editor').hidden"),true,"Merge should invalidate stale editors");
    assert.deepEqual(await js("window.__mobileTestMergeCheck()"),{localName:"Synthetic merged wallet",cloudName:"Synthetic mobile edit",localIncome:true,cloudRevision:2});
    await screenshot("mobile-merge-synthetic");
    await click("#mobile-vault-lock");
    assert.equal(await js("document.querySelector('#mobile-sync-status').textContent"),"");
    await change("#mobile-sync-password","synthetic mobile merge password");await click("#mobile-sync-compare");
    await until(()=>js("document.querySelector('#mobile-sync-status').textContent.includes('Unlock device vault before sync')"),"Locked vault did not block sync");

    await js("window.__mobileTestSwitch()");
    assert.equal(await js("document.querySelector('#shared-account-balances').textContent"),"");
    assert.equal(await js("document.querySelector('#advanced-ledger-editor').hidden"),true);
    await click("#mobile-ledger-read");
    await until(()=>js("document.querySelector('#mobile-ledger-status').textContent.includes('No initialized ledger')"),"New owner saw previous account or did not load");
    assert.equal(await js("document.querySelector('#mobile-ledger-details').textContent"),"");
    console.log("Mobile account UI smoke PASS: initialization, edit, encrypted base, verified backup, local-only merge, narrow layout, sign-out and owner switch.");

    await viewport(844,390,true);await navigate("index.html",mobileOrigin);
    const landscape=await js("({viewport:document.documentElement.clientWidth,body:document.documentElement.scrollWidth})");
    assert.ok(landscape.body<=landscape.viewport+2,"Landscape overflow "+JSON.stringify(landscape));
    await screenshot("mobile-landscape");
    await navigate("index.html",origin);
    await until(()=>js("!document.querySelector('#result').hidden"),"Original desktop ledger not ready");
    assert.match(await js("document.querySelector('#worth').textContent"),/890[.,\s]000/);
    await viewport(1440,900);assert.equal(await js("getComputedStyle(document.querySelector('#mobile-tabs')).display"),"none");
    await writeFile("ui-smoke/mobile-evidence.json",JSON.stringify({narrowWidth:320,portraitWidth:390,landscapeWidth:844,allPagesNarrow:true,staticPackageOffline:true,encryptedTransfer:true,sourceBalance:890000,mobileBalance:889000,originIsolation:true,realDevice:false},null,2));
    console.log("Mobile package smoke PASS: 320/390px portrait, landscape, isolated origin, encrypted restore, offline expense, original ledger unchanged.");
    // Real origin isolation + UI lifecycle; external widget and Siteverify are mocked, no provider traffic.
    const captchaCalls=[];
    captchaServer=createLocalServer({enableAccounts:true,accountOptions:{dir:join(identityDir,"captcha")},captchaOptions:{
        config:{siteKey:"0xsyntheticBrowserSiteKey",secret:"0xsyntheticBrowserSecret"},
        fetcher:async(url,options)=>{
            assert.equal(url,"https://challenges.cloudflare.com/turnstile/v0/siteverify");
            const token=options.body.get("response");captchaCalls.push(token);
            return Response.json({success:token==="synthetic.register.valid",hostname:"localhost",action:"register",challenge_ts:new Date().toISOString()});
        }
    }});
    captchaServer.listen(0,"127.0.0.1");await once(captchaServer,"listening");
    const captchaOrigin="http://127.0.0.1:"+captchaServer.address().port,challengeOrigin="http://localhost:"+captchaServer.address().port;
    await navigate("index.html",captchaOrigin);
    await until(()=>js("!!document.querySelector('#identity-check')"),"CAPTCHA account panel missing");
    await click("#identity-check");await until(()=>js("document.querySelector('#identity-status').dataset.state==='inactive'"),"CAPTCHA status missing");
    await change("#identity-handle","captcha-test");await change("#identity-password","synthetic browser captcha password");
    await js("window.confirm=()=>true;document.querySelector('#identity-register').click()");
    await until(()=>js("!document.querySelector('#identity-captcha').hidden && !!document.querySelector('#identity-captcha iframe')"),"CAPTCHA iframe missing");
    assert.equal(await js("document.querySelector('#identity-captcha iframe').getAttribute('sandbox')"),"allow-scripts allow-same-origin");
    assert.equal(await js("document.querySelector('#identity-captcha iframe').src"),challengeOrigin+"/captcha/register/local");
    await js(`window.dispatchEvent(new MessageEvent("message",{origin:${JSON.stringify(challengeOrigin)},source:window,data:{type:"mafiko-captcha-v1",action:"register",kind:"local",token:"synthetic.register.valid"}}))`);
    assert.equal(await js("document.querySelector('#identity-captcha').hidden"),false,"Wrong message source accepted");
    assert.equal(captchaCalls.length,0);
    await click("#identity-captcha-cancel");
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='error' && document.querySelector('#identity-captcha').hidden"),"CAPTCHA cancel failed");
    assert.equal(captchaCalls.length,0);
    await change("#identity-password","synthetic browser captcha password");
    await js("document.querySelector('#identity-register').click()");
    const frameUrl=challengeOrigin+"/captcha/register/local";
    // Evaluate in the actual isolated widget frame. Site isolation may put it in a separate CDP target.
    const findFrame=(tree)=>tree?.frame?.url===frameUrl?tree.frame:tree?.childFrames?.map(findFrame).find(Boolean);
    const child=await until(async()=>{
        const {targetInfos}=await cdp("Target.getTargets");
        const oop=targetInfos.find(t=>t.type==="iframe"&&t.url===frameUrl);
        if(oop)return {target:oop.targetId};
        const {frameTree}=await cdp("Page.getFrameTree");const frame=findFrame(frameTree);
        if(frame)return {frame:frame.id};
    },"Isolated CAPTCHA frame did not load");
    let sessionId,contextId;
    if(child.target){({sessionId}=await cdp("Target.attachToTarget",{targetId:child.target,flatten:true}));}
    else {({executionContextId:contextId}=await cdp("Page.createIsolatedWorld",{frameId:child.frame,worldName:"captcha-smoke"}));}
    const evaluateChild=async(expression)=>{
        const result=await cdp("Runtime.evaluate",{expression,returnByValue:true,...(contextId===undefined?{}:{contextId})},sessionId);
        if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value;
    };
    await until(()=>evaluateChild("document.readyState==='complete' && !!document.querySelector('#widget')"),"CAPTCHA document did not render");
    assert.equal(await evaluateChild("(()=>{try{void parent.document.body;return false;}catch{return true;}})()"),true,"Widget accessed financial origin");
    assert.equal(await js("(()=>{try{void document.querySelector('#identity-captcha iframe').contentWindow.document.body;return false;}catch{return true;}})()"),true);
    await evaluateChild(`parent.postMessage({type:"mafiko-captcha-v1",action:"register",kind:"local",token:"synthetic.register.valid"},${JSON.stringify(captchaOrigin)});true`);
    await until(()=>js("document.querySelector('#identity-status').dataset.state==='active'"),"Verified CAPTCHA register failed");
    assert.deepEqual(captchaCalls,["synthetic.register.valid"]);
    assert.equal(await js("document.querySelector('#identity-captcha').hidden"),true);
    assert.equal(await js("document.querySelector('#identity-captcha iframe')"),null);
    console.log("CAPTCHA browser smoke PASS: cross-origin isolation, wrong-source rejection, cancellation, verified authentication (mock).");
    assert.deepEqual(exceptions,[],"Uncaught browser exceptions");
    console.log("Browser smoke PASS: 12 ledger pages at desktop and mobile, real account/expense, dashboard, navigation, search, themes and reduced motion.");
}finally{
    ws?.close();await stopChrome(instance);await stopServer(mobileServer);await stopServer(captchaServer);await stopServer(server);await rm(identityDir,{recursive:true,force:true});
}
