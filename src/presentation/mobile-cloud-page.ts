import { ask } from "./shared/ask.js";
import { mountAppearance } from "./shared/appearance.js";
import { currentLanguage } from "./shared/localization.js";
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
const devices=document.querySelector<HTMLElement>("#cloud-mfa-devices")!;
const deviceName=document.querySelector<HTMLInputElement>("#cloud-mfa-device-name")!;
const proofControls=document.querySelector<HTMLElement>("#cloud-mfa-proof-controls")!;
const proofFactor=document.querySelector<HTMLSelectElement>("#cloud-mfa-proof-factor")!;
const proofCode=document.querySelector<HTMLInputElement>("#cloud-mfa-proof-code")!;
const removeControls=document.querySelector<HTMLElement>("#cloud-mfa-remove-controls")!;
const removeFactor=document.querySelector<HTMLSelectElement>("#cloud-mfa-remove-factor")!;
const removeDevice=document.querySelector<HTMLButtonElement>("#cloud-mfa-remove")!;
const refreshDevices=document.querySelector<HTMLButtonElement>("#cloud-mfa-refresh")!;
let setupId="",secretGeneration=0;
function clearSetup(){setupId="";secretGeneration++;mfaKey.textContent="";mfaCode.value=proofCode.value="";}
const redirect=location.origin+"/mobile-cloud.html";
const callback=location.href;
const incoming=new URL(callback);
const hasCallback=Boolean(incoming.search||incoming.hash);
// Strip callback before loading configuration or making provider requests.
if(hasCallback) history.replaceState(null,"",redirect);
document.querySelector("#mobile-cloud-brand")?.append(mountAppearance(currentLanguage()));
// Opened from the account menu: only sign-in and two-step verification. The older
// separate ledger on this page must not be confused with the account ledger.
const securityOnly=sessionStorage.getItem("mafiko.cloud.view")==="security";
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
    const enrolled=controller?.mfaEnabled===true,activeFactors=controller?.mfaFactors??[];
    mfaStart.hidden=!signedIn||!!setupId;
    mfaStart.textContent=enrolled?"Thêm Authenticator dự phòng / Add backup authenticator":"Thiết lập Authenticator / Set up Authenticator";
    mfaCancel.hidden=!signedIn||!setupId;
    mfaFactors.hidden=!pending;
    mfaCode.hidden=mfaConfirm.hidden=!pending&&!setupId;
    devices.hidden=!signedIn||!!setupId;proofControls.hidden=!enrolled;
    removeControls.hidden=activeFactors.length<2;refreshDevices.hidden=!enrolled;
    function fill(select:HTMLSelectElement,factors:{id:string;label:string}[],fallback=0){
        const prev=select.value;select.replaceChildren();
        for(const factor of factors){const opt=document.createElement("option");opt.value=factor.id;opt.textContent=factor.label+" · "+factor.id.slice(-6);select.append(opt);}
        if(factors.some(f=>f.id===prev))select.value=prev;else if(factors.length>fallback)select.selectedIndex=fallback;
    }
    fill(mfaFactors,current?.status==="mfa-required"?current.factors:[]);
    fill(proofFactor,activeFactors);fill(removeFactor,activeFactors,1);
    mfaHint.textContent=pending?"Chọn thiết bị còn hoạt động. Email không thay thế 2FA / Select a working authenticator. Email cannot replace 2FA.":setupId?"Nhập khóa theo thời gian vào Authenticator mới rồi nhập mã 6 số / Enter the time-based key in your new authenticator, then its six-digit code.":enrolled?"2FA cloud · "+activeFactors.length+" Authenticator. Thêm thiết bị độc lập; chỉ gỡ bằng mã từ thiết bị khác. / Add an independent backup. Removal requires a code from another device.":"Bật 2FA cloud riêng; thêm Authenticator dự phòng sau khi bật / Enable cloud 2FA and add a backup authenticator.";
    for(const item of [mfaStart,mfaConfirm,mfaCancel,mfaCode,mfaFactors,deviceName,proofFactor,proofCode,removeFactor,removeDevice,refreshDevices])item.disabled=busy;
    if(pending&&!mfaFactors.options.length)mfaConfirm.disabled=true;
    if(enrolled&&!activeFactors.length)mfaStart.disabled=true;
    removeDevice.disabled=busy||activeFactors.length<2||proofFactor.value===removeFactor.value;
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
        if(!securityOnly){ledgerPanel=mountMobileLedgerPanel(controller,gate,vault,()=>syncPanel?.clear());
        syncPanel=mountMobileSync(controller,{url,key},gate,()=>ledgerPanel?.invalidate(),undefined,vault);}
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
proofFactor.onchange=removeFactor.onchange=()=>{removeDevice.disabled=busy||proofFactor.value===removeFactor.value;};
refreshDevices.onclick=async()=>{
    if(!controller||busy)return;const active=controller,generation=pageGeneration;
    busy=true;render();let error=false;try{await active.refreshMfa();}catch{error=true;}
    finally{if(active===controller&&generation===pageGeneration){busy=false;render(error?"Không làm mới được danh sách / Unable to refresh devices":undefined);}}
};
mfaStart.onclick=async()=>{
    if(!controller||busy)return;
    const active=controller,enrolled=active.mfaEnabled,name=deviceName.value.trim()||(!enrolled?"MafiKO":""),proofFactorId=proofFactor.value,code=proofCode.value;
    if(!name||enrolled&&(!proofFactorId||!/^\d{6}$/.test(code))){render("Nhập tên thiết bị mới và mã xác thực nếu cần / Enter new device name and proof code if required");return;}
    if(!await ask({title:enrolled?"Thêm thiết bị dự phòng? / Add a backup device?":"Bật xác thực hai lớp? / Turn on two-step verification?",text:enrolled?"Thiết bị này độc lập với thiết bị hiện tại. / It works independently of the current one.":"Hãy thêm thiết bị dự phòng sau khi bật. / Add a backup device afterwards.",action:"Tiếp tục / Continue"}))return;
    const generation=pageGeneration,secretVersion=secretGeneration;
    proofCode.value="";busy=true;render();
    let error=false;try{const result=await active.startMfa({name,...(enrolled?{proofFactorId,code}:{})});if(active!==controller||generation!==pageGeneration||active.state.status!=="verified")return;
        setupId=result.id;deviceName.value="";if(!document.hidden&&secretVersion===secretGeneration)mfaKey.textContent=result.setupKey;
    }catch{error=true;}
    finally{if(active===controller&&generation===pageGeneration){busy=false;render(error?"Thiết lập thất bại hoặc mã không hợp lệ / Setup failed or invalid proof":undefined);}}
};
removeDevice.onclick=async()=>{
    if(!controller||busy)return;
    const active=controller,generation=pageGeneration,factorId=removeFactor.value,proofFactorId=proofFactor.value,code=proofCode.value;
    if(!factorId||!proofFactorId||factorId===proofFactorId||!/^\d{6}$/.test(code)){render("Chọn hai thiết bị khác nhau và nhập mã mới / Select two distinct devices and enter a fresh code");return;}
    if(!await ask({title:"Gỡ thiết bị xác thực? / Remove this device?",details:[["Thiết bị / Device",removeFactor.selectedOptions[0]?.textContent??""]],text:"Mọi phiên cloud sẽ bị đăng xuất. / All cloud sessions will be signed out.",action:"Gỡ / Remove",danger:true}))return;
    proofCode.value="";busy=true;render();let message:string|undefined;
    try{const result=await active.removeMfa({factorId,proofFactorId,code});clearSetup();
        message=result.removed?(result.sessionsRevoked?"Đã gỡ thiết bị, thu hồi phiên / Device removed, sessions revoked":"Đã gỡ, chưa xác nhận thu hồi phiên / Device removed; revocation unconfirmed"):"Chưa xác nhận gỡ. Đăng nhập lại kiểm tra / Removal unconfirmed; sign in to check";
    }catch{message="Không xác thực được yêu cầu / Request not verified";}
    finally{if(active===controller&&generation===pageGeneration){busy=false;render(message);}}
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
document.addEventListener("visibilitychange",()=>{if(document.hidden){secretGeneration++;mfaKey.textContent="";mfaCode.value=proofCode.value="";}});
logout.addEventListener("click",()=>{controller?.signOut();deviceName.value="";clearSetup();busy=false;render();});
document.querySelector("#guest-link")?.addEventListener("click",()=>{controller?.signOut();busy=false;render();});
// Do not clear the pending PKCE verifier on navigation to Google; it is needed on return.
window.addEventListener("pagehide",()=>{pageGeneration++;if(!leavingForProvider){controller?.signOut();busy=false;render();}});
window.addEventListener("pageshow",event=>{if(event.persisted){leavingForProvider=false;controller?.signOut();busy=false;}if(controller&&!busy)render();});
window.setInterval(()=>{if(controller&&!busy&&(controller.state.status==="expired"||controller.state.status==="signed-out"&&!verified.hidden))render();},1000);
void boot();
