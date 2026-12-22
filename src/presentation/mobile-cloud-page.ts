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
const mfa=document.querySelector<HTMLElement>("#cloud-mfa")!;
const mfaHint=document.querySelector<HTMLElement>("#cloud-mfa-hint")!;
const mfaStart=document.querySelector<HTMLButtonElement>("#cloud-mfa-start")!;
const mfaFactors=document.querySelector<HTMLSelectElement>("#cloud-mfa-factor")!;
const mfaKey=document.querySelector<HTMLElement>("#cloud-mfa-key")!;
const mfaCode=document.querySelector<HTMLInputElement>("#cloud-mfa-code")!;
const mfaConfirm=document.querySelector<HTMLButtonElement>("#cloud-mfa-confirm")!;
const mfaCancel=document.querySelector<HTMLButtonElement>("#cloud-mfa-cancel")!;
let setupId="",secretGeneration=0;
function clearSetup(){setupId="";secretGeneration++;mfaKey.textContent="";mfaCode.value="";}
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
    const current=controller?.state,state=current?.status;
    const signedIn=state==="verified",pending=state==="mfa-required";
    if(!signedIn)clearSetup();
    mfa.hidden=!signedIn&&!pending;
    mfaStart.hidden=!signedIn||controller?.mfaEnabled===true||!!setupId;
    mfaCancel.hidden=!signedIn||!setupId;
    mfaFactors.hidden=!pending;
    mfaCode.hidden=mfaConfirm.hidden=!pending&&!setupId;
    if(current?.status==="mfa-required"){
        const prev=mfaFactors.value;mfaFactors.replaceChildren();
        for(const factor of current.factors){const opt=document.createElement("option");opt.value=factor.id;opt.textContent=factor.label;mfaFactors.append(opt);}
        if(current.factors.some(f=>f.id===prev))mfaFactors.value=prev;
    }else mfaFactors.replaceChildren();
    mfaHint.textContent=pending?"Nhập mã Authenticator để mở sổ / Enter authenticator code to unlock your account":controller?.mfaEnabled?"2FA cloud đã bật. Giữ bản sao Authenticator an toàn / Cloud 2FA enabled. Keep a secure authenticator backup.":setupId?"Nhập khóa theo thời gian vào Authenticator, rồi nhập mã 6 số / Enter the time-based setup key in Authenticator, then the six-digit code.":"Bật 2FA cloud riêng. MafiKO không cấp mã khôi phục cloud / Enable cloud 2FA. MafiKO does not issue cloud recovery codes.";
    for(const item of [mfaStart,mfaConfirm,mfaCancel,mfaCode,mfaFactors])item.disabled=busy;
    if(pending&&!mfaFactors.options.length)mfaConfirm.disabled=true;
    login.disabled=!controller||busy||signedIn||pending;
    logout.hidden=!signedIn&&!pending&&!busy;
    verified.hidden=!signedIn;
    ledgerPanel?.update();syncPanel?.update();
    status.textContent=message??(signedIn?"Đã đăng nhập / Signed in":pending?"Cần mã Authenticator / Second factor required":state==="expired"?"Phiên hết hạn / Session expired":"Chưa đăng nhập / Signed out");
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
mfaStart.onclick=async()=>{
    if(!controller||busy||!confirm("Bật 2FA cloud? Hãy giữ bản sao Authenticator an toàn. / Enable cloud 2FA? Keep a secure authenticator backup."))return;
    const active=controller,generation=pageGeneration,secretVersion=secretGeneration;
    busy=true;render();
    let error=false;try{const result=await active.startMfa();if(active!==controller||generation!==pageGeneration||active.state.status!=="verified")return;
        setupId=result.id;if(!document.hidden&&secretVersion===secretGeneration)mfaKey.textContent=result.setupKey;
    }catch{error=true;}
    finally{if(active===controller&&generation===pageGeneration){busy=false;render(error?"Thiết lập thất bại / Setup failed":undefined);}}
};
mfaCancel.onclick=async()=>{
    if(!controller||busy||!setupId)return;
    const active=controller,generation=pageGeneration;busy=true;render();
    let error=false;try{await active.cancelMfa();clearSetup();}catch{error=true;}
    finally{if(active===controller&&generation===pageGeneration){busy=false;render(error?"Không hủy được thiết lập / Could not cancel setup":undefined);}}
};
mfaConfirm.onclick=async()=>{
    if(!controller||busy||!/^\d{6}$/.test(mfaCode.value))return;
    const active=controller,generation=pageGeneration,id=active.state.status==="mfa-required"?mfaFactors.value:setupId,code=mfaCode.value;
    if(!id)return;mfaCode.value="";busy=true;render();
    let error=false;try{if(!await active.confirmMfa(id,code))throw Error();clearSetup();}catch{error=true;}
    finally{if(active===controller&&generation===pageGeneration){busy=false;render(error?"Mã không hợp lệ hoặc phiên hết hạn / Invalid code or expired session":undefined);}}
};
document.addEventListener("visibilitychange",()=>{if(document.hidden){secretGeneration++;mfaKey.textContent="";mfaCode.value="";}});
logout.addEventListener("click",()=>{controller?.signOut();clearSetup();busy=false;render();});
document.querySelector("#guest-link")?.addEventListener("click",()=>{controller?.signOut();busy=false;render();});
// Do not clear the pending PKCE verifier on navigation to Google; it is needed on return.
window.addEventListener("pagehide",()=>{pageGeneration++;if(!leavingForProvider){controller?.signOut();busy=false;render();}});
window.addEventListener("pageshow",event=>{if(event.persisted){leavingForProvider=false;controller?.signOut();busy=false;}if(controller&&!busy)render();});
window.setInterval(()=>{if(controller&&!busy&&(controller.state.status==="expired"||controller.state.status==="signed-out"&&!verified.hidden))render();},1000);
void boot();
