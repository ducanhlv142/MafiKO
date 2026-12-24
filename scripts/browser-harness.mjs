// Minimal Chrome DevTools driver for the experience suite. No npm dependency.
import {spawn} from "node:child_process";
import {mkdtemp,readFile,rm,mkdir,writeFile} from "node:fs/promises";
import {once} from "node:events";
import {tmpdir} from "node:os";
import {join} from "node:path";
/** Presses the action button of MafiKO's own confirmation, unless a test sets window.askManually. */
export const PRESS_YES="new MutationObserver(()=>{if(!window.askManually)document.querySelector('#ask-dialog[open] .ask-yes')?.click();}).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['open']})";
export const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function until(check,message,ms=15000){
    const deadline=Date.now()+ms;let failure;
    while(Date.now()<deadline){try{const value=await check();if(value)return value;}catch(error){failure=error;}await delay(60);}
    throw Error(message+(failure?": "+failure.message:""));
}
export async function launchBrowser(){
    const profile=await mkdtemp(join(tmpdir(),"mafiko-experience-"));
    const child=spawn(process.env.CHROME_BIN||"google-chrome",["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--disable-component-update","--no-first-run","--no-default-browser-check","--user-data-dir="+profile,"--remote-debugging-port=0","about:blank"],{stdio:"ignore"});
    const close=async()=>{
        if(child.exitCode===null){const done=once(child,"exit");child.kill();await Promise.race([done,delay(2000)]);if(child.exitCode===null)child.kill("SIGKILL");}
        await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:150}).catch(()=>{});
    };
    try{
        const port=await until(async()=>Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]),"Chrome did not start",30000);
        const target=await until(async()=>(await (await fetch("http://127.0.0.1:"+port+"/json/list")).json()).find(item=>item.type==="page"),"No Chrome page");
        const socket=new WebSocket(target.webSocketDebuggerUrl),pending=new Map(),exceptions=[],requests=[],failures=[],urls=new Map(),retries=[],listeners=new Map();let sequence=0;
        await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
        socket.addEventListener("message",event=>{
            const message=JSON.parse(event.data);
            listeners.get(message.method)?.(message.params);
            if(message.id){const call=pending.get(message.id);pending.delete(message.id);if(message.error)call?.reject(Error(message.error.message));else call?.resolve(message.result);}
            else if(message.method==="Runtime.exceptionThrown")exceptions.push(message.params.exceptionDetails.exception?.description??message.params.exceptionDetails.text);
            else if(message.method==="Network.requestWillBeSent"){requests.push(message.params.request.url);urls.set(message.params.requestId,message.params.request.url);}
            else if(message.method==="Network.loadingFailed")failures.push(urls.get(message.params.requestId)+" "+message.params.errorText+(message.params.canceled?" canceled ":" ")+(message.params.blockedReason??""));
            else if(message.method==="Network.responseReceived"&&message.params.response.status>=400)failures.push(message.params.response.url+" HTTP "+message.params.response.status+(message.params.response.fromServiceWorker?" (service worker)":""));
            else if(message.method==="Runtime.consoleAPICalled"&&String(message.params.args[0]?.value).startsWith("MafiKO startup retry"))retries.push(message.params.args[1]?.value+" network: "+failures.slice(-3).join(" | "));
            else if(message.method==="Page.javascriptDialogOpening")void cdp("Page.handleJavaScriptDialog",{accept:true});
        });
        const cdp=(method,params={})=>new Promise((resolve,reject)=>{
            const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error("DevTools timeout: "+method));},45000);
            const settle=callback=>value=>{clearTimeout(timer);callback(value);};
            pending.set(id,{resolve:settle(resolve),reject:settle(reject)});socket.send(JSON.stringify({id,method,params}));
        });
        const js=async expression=>{
            const result=await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});
            if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
            return result.result.value;
        };
        await cdp("Page.enable");await cdp("Runtime.enable");await cdp("Page.addScriptToEvaluateOnNewDocument",{source:PRESS_YES});await cdp("Network.enable");
        return {
            cdp,js,exceptions,requests,retries,onEvent:(name,handler)=>listeners.set(name,handler),close:async()=>{socket.close();await close();},
            viewport:(width,height,mobile=false)=>cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile}).then(()=>cdp("Emulation.setTouchEmulationEnabled",{enabled:mobile})),
            media:features=>cdp("Emulation.setEmulatedMedia",{features:Object.entries(features).map(([name,value])=>({name,value}))}),
            async go(url){
                // A change of hash alone would stay in the same document.
                if(url.includes("#")){await cdp("Page.navigate",{url:"about:blank"});await until(()=>js("location.href==='about:blank'"),"Blank page");}
                const before=await js("performance.timeOrigin");await cdp("Page.navigate",{url});
                try{await until(()=>js("performance.timeOrigin!=="+before+"&&document.readyState==='complete'&&document.body?.dataset.boot==='ready'"),"Page not ready: "+url,30000);}
                catch(error){throw Error(error.message+" "+await js("JSON.stringify({at:location.href,ready:document.readyState,boot:document.body?.dataset.boot,moved:performance.timeOrigin!=="+before+",text:document.querySelector('#boot-status')?.textContent})").catch(String)+" network: "+JSON.stringify(failures.slice(-6)));}
            },
            async key(name,code=name,keyCode=0,modifiers=0){for(const type of ["rawKeyDown","keyUp"])await cdp("Input.dispatchKeyEvent",{type,key:name,code,windowsVirtualKeyCode:keyCode,modifiers});},
            async shot(name,full=false){
                await delay(700);
                const size=full?(await cdp("Page.getLayoutMetrics")).cssContentSize:undefined;
                const {data}=await cdp("Page.captureScreenshot",{format:"png",captureBeyondViewport:full,...(size?{clip:{x:0,y:0,width:size.width,height:Math.min(size.height,6000),scale:1}}:{})});
                await mkdir("ui-smoke",{recursive:true});await writeFile("ui-smoke/"+name+".png",Buffer.from(data,"base64"));
            },
        };
    }catch(error){await close();throw error;}
}
/**
 * Fills the browser ledger with an invented household. Every name and amount is
 * synthetic. Runs in the page; dates are relative so results do not age.
 */
export const seedLedger=`(async()=>{
    const {openDatabase}=await import('/dist-web/storage/database.js');
    const {createBackup}=await import('/dist-web/storage/backup.js');
    const {inspectFinanceIntegrity}=await import('/dist-web/storage/integrity.js');
    const now=new Date(),pad=n=>String(n).padStart(2,'0');
    const day=(months,date)=>{const d=new Date(now.getFullYear(),now.getMonth()+months,1);const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();const value=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(Math.min(date,last));const today=now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate());return months===0&&value>today?today:value;};
    const after=days=>{const d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+days);return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());};
    const accounts=[['bank','Tài khoản lương','bank',62000000],['cash','Tiền mặt','cash',4500000],['wallet','Ví điện tử','e_wallet',1800000],['card','Thẻ tín dụng','credit_card',0]].map(([id,name,kind,openingBalanceMinor])=>({id,name,kind,currency:'VND',openingBalanceMinor,openingBalanceDate:day(-11,1)}));
    const transactions=[];let n=0;
    const add=(accountId,kind,categoryId,amountMinor,date,note)=>transactions.push({id:'tx-'+pad(++n)+'-'+date,accountId,kind,categoryId,amountMinor,date,note});
    const swing=[0,3,-2,6,1,-4,9,2,-3,5,12,4];
    for(let i=0;i<12;i++){const m=i-11,s=swing[i];
        add('bank','income','salary',28000000+(i>6?2500000:0),day(m,5),'Lương tháng');
        if(i%4===2)add('bank','income','bonus',6500000,day(m,18),'Thưởng dự án');
        add('bank','expense','housing',7200000,day(m,3),'Tiền nhà');
        add('wallet','expense','food',150000,day(m,2),'Cà phê với bạn cũ');
        add('bank','expense','food',4800000+s*210000,day(m,12),'Ăn uống trong tháng');
        add('bank','expense','transport',1300000+s*40000,day(m,14),'Đi lại');
        add('cash','expense','custom-00000000-0000-4000-8000-000000000001',220000,day(m,9),'Khám răng định kỳ');
        if(i%3===1)add('bank','expense','custom-00000000-0000-4000-8000-000000000002',3200000,day(m,20),'Khóa học tiếng Nhật');
        if(i===6)add('bank','expense','custom-00000000-0000-4000-8000-000000000003',11800000,day(m,22),'Chuyến đi Hội An cả nhà');
        if(i===10)add('bank','expense','custom-00000000-0000-4000-8000-000000000003',7400000,day(m,24),'Tai nghe chống ồn');}
    const month=day(0,1).slice(0,7);
    const budgets=[['food',7000000],['transport',2000000],['custom-00000000-0000-4000-8000-000000000003',1500000],['custom-00000000-0000-4000-8000-000000000001',200000]].map(([categoryId,limitMinor])=>({id:month+':VND:'+categoryId,month,currency:'VND',categoryId,limitMinor}));
    const loans=[{id:'loan-a',direction:'borrowed',counterparty:'Ngân hàng (vay mua xe)',accountId:'bank',currency:'VND',principalMinor:24000000,startDate:day(-9,10),dueDate:after(5),annualRateBps:850,note:''},{id:'loan-b',direction:'lent',counterparty:'Bạn cùng phòng',accountId:'bank',currency:'VND',principalMinor:3000000,startDate:day(-3,8),dueDate:after(24),annualRateBps:0,note:''}];
    const loanPayments=[1,2,3,4,5,6,7,8].map(i=>({id:'pay-'+i,loanId:'loan-a',accountId:'bank',principalMinor:1500000,interestMinor:140000,feeMinor:0,date:day(i-9,25),note:''}));
    const savingsPlans=[{id:'sv',name:'Quỹ dự phòng',kind:'flexible',accountId:'bank',currency:'VND',initialMinor:30000000,startDate:day(-10,2),annualRateBps:450,interestMethod:'simple',note:''}];
    const goals=[{id:'g1',name:'Quỹ dự phòng 6 tháng',currency:'VND',targetMinor:90000000,sourceKind:'savings',sourceId:'sv',manualMinor:0,note:''},{id:'g2',name:'Về quê ăn Tết cùng ba mẹ',currency:'VND',targetMinor:12000000,sourceKind:'manual',manualMinor:8600000,deadline:after(45),note:''}];
    const recurringRules=[{id:'r1',name:'Internet gia đình',accountId:'bank',currency:'VND',kind:'expense',amountMinor:265000,categoryId:'housing',note:'',frequency:'monthly',startDate:after(-2),cursor:0,paused:false}];
    const db=await openDatabase();
    try{
        const extra=[['custom-00000000-0000-4000-8000-000000000001','Sức khỏe'],['custom-00000000-0000-4000-8000-000000000002','Học tập'],['custom-00000000-0000-4000-8000-000000000003','Trải nghiệm']].map(([id,name])=>({id,kind:'expense',name,archived:false}));
        await new Promise((ok,fail)=>{const tx=db.transaction('categories','readwrite');for(const row of extra)tx.objectStore('categories').put(row);tx.oncomplete=ok;tx.onabort=()=>fail(tx.error);});
        const known=new Set((await createBackup(db)).categories.filter(c=>!c.archived).map(c=>c.id));
        for(const t of transactions)if(!known.has(t.categoryId))throw Error('Unknown category '+t.categoryId);
        await new Promise((ok,fail)=>{const stores={accounts,transactions,budgets,loans,loanPayments,savingsPlans,goals,recurringRules};const tx=db.transaction(Object.keys(stores),'readwrite');for(const [name,rows] of Object.entries(stores))for(const row of rows)tx.objectStore(name).put(row);tx.oncomplete=ok;tx.onabort=()=>fail(tx.error);});
        const report=inspectFinanceIntegrity(await createBackup(db));
        if(!report.ok)throw Error('Synthetic ledger is invalid: '+JSON.stringify(report).slice(0,400));
        return transactions.length;
    }finally{db.close();}
})()`;
