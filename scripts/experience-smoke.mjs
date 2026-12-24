// End-to-end checks for the next generation experience: theme engine, layered
// dashboard, Calm Mode, MafiKO Mind and responsive layout. Synthetic data only.
import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtemp,readdir,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createLocalServer} from "./serve.mjs";
import {delay,launchBrowser,seedLedger,until} from "./browser-harness.mjs";

const server=createLocalServer();server.listen(0,"127.0.0.1");await once(server,"listening");
const origin="http://127.0.0.1:"+server.address().port;
const downloads=await mkdtemp(join(tmpdir(),"mafiko-mind-export-"));
let browser;
try{
    browser=await launchBrowser();
    const {js,go,viewport,media,shot,cdp,key}=browser,quote=JSON.stringify;
    const click=async selector=>{await until(()=>js("!!document.querySelector("+quote(selector)+")"),"Missing "+selector);await js("document.querySelector("+quote(selector)+").click()");};
    const fill=(selector,value)=>js("(()=>{const e=document.querySelector("+quote(selector)+");e.value="+quote(value)+";e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    const text=selector=>js("document.querySelector("+quote(selector)+")?.textContent??''");
    const root=name=>js("document.documentElement.dataset["+quote(name)+"]??null");
    const saved=name=>js("localStorage.getItem('mafiko.preferences."+name+"')");
    const prefer=values=>js("(()=>{for(const [k,v] of Object.entries("+quote(values)+"))v===null?localStorage.removeItem('mafiko.preferences.'+k):localStorage.setItem('mafiko.preferences.'+k,v);})()");
    const dashboard=async()=>{await go(origin+"/index.html");await until(()=>js("!document.querySelector('#result').hidden"),"Dashboard not ready");};
    const mind=async(section="today")=>{await go(origin+"/mind.html#"+section);await until(()=>js("document.querySelector('#mind-body').childElementCount>0"),"Mind not ready");};
    const said=expected=>until(async()=>(await text("#mind-status")).includes(expected),"Status did not say: "+expected);
    const ledger=()=>js("(async()=>{const {openDatabase}=await import('/dist-web/storage/database.js');const {createBackup}=await import('/dist-web/storage/backup.js');const db=await openDatabase();try{return JSON.stringify({...await createBackup(db),exportedAt:''});}finally{db.close();}})()");

    await viewport(1440,900);await media({"prefers-color-scheme":"light"});
    await go(origin+"/index.html");await prefer({language:"vi",season:"classic"});
    assert.ok(await js(seedLedger)>70);
    const original=await ledger();

    // ---- Theme engine: preview is not saved, cancel restores, apply persists ----
    await dashboard();
    const figures=await text("#worth");
    await click("#app-appearance");await until(()=>js("document.querySelectorAll('.theme-card').length===11"),"Theme gallery incomplete");
    await click("input[name=app-season][value=tet]");await until(async()=>await root("season")==="tet","Preview not applied");
    assert.equal(await saved("season"),"classic","Preview must not be saved");
    assert.equal(await js("document.querySelector('.hero .scene').dataset.scene"),"tet");
    await shot("experience-theme-gallery");
    await click("#appearance-cancel");await until(async()=>await root("season")===null,"Cancel did not restore the theme");
    await click("#app-appearance");await click("input[name=app-season][value=ocean]");await click("input[name=app-theme][value=dark]");await click("#appearance-apply");
    await until(()=>js("!document.querySelector('#appearance-dialog').open"),"Dialog still open");
    assert.deepEqual([await saved("season"),await saved("theme")],["ocean","dark"]);
    await dashboard();assert.deepEqual([await root("season"),await root("mode")],["ocean","dark"]);
    // Every theme, both modes: same figures, unchanged financial colours, artwork present.
    const semantic={};
    for(const mode of ["light","dark"])for(const theme of ["classic","midnight","aurora","zen","ocean","sakura","autumn","christmas","new-year","tet"]){
        await prefer({season:theme,theme:mode});await dashboard();
        assert.equal(await text("#worth"),figures,theme+" changed figures");
        const state=await js("(()=>{const s=getComputedStyle(document.documentElement),scene=document.querySelector('.hero .scene');return {colors:['--positive','--negative','--warning'].map(n=>s.getPropertyValue(n).trim()).join(),art:!!scene.querySelector('svg')||getComputedStyle(scene).backgroundImage.includes('christmas-banner'),overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth};})()");
        semantic[mode]??=state.colors;assert.equal(state.colors,semantic[mode],theme+" changed financial meaning");
        assert.ok(state.art,theme+" has no artwork");assert.ok(state.overflow<=1,theme+" overflows");
        await shot("theme-"+theme+"-"+mode);
    }
    await prefer({season:"classic",theme:"light",decor:"off"});await dashboard();
    assert.equal(await js("getComputedStyle(document.querySelector('.hero .scene')).display"),"none","Decoration switch ignored");
    await prefer({decor:"on",motion:"reduced"});await dashboard();
    assert.equal(await js("document.getAnimations().length"),0,"In-app reduced motion ignored");
    await prefer({motion:"system"});await media({"prefers-color-scheme":"light","prefers-reduced-motion":"reduce"});await dashboard();
    assert.equal(await js("document.getAnimations().length"),0,"System reduced motion ignored");
    await media({"prefers-color-scheme":"light"});
    console.log("Theme engine PASS: preview/cancel/apply, 20 palettes, constant financial colours, decoration and motion switches.");

    // ---- Dashboard: layers, keyboard-readable charts, arrangement ----
    await dashboard();
    assert.match(await text("#essential"),/Internet gia đình/);assert.match(await text("#essential"),/Vượt hạn mức/);
    assert.equal(await js("document.querySelectorAll('.layer:not([hidden])').length"),1);
    await js("document.querySelector('#tab-overview').focus()");await key("ArrowRight","ArrowRight",39);
    await until(()=>js("document.activeElement.id==='tab-intelligence'&&!document.querySelector('#layer-intelligence').hidden"),"Tabs do not follow the keyboard");
    const slider="document.querySelector('#trend-chart .chart')";
    await until(()=>js("!!"+slider+".querySelector('svg')"),"Chart not drawn after its layer opened");
    await js(slider+".focus()");const latest=await js(slider+".getAttribute('aria-valuetext')");
    await key("ArrowLeft","ArrowLeft",37);const earlier=await js(slider+".getAttribute('aria-valuetext')");
    assert.notEqual(earlier,latest);assert.match(earlier,/Tài sản ròng: .+₫/);assert.equal(await js(slider+".querySelector('.chart-tip').hidden"),false);
    assert.match(await text("#projection"),/không phải dự báo chắc chắn/);assert.match(await text("#stability"),/tháng/);
    await shot("dashboard-intelligence",true);
    await click("#tab-overview");await click("#customize");
    assert.equal(await js("[...document.querySelectorAll('[data-widget=due] .widget-tools button')].some(b=>b.getAttribute('aria-label').startsWith('Ẩn'))"),false,"Due list can be hidden");
    await js("document.querySelector('[data-widget=goals] .widget-tools button[aria-label^=\"Ẩn\"]').click()");
    await js("document.querySelector('[data-widget=budgets] .widget-tools button[aria-label^=\"Đưa lên\"]').click()");await delay(400);
    await shot("dashboard-arranging",true);await dashboard();
    assert.deepEqual(await js("[...document.querySelectorAll('[data-widgets=overview]>[data-widget]')].map(n=>n.dataset.widget+(n.hidden?'-':''))"),["budgets","flow","goals-","due"]);
    await click("#customize");await click("#layout-reset");await until(()=>js("!document.querySelector('[data-widget=goals]').hidden"),"Layout reset failed");await click("#customize");
    console.log("Dashboard PASS: essentials, layers, keyboard chart reading, saved arrangement and reset.");

    // ---- MafiKO Mind ----
    await mind("today");
    await click("#checkin-form button[type=submit]");await said("Chọn một cảm xúc");
    const feelings=["fomo","fomo","calm","excited","anxious","calm"];
    const options=await js("[...document.querySelectorAll('#checkin-form [name=transaction] option')].map(o=>[o.value,o.textContent])");
    const headphones=options.find(([,label])=>label.includes("Tai nghe"))[0],coffee=options.find(([,label])=>label.includes("Cà phê"))[0];
    for(const [index,feeling] of feelings.entries()){
        await click("#checkin-form input[value="+feeling+"]");
        await fill("#checkin-form textarea",index===0?"Thấy ai cũng mua nên muốn mua theo":"");
        if(index<2||index===2)await fill("#checkin-form [name=transaction]",index<2?headphones:coffee);
        await click("#checkin-form button[type=submit]");await until(()=>js("document.querySelectorAll('.entry-list li').length==="+(index+1)),"Check-in not listed");
    }
    await fill("#focus-form input","Đủ dùng, đủ rảnh để ăn cơm tối cùng gia đình");await click("#focus-form button");await said("Đã lưu");
    await shot("mind-today",true);
    // Decision with a pause: choosing stays possible while the pause is running.
    await mind("decisions");
    await fill("#decision-form [name=title]","Mua xe máy điện");await fill("#decision-form [name=reason]","Xe cũ hay hỏng, đi làm trễ hai lần trong tháng");
    await click("#decision-form input[name=decision-emotion][value=excited]");await fill("#decision-form [name=options]","Sửa xe cũ, đi xe buýt ba tháng");await fill("#decision-form [name=risks]","Pin yếu sau vài năm");
    await click("#decision-form .chip input[value=freedom]");await click("#decision-important");
    assert.equal(await js("document.querySelectorAll('#pause-box textarea').length"),4);
    await fill("#pause-box select","7d");await fill("#pause-box [name=answer-goal]","Đi làm đúng giờ mà không lo xe hỏng");await shot("mind-decision-pause",true);
    await click("#decision-form button[type=submit]");await said("Đã lưu quyết định");
    assert.match(await text(".decision-status"),/Đang suy nghĩ đến/);assert.equal(await js("[...document.querySelectorAll('.decision .actions button')].some(b=>b.disabled)"),false,"A pause must never block a choice");
    await js("[...document.querySelectorAll('.decision .actions button')].find(b=>b.textContent==='Tôi sẽ làm').click()");await said("Đã ghi nhận");
    await js("document.querySelector('.decision-after details').open=true");await fill(".decision [name=outcome]","Đi làm đúng giờ, tốn ít tiền xăng hơn");await fill(".decision [name=lesson]","Chờ một tuần giúp mặc cả được giá tốt hơn");
    await click(".decision-after button[type=submit]");await said("Đã lưu phần nhìn lại");
    assert.match(await text(".then-now"),/Xe cũ hay hỏng[\s\S]*Chờ một tuần/);await shot("mind-decision-then-now",true);
    // Values, resilience, reflection.
    await mind("values");
    for(const value of ["family","freedom","knowledge"]){await click("#value-choices input[value="+value+"]");await until(()=>js("document.querySelector('#value-choices input[value="+value+"]').checked"),"Value not saved");await said("Đã lưu");await js("document.querySelector('#mind-status').textContent=''");}
    await js("document.querySelector('#value-assign').open=true");
    await js("(()=>{const label=[...document.querySelectorAll('.assign-list label')].find(l=>l.textContent.startsWith('Ăn uống'));const s=label.querySelector('select');s.value='family';s.dispatchEvent(new Event('change'));})()");await until(()=>js("!!document.querySelector('[data-category=food]').closest('label').querySelector('.assign-note').textContent"),"Link was not saved");
    assert.match(await text("#value-shares"),/Gia đình.*%/);
    // A main category can hand its value to everything below it in one step.
    if(await js("!!document.querySelector('.assign-all:not([hidden])')")){await js("document.querySelector('.assign-all:not([hidden])').click()");await until(()=>js("(()=>{const g=document.querySelector('.assign-group');const v=[...g.querySelectorAll('select')].map(s=>s.value);return v.every(x=>x&&x===v[0]);})()"),"The whole group was not linked");}
    // Linking many categories in a row: the list stays open and in place, and nothing already linked is lost.
    const linkValue=(id,value)=>js(`(()=>{const s=document.querySelector('[data-category="${id}"]');s.focus({preventScroll:true});s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change'));})()`);
    await fill("#independence-form [name=meaning]","Bản nháp chưa lưu");await js("document.querySelector('[data-category=housing]').scrollIntoView({block:'center'})");await delay(100);
    const rowHeight=()=>js("document.querySelector('[data-category=housing]').closest('label').getBoundingClientRect().height"),calmHeight=await rowHeight();
    const listTop=await js("scrollY");await js("window.sameList=document.querySelector('#value-assign')");
    await Promise.all([linkValue("housing","freedom"),linkValue("transport","knowledge"),linkValue("shopping","family")]);
    await until(()=>js("[...document.querySelectorAll('.assign-note')].filter(n=>n.textContent).length>=3"),"Links were not saved");
    assert.equal(await rowHeight(),calmHeight,"The saved note must not move the list");
    assert.deepEqual(await js("[window.sameList.isConnected,window.sameList.open,scrollY,document.activeElement.dataset.category]"),[true,true,listTop,"shopping"]);await shot("mind-values-assign");
    await js("document.querySelector('#value-choices input[value=community]')?.focus()");await click("#value-choices input[value=health]");await until(()=>js("document.querySelector('#value-choices input[value=health]').checked&&!window.sameList.isConnected"),"Value not added");
    assert.equal(await js("document.activeElement.value"),"community","Saving must not move the keyboard focus");
    assert.deepEqual(await js("[document.querySelector('#value-assign').open,...['food','housing','transport','shopping'].map(id=>document.querySelector('[data-category=\"'+id+'\"]').value),document.querySelector('#independence-form [name=meaning]').value]"),[true,"family","freedom","knowledge","family","Bản nháp chưa lưu"]);
    await go(origin+"/mind.html#values");await until(()=>js("document.querySelector('[data-category=housing]')?.value==='freedom'"),"Links were not kept");
    await fill("#independence-form [name=months]","24");await fill("#independence-form [name=meaning]","Dám nhận việc mình thích");await click("#independence-form button[type=submit]");await said("Đã lưu mục tiêu");assert.equal(await js("getComputedStyle(document.querySelector('#value-shares .track')).display"),"block","Shared data styles missing");
    const mindCovers=/khoảng ([\d,]+) tháng/.exec(await text("#mind-body"))[1];await shot("mind-values",true);
    await mind("resilience");await click("input[name=scenario][value=income-loss]");await click("#scenario-form button[type=submit]");
    await until(()=>js("!!document.querySelector('#scenario-result svg')"),"Scenario chart missing");assert.match(await text("#scenario-result"),/Kịch bản giả định, không phải dự báo/);await shot("mind-resilience",true);
    await mind("reflection");await fill("#reflection-form textarea","Tuần này mình đã nói không với một món đồ chỉ để khoe.");await click("#reflection-form button[type=submit]");await said("Đã cất vào nhật ký");
    assert.match(await text("#month-review"),/Chờ một tuần/);assert.doesNotMatch(await text("#mind-body"),/điểm số|\/100/);await shot("mind-reflection",true);
    // AI companion: nothing selected by default, consent bound to the previewed text.
    await mind("companion");
    assert.equal(await js("document.querySelectorAll('.scope-list input:checked').length"),0);
    await click(".scope-list input[value=decisions]");await click("#companion-form button[type=submit]");await until(()=>js("document.querySelector('#companion-preview').value.length>0"),"Preview missing");
    const prompt=await js("document.querySelector('#companion-preview').value");
    assert.ok(prompt.includes("Mua xe máy điện")&&!prompt.includes("fomo")&&!prompt.includes("Tuần này mình")&&!prompt.includes("Tai nghe"),"Unselected data entered the prompt");
    assert.equal(await js("document.querySelector('#companion-copy').disabled"),true);await click("#companion-consent");await until(()=>js("!document.querySelector('#companion-copy').disabled"),"Consent did not enable copying");
    await shot("mind-companion",true);await fill("#companion-form [name=question]","Đổi câu hỏi");assert.equal(await js("document.querySelector('.companion-result').hidden&&document.querySelector('#companion-copy').disabled"),true,"Consent survived a change");
    // Awareness layer on the dashboard, and Calm Mode.
    await dashboard();const covers=/([\d,]+) tháng/.exec(await text("#stability"))[1];
    await click("#tab-awareness");assert.ok((await text("#aware-independence")).includes(covers+" / 24"),"Dashboard figures disagree");assert.equal(covers,mindCovers,"Dashboard and Mind disagree on months covered");
    await until(async()=>(await text("#aware-feelings")).includes("7.400.000"),"Linked spending missing");
    await click("#aware-checkin [data-emotion=calm]");await until(async()=>(await text("#checkin-status")).includes("Đã ghi"),"One-tap check-in failed");await shot("dashboard-awareness",true);
    await click("#tab-overview");await click("#app-calm");await until(async()=>await root("calm")==="on","Calm Mode did not start");
    const blurred=selector=>js("getComputedStyle(document.querySelector("+quote(selector)+")).filter!=='none'");
    assert.equal(await blurred(".hero-number"),true);assert.equal(await blurred(".hero-facts [data-essential] dd"),false,"Debt was hidden");
    assert.equal(await js("[...document.querySelectorAll('#essential .num,#due td,#budgets strong')].some(e=>getComputedStyle(e).filter!=='none')"),false,"Obligations were hidden");
    assert.equal(await js("document.querySelector('#essential').offsetHeight>0&&document.querySelector('#worth-chart').offsetHeight===0"),true);
    assert.match(await text("#hero-focus"),/ăn cơm tối/);assert.equal(await js("document.querySelector('#calm-question').hidden"),true,"Question appeared unasked");
    await click("#calm-ask");assert.equal(await js("document.querySelector('#calm-question').hidden"),false);await shot("calm-mode");
    await click("#calm-reveal");assert.equal(await blurred(".hero-number"),false);
    await go(origin+"/account-demo.html");await until(()=>js("!!document.querySelector('.wallet-value')"),"Wallets missing");assert.equal(await blurred(".wallet-value"),true,"Calm Mode did not carry over");
    await click("#calm-off");assert.equal(await root("calm"),null);assert.equal(await js("!!document.querySelector('#calm-bar')"),false);
    // Encryption, lock, wrong passphrase, export, import, erase.
    await mind("privacy");await fill("#mind-password","synthetic mind passphrase");await fill("#mind-password-repeat","synthetic mind passphrasE");await click("#mind-encrypt");await said("không khớp");
    await fill("#mind-password","synthetic mind passphrase");await fill("#mind-password-repeat","synthetic mind passphrase");await click("#mind-encrypt");await until(()=>js("!!document.querySelector('#mind-lock')"),"Encryption failed",30000);
    const stored=await js("new Promise((ok,fail)=>{const r=indexedDB.open('mafiko-mind');r.onsuccess=()=>{const g=r.result.transaction('journal').objectStore('journal').getAll();g.onsuccess=()=>{r.result.close();ok(JSON.stringify(g.result));};};r.onerror=fail;})");
    assert.ok(!stored.includes("xe máy điện")&&stored.includes("vault"),"Journal readable at rest");
    await mind("decisions");assert.match(await text("#mind-body"),/Nhật ký đang khóa/);assert.ok(!(await text("body")).includes("Mua xe máy điện"));await shot("mind-locked");
    await fill("#mind-unlock-password","an incorrect passphrase");await click("#mind-unlock");await until(async()=>(await text("#mind-status")).includes("không đúng"),"Wrong passphrase accepted",30000);
    await fill("#mind-unlock-password","synthetic mind passphrase");await click("#mind-unlock");await until(async()=>(await text("#mind-body")).includes("Mua xe máy điện"),"Unlock failed",30000);
    await cdp("Page.setDownloadBehavior",{behavior:"allow",downloadPath:downloads});
    await js("location.hash='privacy'");await click("#mind-export");
    const file=await until(async()=>(await readdir(downloads)).find(name=>name.endsWith(".json")),"Export missing"),exported=await until(async()=>JSON.parse(await readFile(join(downloads,file),"utf8")),"Export incomplete");
    assert.equal(exported.app,"MafiKO-Mind");assert.equal(exported.journal.decisions[0].title,"Mua xe máy điện");
    await fill("#mind-erase-word","sai");await click("#mind-erase");await said("Chưa xóa");await fill("#mind-erase-word","xoa");await click("#mind-erase");await said("Đã xóa toàn bộ");
    const {root:{nodeId}}=await cdp("DOM.getDocument"),input=await cdp("DOM.querySelector",{nodeId,selector:"#mind-import-file"});await cdp("DOM.setFileInputFiles",{nodeId:input.nodeId,files:[join(downloads,file)]});
    await click("#mind-import");await said("Đã gộp");await js("location.hash='decisions'");await until(async()=>(await text("#mind-body")).includes("Mua xe máy điện"),"Import did not restore the journal");
    // The ledger must be byte-for-byte what it was, and nothing may have left this origin.
    assert.equal(await ledger(),original,"Mind changed the ledger");assert.ok(!(await ledger()).includes("Mua xe máy điện"));
    // Account mode never exposes the browser ledger through Mind.
    await go(origin+"/mind.html?workspace=shared#resilience");await until(()=>js("!!document.querySelector('#scenario-form')"),"Mind unavailable in account mode");
    assert.equal(await js("document.querySelector('#scenario-form [name=income]').value"),"","Browser ledger leaked into account mode");
    assert.equal(await js("document.querySelector('#app-nav a[data-nav=home]').search"),"?workspace=shared");
    console.log("MafiKO Mind PASS: check-ins, decisions, pause, values, scenarios, reflection, AI consent, Calm Mode, encryption, export/import/erase, unchanged ledger.");

    // ---- Confirmation dialog and wallets ----
    await js("window.askManually=true");await go(origin+"/account-demo.html");await js("window.askManually=true");
    const button=(name,text)=>`[...document.querySelectorAll(".wallet-card")].find(c=>c.textContent.includes(${JSON.stringify(name)}))?.querySelector(${JSON.stringify(text)})`;
    const wallet=async (id,name)=>js(`(async()=>{const {openDatabase}=await import('/dist-web/storage/database.js'),{IndexedDbFinanceRepository}=await import('/dist-web/infrastructure/indexeddb/finance-repository.js');const db=await openDatabase();try{await new IndexedDbFinanceRepository(db).execute({type:"account.create",account:{id:${JSON.stringify(id)},name:${JSON.stringify(name)},kind:"e_wallet",currency:"VND",openingBalanceMinor:${id==="spare"?0:1250000},openingBalanceDate:"2026-01-01"},maxDate:new Date().toISOString().slice(0,10)});}finally{db.close();}})()`);
    await wallet("locked","Ví bị khóa thử");await wallet("spare","Ví tạo nhầm");await go(origin+"/account-demo.html");await js("window.askManually=true");
    const manage=async name=>{await until(()=>js("!!"+button(name,".wallet-manage")),"No card "+name);await js(button(name,".wallet-manage")+".click()");await until(()=>js("document.querySelector('#wallet-dialog')?.open"),"No wallet panel");await delay(350);};
    await manage("Ví bị khóa thử");assert.equal(await js("document.querySelector('#wallet-close').disabled&&!document.querySelector('#wallet-freeze').disabled&&!document.querySelector('#wallet-delete').disabled"),true);await shot("wallet-manage");
    await js("document.querySelector('#wallet-freeze').click()");await until(()=>js(button("Ví bị khóa thử",".wallet-badge")+"?.textContent.length>0"),"Not frozen");
    await manage("Ví bị khóa thử");await js("document.querySelector('#wallet-write-off').click()");await until(()=>js("document.querySelector('#ask-dialog')?.open"),"No question");await delay(350);await shot("ask-danger");
    assert.equal(await js("document.activeElement.className"),"ask-no","The safe button must have focus");assert.equal(await js("document.querySelector('#ask-dialog').getAttribute('role')"),"alertdialog");
    await cdp("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    await until(()=>js("!document.querySelector('#ask-dialog')"),"Escape did not close the question");assert.equal(await js("document.querySelector('#wallet-dialog').open"),true,"Escape must only answer the question");
    await js("document.querySelector('#wallet-write-off').click()");await until(()=>js("document.querySelector('#ask-dialog')?.open"),"No second question");await js("document.querySelector('#ask-dialog .ask-yes').click()");
    await until(()=>js("!document.querySelector('#closed-wallets').hidden&&document.querySelector('#closed-wallets').textContent.includes('Ví bị khóa thử')"),"Wallet not closed");
    await manage("Ví tạo nhầm");await js("document.querySelector('#wallet-delete').click()");await until(()=>js("document.querySelector('#ask-dialog')?.open"),"No delete question");await js("document.querySelector('#ask-dialog .ask-yes').click()");
    await until(()=>js("!document.body.textContent.includes('Ví tạo nhầm')"),"Wallet not deleted");await js("document.querySelector('#closed-wallets').open=true");await delay(200);await shot("wallets-closed",true);
    // A closed wallet takes no new records, but its history stays readable.
    await go(origin+"/transactions.html?wallet=locked");await js("window.askManually=true");await until(()=>js("document.querySelector('#history-wallet').value==='locked'&&document.querySelectorAll('#history li').length===1"),"Closed wallet history missing");
    assert.equal(await js("[...document.querySelector('#account').options].find(o=>o.value==='locked').disabled&&document.querySelector('#account').value!=='locked'"),true);
    await js("document.querySelector('#history .ledger-open').click()");await until(()=>js("document.querySelector('#edit-dialog').open"),"Record did not open");
    await js("document.querySelector('#edit-delete').click()");await until(()=>js("document.querySelector('#ask-dialog')?.open"),"No transaction question");await delay(350);await shot("ask-transaction");
    for(const width of [320,390]){await viewport(width,844,true);await delay(400);assert.ok(await js("(()=>{const b=document.querySelector('#ask-dialog').getBoundingClientRect();return b.left>=0&&b.right<=innerWidth&&b.bottom<=innerHeight+1&&[...document.querySelectorAll('.ask-actions button')].every(x=>x.getBoundingClientRect().height>=44&&x.scrollWidth<=x.clientWidth);})()"),"Question does not fit "+width);await shot("ask-mobile-"+width);}
    await js("document.querySelector('.ask-no').click()");await go(origin+"/account-demo.html");await js("window.askManually=true");await manage("Ví bị khóa thử").catch(()=>{});await shot("wallet-manage-mobile");await js("document.querySelector('#wallet-dialog')?.close()");await viewport(1440,1000);
    console.log("Dialog and wallet PASS: safe default, Escape means no, freeze, loss, close, delete, view-only history.");

    // ---- Category tree ----
    const press=async(name,code=name,vk=0)=>{await cdp("Input.dispatchKeyEvent",{type:"keyDown",key:name,code,windowsVirtualKeyCode:vk,...(name==="Enter"?{text:"\r"}:{})});await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:name,code,windowsVirtualKeyCode:vk});await delay(60);};
    const mouse=async(expression,click=true)=>{const at=await js(`(()=>{const e=${expression};e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",...at});if(click){await cdp("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,...at});await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,...at});}await delay(150);};
    const rows=()=>js("[...document.querySelectorAll('.category-row')].map(r=>r.querySelector('.category-name').firstChild.textContent)"),row=text=>`[...document.querySelectorAll('.category-row')].find(r=>r.querySelector('.category-name').firstChild.textContent===${JSON.stringify(text)})`;
    const parentOpen="document.querySelector('#category-parent').parentElement.querySelector('.category-open')";
    await go(origin+"/categories.html");await until(()=>js("!document.querySelector('#category-controls').disabled"),"Categories not ready");
    for(const [name,parent] of [["Bữa sáng thử","food"],["Bữa trưa thử","food"]]){
        await js(`document.querySelector('#category-name').value=${JSON.stringify(name)};document.querySelector('#category-parent').value=${JSON.stringify(parent)};document.querySelector('#category-save').click()`);
        await until(()=>js(`document.querySelector('#category-list').textContent.includes(${JSON.stringify(name)})&&!document.querySelector('#category-controls').disabled`),"A new sub-category must be visible: "+name);
    }
    await go(origin+"/categories.html");await until(()=>js("!document.querySelector('#category-controls').disabled"),"Categories not ready");
    assert.equal(await js("document.querySelector('#category-list').textContent.includes('Bữa sáng thử')"),false,"Sub-categories start closed");
    await mouse("document.querySelector('.category-toggle[data-group=food]')");assert.equal(await js("document.querySelector('#category-list').textContent.includes('Bữa sáng thử')&&document.activeElement.dataset.group==='food'"),true);
    await mouse(parentOpen);await until(()=>js("document.querySelector('#category-dialog')?.open"),"A real click must open the tree");
    assert.ok(!(await rows()).includes("Bữa sáng thử"));await mouse(row("Ăn uống"));assert.ok((await rows()).includes("Bữa sáng thử")&&(await rows()).includes("Chọn “Ăn uống”"));await delay(250);await shot("category-tree");
    await mouse(row("Bữa trưa thử"));assert.equal(await js("document.querySelector('#category-parent').selectedOptions[0].text"),"Ăn uống / Bữa trưa thử");
    // Keyboard: search without accents, open and close a group, Escape changes nothing.
    await press("Enter","Enter",13);await until(()=>js("document.querySelector('#category-dialog')?.open"),"Enter must open the tree");
    assert.equal(await js("document.activeElement.querySelector('.category-name').textContent"),"Bữa trưa thử","Opens at the current choice");
    await press("ArrowLeft","ArrowLeft",37);await press("ArrowLeft","ArrowLeft",37);assert.ok(!(await rows()).includes("Bữa trưa thử"));await press("ArrowRight","ArrowRight",39);assert.ok((await rows()).includes("Bữa trưa thử"));
    await js("(()=>{const s=document.querySelector('.category-search');s.focus();s.value='bua sang';s.dispatchEvent(new Event('input'));})()");assert.deepEqual(await rows(),["Bữa sáng thử"]);
    await press("Escape","Escape",27);await press("Escape","Escape",27);await until(()=>js("!document.querySelector('#category-dialog')"),"Escape must close the tree");assert.equal(await js("document.querySelector('#category-parent').selectedOptions[0].text"),"Ăn uống / Bữa trưa thử");
    for(const width of [1000,768,390,320]){await viewport(width,844,width<600);await delay(200);assert.ok(await js("(()=>{const f=document.querySelector('.category-table'),r=f.getBoundingClientRect();return f.scrollWidth<=f.clientWidth+1&&[...f.querySelectorAll('.category-actions button')].every(b=>b.getBoundingClientRect().right<=r.right+1);})()"),"Category actions are cut off at "+width);}
    await go(origin+"/transactions.html");await until(()=>js("!!document.querySelector('#entry-category')?.parentElement.matches('.category-pick')&&!document.querySelector('#save').disabled"),"Transaction form not ready");await js("window.askManually=true");
    await js("document.querySelector('#entry-category').parentElement.querySelector('.category-open').click()");await until(()=>js("document.querySelector('#category-dialog')?.open"),"No tree on phone");await delay(300);
    assert.ok(await js("(()=>{const b=document.querySelector('#category-dialog').getBoundingClientRect();return b.left>=0&&b.right<=innerWidth&&b.bottom<=innerHeight+1&&[...document.querySelectorAll('.category-row')].every(r=>r.getBoundingClientRect().height>=44);})()"),"Tree does not fit a phone");
    await js(row("Ăn uống")+".click()");await js(row("Chọn “Ăn uống”")+".click()");assert.equal(await js("document.querySelector('#entry-category').value"),"food");await viewport(1440,1000);
    // The destructive button stays readable while the pointer is on it.
    await js("document.querySelector('#history .ledger-open[data-id]').click();document.querySelector('#edit-delete').click()");await until(()=>js("document.querySelector('#ask-dialog')?.open"),"No question");await delay(300);
    const normal=await js("getComputedStyle(document.querySelector('.ask-yes')).color");await mouse("document.querySelector('.ask-yes')",false);await delay(300);
    assert.equal(await js("getComputedStyle(document.querySelector('.ask-yes')).color"),normal);assert.notEqual(await js("getComputedStyle(document.querySelector('.ask-yes')).backgroundColor"),await js("getComputedStyle(document.querySelector('.ask-no')).backgroundColor"));
    assert.ok(await js("(()=>{const c=document.createElement('canvas').getContext('2d'),l=v=>{c.fillStyle=v;c.fillRect(0,0,1,1);const [r,g,b]=[...c.getImageData(0,0,1,1).data].map(x=>(x/=255)<=.03928?x/12.92:((x+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b;},s=getComputedStyle(document.querySelector('.ask-yes')),a=l(s.color),b=l(s.backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5;})()"),"Hovered delete button is hard to read");
    await js("document.querySelector('.ask-no').click()");await until(()=>js("!document.querySelector('#ask-dialog')"),"Question stayed");await js("document.querySelector('#edit-dialog').close()");
    console.log("Category tree PASS: closed first, opens on click, keyboard, search without accents, phone sheet, actions never cut off.");

    // ---- Everyday entry: short amounts, suggestions, undo, filters, one-step fixes ----
    const entry=(name)=>`document.querySelector('#entry [name=${name}]')`,status=()=>js("document.querySelector('#status').textContent"),ready=()=>until(()=>js("!document.querySelector('#save').disabled&&document.querySelectorAll('#history li').length>0"),"Ledger not ready");
    const type=async(expression,value)=>js(`(()=>{const e=${expression};e.focus();e.value=${JSON.stringify(value)};e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));})()`);
    await go(origin+"/transactions.html#entry");await ready();await js("window.askManually=true");
    assert.equal(await js("document.activeElement.name"),"amount","The add button must land in the amount");
    const balance=()=>js("Number(document.querySelector('#balance').textContent.replace(/[^\\d-]/g,''))"),before=await balance(),count=()=>js("Number(/\\d+/.exec(document.querySelector('#history-filter-status').textContent)[0])"),records=await count(),settles=(read,expected,message)=>until(async()=>(await read())===expected,message);
    await cdp("Input.insertText",{text:"1234567"});assert.equal(await js(entry("amount")+".value"),"1.234.567","Digits are grouped while typing");
    await type(entry("amount"),"45");assert.deepEqual(await js("[...document.querySelectorAll('#entry .money-offers button')].map(b=>b.textContent.replace(/\\D/g,''))"),["45000","450000","4500000"]);
    await mouse("document.querySelector('#entry .money-offers button')");assert.equal(await js(entry("amount")+".value"),"45.000");
    await type(entry("note"),"tien nha");await js(entry("note")+".dispatchEvent(new Event('change'))");assert.equal(await js("document.querySelector('#entry-category').value"),"housing","A known note brings its category");
    await js("document.querySelector('#entry-often button').click()");assert.notEqual(await js("document.querySelector('#entry-category').value"),"");
    await js("document.querySelector('#date-shortcuts button:last-child').click();document.querySelector('#save').click()");await until(async()=>(await status()).includes("45.000"),"Record not saved");
    await settles(balance,before-45000,"Balance did not follow the record");assert.equal(await js("document.querySelector('#date-shortcuts button:last-child').getAttribute('aria-pressed')"),"true","The chosen day stays for the next record");
    await js("document.querySelector('#undo').click()");await until(async()=>(await status()).includes("Đã bỏ"),"Undo failed");await settles(balance,before,"Undo left the balance changed");await settles(count,records,"Undo left the record");
    // No note is needed; the category names the record.
    await type(entry("amount"),"1tr567");await js("(()=>{const c=document.querySelector('#entry-category');c.value='transport';c.dispatchEvent(new Event('change'));document.querySelector('#save').click();})()");await until(async()=>(await status()).includes("1.567.000"),"Shorthand not saved");
    await js("document.querySelector('#history-search').value='1.567.000';document.querySelector('#history-search').dispatchEvent(new Event('input'))");await settles(count,1,"Saved record not found by amount");
    // Fix it in one dialog: other wallet, other amount; then delete and take that back.
    await js("document.querySelector('#history .ledger-open').click()");await js("(()=>{const f=document.querySelector('#edit-form');f.elements.amount.value='1.678.000';f.elements.accountId.value='cash';document.querySelector('#edit-save').click();})()");await until(async()=>(await status()).includes("Đã cập nhật"),"Edit failed");
    await settles(balance,before,"The money must move to the other wallet");
    await js("document.querySelector('#history-clear').click();document.querySelector('#history-search').value='1.678.000';document.querySelector('#history-search').dispatchEvent(new Event('input'))");await until(async()=>/Tiền mặt/.test(await text("#history li")),"Wallet not changed");
    await js("document.querySelector('#history .ledger-open').click();document.querySelector('#edit-delete').click()");await until(()=>js("!!document.querySelector('.ask-yes')"),"No question");await js("document.querySelector('.ask-yes').click()");await until(async()=>(await status()).includes("Đã xóa"),"Delete failed");await settles(count,0,"Deleted record still listed");
    await viewport(390,844,true);await js("scrollTo(0,document.body.scrollHeight)");await js("document.querySelector('#undo').click()");await until(async()=>(await status()).includes("khôi phục"),"Restore failed");await until(()=>js("document.querySelector('#toast')?.textContent.includes('khôi phục')"),"Result off screen must float");await settles(count,1,"Record not restored");
    await shot("ledger-mobile");await viewport(1440,1000);
    // Long ledgers arrive in pages and a filter covers a whole main category.
    await js("document.querySelector('#history-clear').click()");await until(()=>js("document.querySelector('#history-clear').hidden"),"Filters stayed");assert.ok(await js("document.querySelectorAll('#history li').length<=60"));
    await js("(()=>{const c=document.querySelector('#history-category');c.value='food';c.dispatchEvent(new Event('change'));})()");assert.match(await text("#history-totals"),/Chi/);await shot("ledger-desktop");
    // The ledger can be brought to the money that is really there.
    await go(origin+"/account-demo.html");await js("window.askManually=true");await until(()=>js("document.querySelectorAll('.wallet-manage').length>0"),"No wallets");const cash="[...document.querySelectorAll('.wallet-card')].find(c=>c.textContent.includes('Tiền mặt'))";
    await js(cash+".querySelector('.wallet-manage').click()");await js("document.querySelector('#wallet-reconcile').click()");await until(()=>js("!!document.querySelector('.ask-field input')"),"No amount asked");
    await js("document.querySelector('.ask-field input').value='3.210.000';document.querySelector('.ask-yes').click()");await until(()=>js("!!document.querySelector('#ask-dialog')&&!document.querySelector('.ask-field')"),"The record must be confirmed");await delay(300);await shot("wallet-reconcile");
    await js("document.querySelector('.ask-yes').click()");await until(()=>js(cash+".querySelector('.wallet-value').textContent.includes('3.210.000')"),"Balance not matched");
    assert.equal(await js("['protect-panel','import-excel-panel','import-csv-panel','restore-panel'].some(id=>document.getElementById(id).open)"),false,"Rare tools stay folded");
    await js("location.hash='backup-file'");await until(()=>js("document.querySelector('#restore-panel').open"),"The restore link must open its tool");
    // A missing category is created without leaving the form.
    await go(origin+"/transactions.html");await ready();await type(entry("amount"),"99k");const picker="document.querySelector('#entry-category').parentElement.querySelector('.category-open')";
    await mouse(picker);await until(()=>js("document.querySelector('#category-dialog')?.open"),"No tree");await js("(()=>{const s=document.querySelector('.category-search');s.value='ăn uống';s.dispatchEvent(new Event('input'));})()");assert.equal(await js("document.querySelector('.category-add').hidden"),true,"An existing name must not be offered again");
    await js("(()=>{const s=document.querySelector('.category-search');s.value='Quà cưới';s.dispatchEvent(new Event('input'));})()");await shot("category-new");await js("document.querySelector('.category-add').click()");
    await until(()=>js("!document.querySelector('#category-dialog')&&document.querySelector('#entry-category').selectedOptions[0].text==='Quà cưới'"),"New category not chosen");assert.equal(await js(entry("amount")+".value"),"99.000","The rest of the form stays");
    // Left open overnight, the form moves on to the new day.
    await go(origin+"/transactions.html");await ready();const oldDay=await js("document.querySelector('#date').value");
    await js("(()=>{const Real=Date,shift=86400000;window.Date=class extends Real{constructor(...a){if(a.length)super(...a);else super(Real.now()+shift);}static now(){return Real.now()+shift;}};window.dispatchEvent(new Event('focus'));})()");
    await until(()=>js("document.querySelector('#date').value>"+JSON.stringify(oldDay)+"&&document.querySelector('#date').max===document.querySelector('#date').value"),"The entry date stayed on yesterday");assert.match(await text("#history h3"),/^Hôm qua|^Thứ|^Chủ/);
    // Any table becomes records: pasted cells, a bank file, and one step back.
    await go(origin+"/account-demo.html#import-table-panel");await js("window.askManually=true");await until(()=>js("!!document.querySelector('#table-paste')&&document.querySelector('#import-table-panel').open"),"The import link must open its tool");
    const says=async words=>until(async()=>(await text("#table-status")).includes(words),"Import did not say: "+words),picks="document.querySelectorAll('.import-rows>li:not([data-state]) input:checked').length";
    const give=async(name,parts)=>js("(()=>{const f=new DataTransfer();f.items.add(new File(["+parts+"],"+JSON.stringify(name)+"));const i=document.querySelector('#table-file');i.files=f.files;i.dispatchEvent(new Event('change'));})()");
    const [y,m,d]=(await js("(()=>{const t=new Date();return [t.getFullYear(),t.getMonth()+1,t.getDate()].map(n=>String(n).padStart(2,'0')).join('-');})()")).split("-"),day=d+"/"+m+"/"+y;
    await give("sao-ke.csv",JSON.stringify("Ngân hàng thử;;;;\nNgày giao dịch;Ghi nợ;Ghi có;Số dư;Nội dung\n"+day+";41.001;;1;QR nhap thu\n"+day+";41.002;;1;QR nhap thu\n"+day+";;7.000.003;1;Luong nhap thu\n31/02/"+y+";5.000;;1;Ngay sai\nTổng cộng;82.003;7.000.003;;"));
    await until(()=>js(picks+"===3"),"Statement rows not ready");assert.match(await text(".import-rows [data-state=problem]"),/Không đọc được ngày “31\/02/);assert.match(await text(".import-notes"),/Bỏ qua 1 dòng/);
    await js("(()=>{const s=[...document.querySelectorAll('.import-rows>li')].find(li=>li.textContent.includes('QR nhap thu')).querySelector('select');s.value='food';s.dispatchEvent(new Event('change',{bubbles:true}));})()");assert.equal(await js("[...document.querySelectorAll('.import-rows>li')].filter(li=>li.textContent.includes('QR nhap thu')).every(li=>li.querySelector('select').value==='food')"),true,"The same words take the same category");
    await js("document.querySelector('#import-table-panel').scrollIntoView()");await delay(200);await shot("import-review");await js("document.querySelector('#table-save').click()");await until(()=>js("!!document.querySelector('.ask-yes')"),"Import not confirmed");await js("document.querySelector('.ask-yes').click()");await says("Đã ghi 3 giao dịch");
    await give("sao-ke.csv",JSON.stringify("Ngày giao dịch;Ghi nợ;Ghi có;Nội dung\n"+day+";41.001;;QR nhap thu\n"+day+";41.009;;QR nhap thu"));await until(()=>js(picks+"===1"),"A second import must leave out what is already there");assert.match(await text(".import-rows [data-state=duplicate]"),/Có thể đã ghi rồi/);
    await js("document.querySelector('#table-save').click()");await until(()=>js("!!document.querySelector('.ask-yes')"),"Import not confirmed");await js("document.querySelector('.ask-yes').click()");await says("Đã ghi 1 giao dịch");await js("document.querySelector('#table-undo').click()");await says("Đã bỏ 1 giao dịch");
    await js("document.querySelector('#table-paste').value="+JSON.stringify(day+"\tTrà đá\t5k\n\tGửi xe\t10k")+";document.querySelector('#table-use-paste').click()");await until(()=>js(picks+"===2"),"Pasted rows not read");assert.match(await text(".import-rows"),/Ngày lấy theo dòng trên/);
    await give("cu.xls","new Uint8Array([0xd0,0xcf,0x11,0xe0,0])");await says("lưu lại thành .xlsx");await give("in.pdf","'%PDF-1.7'");await says("Chưa đọc được PDF");
    // Budgets: sub-categories on request, last month's limits in one step.
    await go(origin+"/budgets.html");await until(()=>js("document.querySelectorAll('#budget-list .record-card').length>0"),"No budgets");const shown=await js("document.querySelectorAll('#budget-list .record-card').length");
    await js("(()=>{const m=document.querySelector('#budget-month'),d=new Date(m.value+'-15T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);m.value=d.toISOString().slice(0,7);m.dispatchEvent(new Event('change'));})()");await until(()=>js("!document.querySelector('#budget-copy').hidden"),"Copy not offered");await js("document.querySelector('#budget-copy').click()");
    await until(()=>js("document.querySelectorAll('#budget-list .record-card').length==="+shown),"Budgets not copied");assert.equal(await js("document.querySelector('#budget-copy').hidden"),true);
    // A bill that costs something else this time.
    await go(origin+"/recurring.html");await js("window.askManually=true");await until(()=>js("!!document.querySelector('#due .card-primary')"),"Nothing due");await js("document.querySelector('#due .card-primary').click()");await until(()=>js("!!document.querySelector('.ask-field input')"),"No amount asked");
    await js("document.querySelector('.ask-field input').value='x';document.querySelector('.ask-yes').click()");assert.ok((await text(".ask-wrong")).length>0,"A wrong amount must be explained");await js("document.querySelector('.ask-field input').value='301k';document.querySelector('.ask-yes').click()");await until(async()=>(await status()).includes("301.000"),"Occurrence not posted");
    await go(origin+"/goals.html");await js("window.askManually=true");await until(()=>js("!!document.querySelector('#goals .card-primary')"),"No goal to add to");await js("document.querySelector('#goals .card-primary').click()");await until(()=>js("!!document.querySelector('.ask-field input')"),"No amount asked");await js("document.querySelector('.ask-field input').value='250k';document.querySelector('.ask-yes').click()");await until(async()=>(await status()).includes("250.000"),"Goal not updated");
    // The change log reads like sentences, never like raw data.
    await go(origin+"/history.html");await until(()=>js("document.querySelectorAll('#history-audit .history-list>li').length>0"),"No history");const log=await js("document.querySelector('#history-audit').innerText");assert.match(log,/Tài khoản lương → Tiền mặt|Tài khoản lương\s*→\s*Tiền mặt/);assert.ok(!/undefined|NaN|categoryId|amountMinor/.test(log));await shot("history-readable");
    console.log("Everyday PASS: short amounts, suggestions, undo, wallet change, filters, table import with undo, budget copy, varying bill, goal top-up, readable history.");

    // ---- One lost module request recovers by itself; a persistent one is reported ----
    await cdp("Network.setCacheDisabled",{cacheDisabled:true});await cdp("Network.setBypassServiceWorker",{bypass:true});
    await cdp("Network.setBlockedURLs",{urls:["*dist-web/presentation/shared/app-shell.js*"]});await cdp("Page.navigate",{url:origin+"/transactions.html"});
    await until(()=>browser.retries.length===1,"No automatic retry");await cdp("Network.setBlockedURLs",{urls:[]});
    const outcome=await until(()=>js("document.body?.dataset.boot"),"Startup never settled");
    if(outcome==="ready")assert.equal(await js("sessionStorage.getItem('mafiko.boot.retry')"),null);
    await cdp("Network.setBlockedURLs",{urls:["*dist-web/presentation/shared/app-shell.js*"]});await js("sessionStorage.removeItem('mafiko.boot.retry')");await cdp("Page.navigate",{url:origin+"/loans.html"});
    await until(()=>js("document.body?.dataset.boot==='failed'&&!document.querySelector('#boot-status').hidden"),"Persistent failure not reported");assert.equal(browser.retries.length,2,"Reload loop");
    await cdp("Network.setBlockedURLs",{urls:[]});await cdp("Network.setCacheDisabled",{cacheDisabled:false});await cdp("Network.setBypassServiceWorker",{bypass:false});
    await go(origin+"/loans.html");assert.equal(await js("sessionStorage.getItem('mafiko.boot.retry')"),null);
    console.log("Startup recovery PASS: single retry, no reload loop, persistent failure still reported.");
    const provoked=browser.retries.length;

    // ---- Layout stability from navigation to settled page ----
    const {identifier}=await cdp("Page.addScriptToEvaluateOnNewDocument",{source:"window.__shift=0;new PerformanceObserver(list=>{for(const entry of list.getEntries())if(!entry.hadRecentInput)window.__shift+=entry.value;}).observe({type:'layout-shift',buffered:true});"});
    for(const [width,height,mobile] of [[1440,900,false],[390,844,true]]){
        await viewport(width,height,mobile);
        for(const page of ["index.html","mind.html","transactions.html"]){await go(origin+"/"+page);await delay(1200);const shift=await js("window.__shift");assert.ok(shift<=.1,width+" "+page+" layout shift "+shift);}
    }
    await cdp("Page.removeScriptToEvaluateOnNewDocument",{identifier});await viewport(1440,900);
    console.log("Layout stability PASS: cumulative shift at most 0.1 on desktop and phone.");

    // ---- Offline ----
    await until(()=>js("(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.active)()"),"Service worker missing",30000);await mind("today");
    await until(()=>js("!!navigator.serviceWorker.controller"),"Page not controlled",30000);
    await cdp("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await mind("reflection");await fill("#reflection-form textarea","Viết khi không có mạng");await click("#reflection-form button[type=submit]");await said("Đã cất vào nhật ký");await dashboard();
    assert.equal(await js("document.fonts.check('16px \"Be Vietnam Pro\"')&&document.querySelector('.hero .scene svg')!==null"),true);
    await cdp("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    console.log("Offline PASS: Mind writes, dashboard, fonts and artwork without a network.");

    // ---- Responsive: long names and 15-digit amounts, 320px to 4K, all pages ----
    await js(`(async()=>{const {openDatabase}=await import('/dist-web/storage/database.js');const db=await openDatabase();await new Promise((ok,fail)=>{const tx=db.transaction(['accounts','goals'],'readwrite');
        tx.objectStore('accounts').put({id:'long',name:'Tài khoản tiết kiệm chung của cả gia đình dành cho việc học của các con '+'x'.repeat(24),kind:'bank',currency:'VND',openingBalanceMinor:987654321098765,openingBalanceDate:'2026-01-01'});
        tx.objectStore('goals').put({id:'long',name:'Mua'+'NgôiNhàĐầuTiên'.repeat(6),currency:'VND',targetMinor:987654321098765,sourceKind:'manual',manualMinor:123456789012345,note:''});tx.oncomplete=ok;tx.onabort=()=>fail(tx.error);});db.close();})()`);
    const pages=["index.html","mind.html","account-demo.html","transactions.html","budgets.html","loans.html","savings.html","goals.html","recurring.html","adjustments.html","categories.html","integrity.html","history.html"];
    const sizes=[[320,640,true],[360,780,true],[390,844,true],[430,932,true],[600,960,true],[768,1024,true],[901,700,false],[1024,768,false],[1280,800,false],[1440,900,false],[1920,1080,false],[2560,1440,false],[3840,2160,false],[844,390,true]];
    const problems=[];
    for(const [width,height,mobile] of sizes){
        await viewport(width,height,mobile);
        for(const page of pages){
            await go(origin+"/"+page);
            if(page==="index.html"){await until(()=>js("!document.querySelector('#result').hidden"),"Dashboard "+width);await delay(100);}
            for(const layer of page==="index.html"?["overview","intelligence","awareness"]:[""]){
                if(layer){await click("#tab-"+layer);await until(()=>js("!document.querySelector('#layer-"+layer+"').hidden"),"Layer "+layer);await until(()=>js("document.getAnimations().every(a=>!(a.effect?.pseudoElement??'').startsWith('::view-transition'))"),"Layer change did not finish");}
                const measure="(()=>{const doc=document.documentElement,limit=doc.clientWidth+1,bad=[];if(doc.scrollWidth>limit+1)bad.push('page '+doc.scrollWidth+'>'+doc.clientWidth);const scrolls=e=>{for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement){const o=getComputedStyle(p).overflowX;if(o!=='visible')return true;}return false;};for(const e of document.querySelectorAll('main *')){const r=e.getBoundingClientRect();if(r.width&&r.right>limit&&!scrolls(e)&&!e.closest('svg,[hidden]'))bad.push((e.id||e.className||e.tagName)+' right '+Math.round(r.right));}return bad.slice(0,4);})()";
                // A view transition briefly paints a snapshot as wide as the window. Judge the settled page.
                let found=await js(measure);for(let retry=0;found.length&&retry<8;retry++){await delay(200);found=await js(measure);}
                if(found.length)problems.push(width+" "+page+" "+layer+": "+found.join("; "));
            }
            if(mobile&&width<=430){
                const small=await js("[...document.querySelectorAll('.app-header button,.app-header a,.mobile-tab,main button,main select,main summary')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.height<27.5||e.matches('.app-header *,.mobile-tab,main button')&&r.height<43.5);}).map(e=>(e.id||e.textContent.trim().slice(0,30))+' '+Math.round(e.getBoundingClientRect().height)).slice(0,4)");
                if(small.length)problems.push(width+" "+page+" small targets: "+small.join("; "));
            }
        }
    }
    assert.deepEqual(problems,[],"Responsive problems");
    for(const [width,height,mobile] of [[320,640,true],[390,844,true],[768,1024,true],[844,390,true],[3840,2160,false]]){
        await viewport(width,height,mobile);await dashboard();await delay(700);await shot("responsive-dashboard-"+width,width<800);
        await mind("today");await shot("responsive-mind-"+width,width<800);
    }
    console.log("Responsive PASS: "+pages.length+" pages × "+sizes.length+" viewports, 320px to 3840px, long names and 15-digit amounts.");
    const foreign=browser.requests.filter(url=>!url.startsWith(origin+"/")&&!/^(?:blob:|data:|about:)/.test(url));
    assert.ok(browser.requests.length>500);assert.deepEqual(foreign,[],"A request left this origin");
    assert.deepEqual(browser.exceptions,[],"Uncaught browser exceptions");
    const natural=browser.retries.slice(provoked);
    if(natural.length)console.warn("Startup retries observed outside the recovery test: "+natural.length+"\n"+natural.join("\n"));
    console.log("Experience smoke PASS.");
}finally{await browser?.close();server.closeAllConnections();server.close();await rm(downloads,{recursive:true,force:true});}
