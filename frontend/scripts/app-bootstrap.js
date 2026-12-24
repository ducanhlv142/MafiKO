// This file is intentionally outside dist-web: diagnose missing/stale builds.
const notice=document.getElementById("boot-status");
const script=document.querySelector('script[data-controller]');
const controller=script?.dataset.controller;
// A browser can drop a single module request (seen rarely around the first service
// worker activation). Module maps remember that failure, so only a reload can recover.
// Reload once, before anything can have been typed; a second failure is shown.
const RETRY_KEY="mafiko.boot.retry";
function retryOnce(error){
    if(!(error instanceof TypeError))return false;
    try{if(sessionStorage.getItem(RETRY_KEY))return false;sessionStorage.setItem(RETRY_KEY,"1");}catch{return false;}
    console.warn("MafiKO startup retry:",error.message);
    location.reload();return true;
}
// Independent of dist-web, so language preference still works on failed builds.
function bootLanguage(){
    let preference;
    try{preference=localStorage.getItem("mafiko.preferences.language");}catch{}
    if(preference==="en"||preference==="vi")return preference;
    for(const tag of navigator.languages??[]){
        const primary=tag.toLowerCase().split(/[-_]/)[0];
        if(primary==="en"||primary==="vi")return primary;
    }
    return "vi";
}
const bootLang=bootLanguage(),english=bootLang==="en";
if(english&&notice){
    const heading=notice.querySelector("strong"),copy=notice.querySelector("p");
    if(heading)heading.textContent="Starting MafiKO…";
    if(copy)copy.textContent="If this message remains, run npm run build or npm start in the project folder, then reload. Do not clear browser data.";
}
try {
    // A Google OAuth round-trip returns to index.html. Preserve the explicit
    // workspace selection in this tab without retaining any identity or token.
    const callback=new URL(location.href);
    if(callback.searchParams.has("account")){
        try{if(sessionStorage.getItem("mafiko.oauth.workspace")==="shared"){callback.searchParams.set("workspace","shared");history.replaceState(history.state,"",callback);}sessionStorage.removeItem("mafiko.oauth.workspace");}catch{}
    }
    // With Google sign-in configured, the first visit chooses an account or guest use.
    // Without it, and in the phone app, everything starts as before.
    if(!callback.searchParams.has("account")&&callback.searchParams.get("workspace")!=="shared"&&!document.documentElement.dataset.native){
        let chosen="guest";try{chosen=localStorage.getItem("mafiko.account.active");}catch{}
        if(!chosen){
            const config=await fetch("/mobile-cloud-config.html").then(response=>response.ok?response.text():"").catch(()=>"");
            if(/name="mafiko-supabase-url" content="https:/.test(config)){location.replace("/welcome.html");await new Promise(()=>{});}
        }
    }
    if(!controller || !/^\.\/dist-web\/storage\/[a-z-]+-browser\.js$/.test(controller)) throw new Error("Missing page controller");
    await import("./dist-web/presentation/shared/app-shell.js");
    const mode=await import("./dist-web/presentation/shared/workspace-mode.js");
    const shared=mode.isSharedWorkspace(location.search);
    // MafiKO Mind belongs to this browser profile, not to a ledger. In account mode
    // it still opens, and its controller never reads the browser ledger there.
    const mind=document.body.dataset.page==="mind";
    if(shared&&!mind){
        // Do not initialize any legacy finance controller in account mode, including offline.
        document.querySelector("main")?.replaceChildren(...(notice?[notice]:[]));
        document.body.dataset.workspace="shared";
        const account=await import("./dist-web/presentation/shared/account-panel.js");
        account.initAccountPanel(bootLang,{sharedWorkspace:true});
        mode.mountWorkspaceMode(bootLang,true);
        if(location.pathname==="/"||location.pathname==="/index.html")void import("./runtime-client.js").then(m=>m.initRuntimePanel(bootLang)).catch(error=>console.warn("MafiKO runtime panel:",error));
    }else{
        await import(controller);
        document.body.dataset.workspace=shared?"shared":"browser";
        if(!mind)mode.mountWorkspaceMode(bootLang,false);
    }
    document.body.dataset.boot="ready";
    try{sessionStorage.removeItem(RETRY_KEY);}catch{}
    window.dispatchEvent(new Event("mafiko:ready"));
    if(notice)notice.hidden=true;
    // Optional app shell support must never prevent finance controllers from starting.
    void import("./pwa-client.js").then(m=>m.initPwa(bootLang)).catch(error=>console.warn("MafiKO offline setup:",error));
    if(!shared&&(location.pathname==="/"||location.pathname==="/index.html")){
        void import("./dist-web/presentation/shared/account-panel.js").then(m=>m.initAccountPanel(bootLang)).catch(error=>console.warn("MafiKO account panel:",error));
        void import("./runtime-client.js").then(m=>m.initRuntimePanel(bootLang)).catch(error=>console.warn("MafiKO runtime panel:",error));
        void import("./dist-web/presentation/shared/automation-panel.js").then(m=>m.mountAutomation(bootLang)).catch(error=>console.warn("MafiKO reminders:",error));
        void import("./dist-web/presentation/shared/ai-panel.js").then(m=>m.initAiPanel(bootLang)).catch(error=>console.warn("MafiKO AI panel:",error));
    }
} catch(error) {
    if(!retryOnce(error)){
    document.body.dataset.boot="failed";
    document.documentElement.lang=bootLang;
    const fallbackEnglish={"index.html":"Overview","mind.html":"MafiKO Mind","account-demo.html":"Accounts","transactions.html":"Transactions","budgets.html":"Budgets","loans.html":"Loans","categories.html":"Categories","savings.html":"Savings","goals.html":"Goals","recurring.html":"Recurring","adjustments.html":"Adjustments","history.html":"History / Trash","integrity.html":"Data integrity"};
    if(english)for(const link of document.querySelectorAll("#app-nav.fallback-nav a")){
        const key=new URL(link.href).pathname.split("/").pop();
        if(Object.hasOwn(fallbackEnglish,key))link.textContent=fallbackEnglish[key];
    }
    if(notice) {
        notice.hidden=false;notice.setAttribute("role","alert");notice.replaceChildren();
        const title=document.createElement("strong");title.textContent=english?"MafiKO could not start":"Không khởi động được MafiKO";
        const message=document.createElement("p");message.textContent=english?"JavaScript is missing or could not load. Stop the server, run npm run build (or npm start), then reload. Do not clear browser data.":"File JavaScript chưa được build hoặc không tải được. Dừng server, chạy npm run build (hoặc npm start), rồi tải lại. Không xóa dữ liệu trình duyệt.";
        if(!["127.0.0.1","localhost","[::1]"].includes(location.hostname))message.textContent=english?"Reconnect to the installation website and repair the offline app shell. Do not clear browser data.":"Kết nối lại website cài đặt và sửa bộ ứng dụng ngoại tuyến. Không xóa dữ liệu trình duyệt.";
        const detail=document.createElement("code");detail.textContent=String(error instanceof Error?error.message:error);
        const repair=document.createElement("a");repair.href="/offline-repair.html";repair.textContent=english?"Repair offline app shell (connection required)":"Sửa bộ ứng dụng ngoại tuyến (cần kết nối)";
        notice.append(title,message,detail,repair);
    }
    console.error("MafiKO startup:",error);
    }
}
