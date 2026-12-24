// Drive the debuggable APK on an emulator through adb and the web view's DevTools socket. Synthetic data only.
// Usage: node mobile/smoke/android.mjs <debug.apk> <release.apk> <sign-in debug.apk> <screenshot directory>
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {setTimeout as delay} from "node:timers/promises";
import {steps} from "./steps.mjs";
const [debug,release,signIn,shots]=process.argv.slice(2),app="vn.kuvko.mafiko",origin="https://appassets.androidplatform.net/";
mkdirSync(shots,{recursive:true});
const adb=(...args)=>execFileSync("adb",args,{maxBuffer:50*1024*1024}),shell=(...args)=>adb("shell",...args).toString().trim();
const shot=name=>writeFileSync(shots+"/android-"+name+".png",adb("exec-out","screencap","-p"));
async function until(test,label,times=60){for(let i=0;i<times;i++){try{const value=await test();if(value)return value;}catch{/* not there yet */}await delay(500);}shot("failure");throw Error(label);}
// Remove the old dump first: a failed dump must not be mistaken for the current screen.
const screen=()=>{shell("rm","-f","/sdcard/ui.xml");shell("uiautomator","dump","/sdcard/ui.xml");return shell("cat","/sdcard/ui.xml");};
async function tap(pattern,label){
    const node=await until(()=>[...screen().matchAll(/<node [^>]*>/g)].map(match=>match[0]).find(text=>pattern.test(text)&&/enabled="true"/.test(text)),"Not on screen: "+label,30);
    const [x1,y1,x2,y2]=/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node).slice(1).map(Number);
    shell("input","tap",String((x1+x2)>>1),String((y1+y2)>>1));
}
const crashes=()=>shell("logcat","-b","crash","-d","-t","60");
/** A dropped debugging connection is retried only while the app starts, and only if the app itself kept running. */
async function start(){
    shell("am","start","-W","-n",app+"/.MainActivity");
    const first=await until(()=>shell("pidof",app),"App not running");
    for(let attempt=1;;attempt++){
        const web=await connect();
        try{await until(()=>web.js("document.readyState==='complete'"),"First page did not load");await delay(3000);await web.js("1");return web;}
        catch(error){
            web.close();const now=shell("pidof "+app+" || true"),log=crashes();console.log("Connection "+attempt+" lost: "+error.message+"; process "+first+" -> "+(now||"gone")+"\n"+log);
            if(now!==first||log.includes(app)||attempt===3)throw Error("The app did not stay up while starting");
        }
    }
}
async function connect(){
    const pid=await until(()=>shell("pidof",app),"App not running");
    adb("forward","tcp:9333","localabstract:webview_devtools_remote_"+pid);
    const page=await until(async()=>(await (await fetch("http://127.0.0.1:9333/json")).json()).find(target=>target.type==="page"),"No web view");
    const socket=new WebSocket(page.webSocketDebuggerUrl);await new Promise((done,fail)=>{socket.onopen=done;socket.onerror=fail;});
    let id=0;const waiting=new Map();
    socket.onmessage=event=>{const message=JSON.parse(event.data);waiting.get(message.id)?.(message);waiting.delete(message.id);};
    let open=true;socket.onclose=()=>{open=false;for(const done of waiting.values())done({error:"Web view connection closed"});waiting.clear();};
    const js=async(expression,awaitPromise=true)=>{
        if(!open)throw Error("Web view connection closed");
        const number=++id,answer=await new Promise(done=>{waiting.set(number,done);socket.send(JSON.stringify({id:number,method:"Runtime.evaluate",params:{expression,awaitPromise,returnByValue:true,allowUnsafeEvalBlockedByCSP:false}}));});
        if(answer.error||answer.result.exceptionDetails)throw Error(JSON.stringify(answer.error??answer.result.exceptionDetails.exception?.description));
        return answer.result.result.value;
    };
    const cdp=(method,params)=>new Promise(done=>{const number=++id;waiting.set(number,done);socket.send(JSON.stringify({id:number,method,params}));});
    return {js,cdp,close:()=>socket.close()};
}
async function open(web,page){
    const token=Math.random();await web.js("window.leaving="+token);
    await web.js("location.href="+JSON.stringify(origin+page)+";if(location.pathname==="+JSON.stringify("/"+page.split("#")[0])+")location.reload()",false);
    const arrived=()=>web.js("window.leaving!=="+token+"&&document.readyState==='complete'");
    try{await until(arrived,"No navigation to "+page);}
    catch(error){
        // Seen once on a cold emulator. Say what the page was doing, then ask once more.
        console.log("Navigation to "+page+" stalled: "+await web.js("JSON.stringify({at:location.href,state:document.readyState,boot:document.body?.dataset.boot,left:window.leaving!=="+token+"})")+"\n"+crashes());
        await web.js("location.href="+JSON.stringify(origin+page),false);await until(arrived,error.message);
    }
}
async function run(web,phase,only){
    for(const step of steps)if(step.phase===phase&&!step.ios&&(!only||only.includes(step.name))){
        await open(web,step.page);
        try{console.log("PASS "+step.name+": "+await web.js("(async()=>{"+step.script+"})()"));}catch(error){shot("failure");console.log(crashes());throw Error(step.name+": "+error.message);}
        shot(step.name.replaceAll(" ","-"));
    }
}
shell("cmd","connectivity","airplane-mode","enable");
adb("install","-r",debug);
let web=await start();await run(web,"1");
web.close();shell("am","force-stop",app);web=await start();await run(web,"2");

// Real export through the system dialogs, then check the saved bytes.
await open(web,"account-demo.html");await until(()=>web.js("!document.querySelector('#export-backup').disabled"),"Export disabled");
await web.js("setTimeout(()=>document.querySelector('#export-backup').click(),50)",false);
await until(()=>web.js("document.querySelector('#ask-dialog')?.open===true"),"Export question not shown");
await web.js("setTimeout(()=>document.querySelector('#ask-dialog .ask-yes').click(),50)",false);
await until(()=>/documentsui/.test(screen()),"System file picker not shown");shot("save-dialog");
await tap(/resource-id="android:id\/button1"/,"Save");
const saved=await until(()=>shell("find","/sdcard/Download","/sdcard/Documents","-name","mafiko-*.json").split("\n").find(Boolean),"No file saved");
// The picker creates the file first; the app fills it a moment later. An empty file must never remain.
const ledger=await until(()=>JSON.parse(shell("cat",saved)),"Saved file stayed empty or incomplete");assert.equal(ledger.accounts.length,1);assert.equal(ledger.accounts[0].name,"Smoke Wallet");assert.equal(ledger.transactions.length,1);
console.log("PASS export: "+saved);
// Restore: pick that same file with the system picker.
await web.js("location.hash='backup-file'");await until(()=>web.js("document.querySelector('#restore-panel').open"),"Restore panel did not open");
await delay(1500);await web.js("(()=>{const i=document.querySelector('#backup-file');i.scrollIntoView({block:'center'});})()");await delay(500);
const box=JSON.parse(await web.js("(()=>{const r=document.querySelector('#backup-file').getBoundingClientRect();return JSON.stringify([r.left+50,r.top+r.height/2,devicePixelRatio]);})()"));
const top=Number(/class="android.webkit.WebView"[^>]*bounds="\[\d+,(\d+)\]/.exec(screen())?.[1]??0);
shell("input","tap",String(Math.round(box[0]*box[2])),String(Math.round(box[1]*box[2]+top)));
await tap(/text="mafiko-[^"]*json"/,"saved backup in the picker");
await until(()=>web.js("document.querySelector('#restore-preview').textContent.trim().length>0"),"Backup was not read");shot("restore-preview");
console.log("PASS import: "+await web.js("document.querySelector('#restore-preview').textContent.trim().slice(0,160)"));

// Night mode, theme bars, back key.
await open(web,"index.html");await delay(800);shell("cmd","uimode","night","yes");
await until(()=>web.js("document.documentElement.dataset.mode==='dark'"),"Page ignored system night mode");await delay(800);shot("dashboard-dark");
shell("cmd","uimode","night","no");await until(()=>web.js("document.documentElement.dataset.mode==='light'"),"Page ignored system day mode");
await web.js("document.querySelector('#app-appearance').click()");await delay(900);shot("themes");shell("input","keyevent","4");
await until(()=>web.js("!document.querySelector('dialog[open]')"),"Back did not close the dialog");assert.match(await web.js("location.pathname"),/index/);
console.log("PASS night mode and back key");
web.close();shell("am","force-stop",app);

// Sign-in: the system opens a browser, and the return address brings the app back.
adb("uninstall",app);adb("install",signIn);shell("cmd","connectivity","airplane-mode","disable");await delay(3000);
const provider=readFileSync(new URL("./provider.js",import.meta.url),"utf8"),step=name=>steps.find(item=>item.name===name),body=item=>"(async()=>{"+item.script+"})()";
async function startSignIn(){const next=await start();await next.cdp("Page.enable",{});await next.cdp("Page.addScriptToEvaluateOnNewDocument",{source:provider});return next;}
web=await startSignIn();await until(()=>web.js("location.pathname==='/welcome.html'&&document.readyState==='complete'"),"First visit did not ask");console.log("PASS first visit: "+await web.js(body(step("first visit asks"))));shot("welcome");
await open(web,"welcome.html");const returning=web.js(body(step("google sign-in")));returning.catch(()=>{});
const state=await until(()=>web.js("JSON.parse(localStorage.getItem('mafiko.mobile.oauth.pending.v1')).state"),"Sign-in was not started");
await until(()=>!new RegExp("mCurrentFocus.*"+app.replaceAll(".","\\.")).test(shell("dumpsys","window")),"The system browser did not open");await delay(1500);shot("system-browser");
shell("am","start","-a","android.intent.action.VIEW","-d","'vn.kuvko.mafiko://signin?state="+state+"&code=synthetic-code-1234567890'");
console.log("PASS google sign-in: "+await returning);await until(()=>web.js("location.pathname==='/index.html'&&document.body?.dataset.boot==='ready'"),"Account did not open");
await run(web,"3",["account synced"]);web.close();shell("am","force-stop",app);web=await startSignIn();await run(web,"4");
// A stray return address must not sign anyone in or change the account.
const account=await web.js("localStorage.getItem('mafiko.account.active')");shell("am","start","-a","android.intent.action.VIEW","-d","'vn.kuvko.mafiko://signin?state=forged&code=forged'");await delay(2500);
assert.equal(await web.js("localStorage.getItem('mafiko.account.active')"),account);console.log("PASS forged return ignored");web.close();

// The file people install: signed with a throwaway key here, started, and checked for crashes.
adb("uninstall",app);adb("logcat","-c");adb("install",release);shell("am","start","-W","-n",app+"/.MainActivity");await delay(6000);shot("release-start");
assert.ok(shell("pidof",app));let words="";
try{await until(()=>{const now=screen();words=[...now.matchAll(/ (?:text|content-desc)="([^"]+)"/g)].map(match=>match[1]).join(" · ");return now.includes('package="'+app+'"')&&/Tổng quan tài chính|Financial dashboard|Welcome to MafiKO|Chào mừng đến MafiKO/.test(words);},"Release build does not show the dashboard");}
finally{console.log("Release screen: "+words.slice(0,600));}
assert.doesNotMatch(adb("logcat","-d","-s","AndroidRuntime:E").toString(),/FATAL/);
assert.throws(()=>shell("run-as",app,"id"),"Release build must not be debuggable");
console.log("Android smoke PASS.");
