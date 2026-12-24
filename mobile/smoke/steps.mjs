// Synthetic steps run inside the real Android and iOS web views. Phase 2 runs after the app was closed.
const helpers=`
const until=async(test,label)=>{for(let i=0;i<150;i++){const value=test();if(value)return value;await new Promise(done=>setTimeout(done,100));}throw Error((typeof label==="function"?label():label)+" | boot="+document.body?.dataset.boot+" | "+(document.querySelector("#boot-status code")?.textContent??""));};
const $=selector=>document.querySelector(selector);
const ready=()=>until(()=>document.body?.dataset.boot==="ready"&&$("#boot-status")?.hidden!==false,"Not ready");
const fill=(selector,value)=>{const field=$(selector);if(!field)throw Error("Missing "+selector);field.value=value;for(const type of ["input","change"])field.dispatchEvent(new Event(type,{bubbles:true}));};
`;
const pages=["index","mind","transactions","budgets","loans","categories","savings","goals","recurring","adjustments","history","integrity","account-demo"];
const vault=`const {AccountVault}=await import("/dist-web/infrastructure/indexeddb/account-vault.js"),store=new AccountVault("0".repeat(32));
        await store.writeSecrets({passphrase:"synthetic"});const back=(await store.readSecrets()).passphrase;await store.forgetSecrets();if(back!=="synthetic")throw Error("Sealed secret was not readable");`;
export const steps=[
    {phase:"1",name:"platform",page:"index.html",script:`await ready();
        const facts={native:document.documentElement.dataset.native,secure:isSecureContext,subtle:Boolean(crypto.subtle),uuid:typeof crypto.randomUUID,csp:false};
        try{(0,eval)("1");}catch{facts.csp=true;}
        if(!facts.native||!facts.secure||!facts.subtle||facts.uuid!=="function"||!facts.csp)throw Error(JSON.stringify(facts));
        let foreign="blocked";try{await fetch("https://example.com/");foreign="open";}catch{}
        if(foreign!=="blocked")throw Error("Network reachable");
        return JSON.stringify(facts);`},
    {phase:"1",name:"create account",page:"account-demo.html",script:`await ready();await until(()=>!$("#save").disabled,"Form disabled");
        fill("#account-form [name=name]","Smoke Wallet");fill("#account-form [name=currency]","VND");fill("#account-form [name=balance]","1000000");$("#save").click();
        await until(()=>$("#accounts").textContent.includes("Smoke Wallet"),"Account not saved");return "saved";`},
    {phase:"1",name:"create expense",page:"transactions.html",script:`await ready();await until(()=>!$("#save").disabled,"Form disabled");
        fill("#entry-category","food");fill("#entry [name=amount]","100000");fill("#entry [name=note]","Smoke lunch");$("#save").click();
        await until(()=>$("#history").textContent.includes("Smoke lunch"),"Expense not saved");return "saved";`},
    {phase:"1",name:"mind check-in",page:"mind.html#today",script:`await ready();await until(()=>$("#checkin-form input[value=calm]"),"No check-in");
        $("#checkin-form input[value=calm]").click();$("#checkin-form button[type=submit]").click();
        await until(()=>document.querySelectorAll(".entry-list li").length===1,"Check-in not saved");return "saved";`},
    ...pages.map(page=>({phase:"1",name:"page "+page,page:page+".html",script:`await ready();await new Promise(done=>setTimeout(done,500));
        const wide=document.documentElement.scrollWidth-document.documentElement.clientWidth;if(wide>0)throw Error("Horizontal overflow "+wide+": "+[...document.querySelectorAll("body *")].filter(e=>e.getBoundingClientRect().right>innerWidth+.5&&!e.closest(".table-frame")).slice(0,8).map(e=>e.tagName+"#"+e.id+"."+e.className+"["+(e.type??"")+"] "+Math.round(e.getBoundingClientRect().left)+"-"+Math.round(e.getBoundingClientRect().right)).join(" | "));
        await document.fonts.ready;if(![...document.fonts].some(font=>font.status==="loaded"))throw Error("Fonts missing");
        return innerWidth+"x"+innerHeight;`})),
    {phase:"2",name:"ledger kept after restart",page:"index.html",script:`await ready();await until(()=>/900[.,\\s]000/.test($("#worth")?.textContent??""),"Balance lost: "+$("#worth")?.textContent);return $("#worth").textContent;`},
    {phase:"2",name:"journal kept after restart",page:"mind.html#today",script:`await ready();await until(()=>document.querySelectorAll(".entry-list li").length===1,"Journal lost");return "kept";`},
    // Informative: on iOS this needs the keychain entitlement that every properly signed app has.
    {phase:"2",ios:true,name:"sealed storage without entitlements",page:"index.html",script:`await ready();try{${vault}return "works";}catch(error){return "refused: "+error.name+" "+error.message;}`},
    {phase:"2",name:"offline panel text",page:"account-demo.html",script:`await ready();const status=await until(()=>$("#pwa-status")?.dataset.state,"No panel");if(status!=="native")throw Error(status);return $("#pwa-status").textContent;`},
    {phase:"2",ios:true,name:"export backup",page:"account-demo.html",script:`await ready();await until(()=>!$("#export-backup").disabled,"Export disabled");$("#export-backup").click();
        await until(()=>$("#ask-dialog")?.open,"No question");$("#ask-dialog .ask-yes").click();
        await until(()=>$("#backup-status").textContent.includes("1"),"No backup");await new Promise(done=>setTimeout(done,2000));return $("#backup-status").textContent;`},
    // Phases 3 and 4 use a build with a synthetic sign-in project.
    {phase:"3",name:"first visit asks",page:"index.html",script:`await until(()=>location.pathname.endsWith("/welcome.html")&&$("#welcome-google")&&!$("#welcome-google").disabled,"No sign-in page");return "asked";`},
    {phase:"3",name:"sealed session storage",page:"welcome.html",script:vault+`return "works";`},
    {phase:"3",name:"google sign-in",page:"welcome.html",settle:"12",script:`await until(()=>$("#welcome-google"),"No Google button");$("#welcome-google").click();
        await until(()=>$("#welcome-ack"),()=>"Did not return: "+$("#welcome-status")?.textContent+" / "+$("#welcome-stage h1")?.textContent);
        fill("#welcome-passphrase","synthetic ledger passphrase");fill("#welcome-repeat","synthetic ledger passphrase");$("#welcome-ack").checked=true;
        setTimeout(()=>$("#welcome-stage button[type=submit]").click(),100);return "returned to the app";`},
    {phase:"3",name:"account synced",page:"account-demo.html",script:`await ready();await until(()=>$("#app-account")?.dataset.state==="synced",()=>"Not synced: "+$("#app-account")?.dataset.state);
        await until(()=>!$("#save").disabled,"Form disabled");fill("#account-form [name=name]","Account Wallet");fill("#account-form [name=currency]","VND");fill("#account-form [name=balance]","2500000");$("#save").click();
        await until(()=>$("#accounts").textContent.includes("Account Wallet"),"Account not saved");const before=JSON.parse(localStorage.getItem("smoke.row")).revision;
        $("#app-account").click();(await until(()=>$("#account-sync"),"No sync button")).click();await until(()=>JSON.parse(localStorage.getItem("smoke.row")).revision>before,"Change not uploaded");
        return "revision "+(before+1);`},
    {phase:"4",name:"signed in after restart",page:"index.html",script:`await ready();await until(()=>$("#app-account")?.dataset.state==="synced",()=>"Not signed in: "+$("#app-account")?.dataset.state);
        await until(()=>/2[.,\\s]500[.,\\s]000/.test($("#worth")?.textContent??""),"Balance lost: "+$("#worth")?.textContent);return $("#workspace-mode").textContent.slice(0,60);`}
].map(step=>({...step,ios:step.ios?"yes":"",script:helpers+step.script}));
if(process.argv[1]&&import.meta.url.endsWith("/"+process.argv[1].replaceAll("\\","/").split("/").at(-1)))console.log(JSON.stringify(steps));
