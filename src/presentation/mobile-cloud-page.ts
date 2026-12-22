import { MobileVaultSession } from "../infrastructure/indexeddb/mobile-vault.js";
import { MobileWorkspaceGate } from "./mobile-workspace-gate.js";
import { mountMobileSync } from "./mobile-sync-panel.js";
import { mountMobileLedgerPanel } from "./mobile-ledger-panel.js";
import { MobileAuthController } from "../application/mobile-auth-controller.js";
import { MobileOAuthFlow } from "../application/mobile-oauth-flow.js";
import { MobileSupabaseAuth } from "../infrastructure/cloud/mobile-supabase-auth.js";
const status=document.querySelector<HTMLElement>("#cloud-status")!;
const login=document.querySelector<HTMLButtonElement>("#google-login")!;
const logout=document.querySelector<HTMLButtonElement>("#cloud-logout")!;
const verified=document.querySelector<HTMLElement>("#cloud-verified")!;
const redirect=location.origin+"/mobile-cloud.html";
const callback=location.href;
const incoming=new URL(callback);
const hasCallback=Boolean(incoming.search||incoming.hash);
// Strip callback before loading configuration or making provider requests.
if(hasCallback) history.replaceState(null,"",redirect);
let controller: MobileAuthController | undefined;
let ledgerPanel: ReturnType<typeof mountMobileLedgerPanel> | undefined;
let syncPanel:ReturnType<typeof mountMobileSync>|undefined;
let busy=false;
let leavingForProvider=false;
let pageGeneration=0;
function render(message?:string):void {
    const state=controller?.state.status;
    const signedIn=state==="verified";
    login.disabled=!controller||busy||signedIn;
    logout.hidden=!signedIn&&!busy;
    verified.hidden=!signedIn;
    ledgerPanel?.update();syncPanel?.update();
    status.textContent=message??(signedIn?"Đã đăng nhập / Signed in":state==="expired"?"Phiên hết hạn / Session expired":"Chưa đăng nhập / Signed out");
}
async function boot():Promise<void>{
    if(location.protocol!=="https:"){render("Cần HTTPS / HTTPS required");return;}
    const generation=pageGeneration;
    try{
        const response=await fetch("/mobile-cloud-config.html",{cache:"no-store",redirect:"error",credentials:"same-origin"});
        if(!response.ok)throw Error("Missing configuration");
        const config=new DOMParser().parseFromString(await response.text(),"text/html");
        const url=config.querySelector<HTMLMetaElement>('meta[name="mafiko-supabase-url"]')?.content??"";
        const key=config.querySelector<HTMLMetaElement>('meta[name="mafiko-supabase-key"]')?.content??"";
        if(generation!==pageGeneration)return;
        if(!url||!key)throw Error("Cloud not configured");
        controller=new MobileAuthController(new MobileOAuthFlow(sessionStorage,redirect),new MobileSupabaseAuth({url,key}));
        const gate=new MobileWorkspaceGate();
        const vault=new MobileVaultSession();
        ledgerPanel=mountMobileLedgerPanel(controller,gate,vault,()=>syncPanel?.clear());
        syncPanel=mountMobileSync(controller,{url,key},gate,()=>ledgerPanel?.invalidate(),undefined,vault);
        if(hasCallback){
            busy=true;render("Đang xác minh / Verifying…");
            const ok=await controller.finishGoogle(callback,()=>{});
            if(generation!==pageGeneration)return;
            busy=false;render(ok?undefined:"Xác thực thất bại / Sign-in failed");
        }else render();
    }catch{
        if(generation!==pageGeneration)return;
        try{sessionStorage.removeItem("mafiko.mobile.oauth.pending.v1");}catch{}
        controller?.signOut();ledgerPanel?.lock();syncPanel?.update();controller=undefined;busy=false;render("Cloud chưa được cấu hình hoặc không khả dụng / Cloud unavailable");
    }
}
login.addEventListener("click",async()=>{
    if(!controller||busy)return;
    const active=controller;
    busy=true;render("Đang mở Google / Opening Google…");
    try{
        const url=await active.startGoogle();
        if(busy&&controller===active){leavingForProvider=true;location.assign(url);}
    }catch{leavingForProvider=false;busy=false;render("Không thể đăng nhập / Could not sign in");}
});
logout.addEventListener("click",()=>{controller?.signOut();busy=false;render();});
document.querySelector("#guest-link")?.addEventListener("click",()=>{controller?.signOut();busy=false;render();});
// Do not clear the pending PKCE verifier on navigation to Google; it is needed on return.
window.addEventListener("pagehide",()=>{pageGeneration++;if(!leavingForProvider){controller?.signOut();busy=false;render();}});
window.addEventListener("pageshow",event=>{if(event.persisted){leavingForProvider=false;controller?.signOut();busy=false;}if(controller&&!busy)render();});
window.setInterval(()=>{if(controller&&controller.state.status==="expired")render();},1000);
void boot();
