// Runtime discovery is user-triggered; no finance records or credentials are sent.
const header={"X-MafiKO-Client":"1"};
async function api(path,options={}){
    const response=await fetch("/api/v1/"+path,{...options,headers:{...header,...options.headers},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4000)});
    if(!response.ok||!response.headers.get("content-type")?.startsWith("application/json"))throw Error("Runtime unavailable");
    const data=await response.json();
    if(data.apiVersion!==1)throw Error("Incompatible runtime");
    return data;
}
export function initRuntimePanel(language){
    const en=language==="en",say=(vi,english)=>en?english:vi;
    const main=document.querySelector("#system-tools-body")??document.querySelector("main");if(!main)return;
    const panel=document.createElement("section");panel.className="pwa-panel";panel.id="runtime-panel";
    const title=document.createElement("strong");title.textContent=say("Backend nội bộ","Local backend");
    const status=document.createElement("p");status.id="runtime-status";status.setAttribute("role","status");
    const providers=document.createElement("ul");providers.id="runtime-providers";
    const check=document.createElement("button");check.type="button";check.id="runtime-check";check.textContent=say("Kiểm tra backend","Check backend");
    const local=location.protocol==="http:"&&location.hostname==="127.0.0.1";
    function state(value,text){status.dataset.state=value;status.textContent=text;}
    state(local?"idle":"static",local?say("Có thể kiểm tra backend local khi cần.","Check the local backend when needed."):say("Bản web tĩnh: không kết nối backend PC.","Static app: no connection to the PC backend."));
    check.hidden=!local;
    panel.append(title,status,providers,check);main.append(panel);
    const sessionPanel=document.createElement("section");sessionPanel.className="pwa-panel";sessionPanel.id="session-panel";sessionPanel.hidden=!local;
    const sessionTitle=document.createElement("strong");sessionTitle.textContent=say("Phiên backend local","Local backend session");
    const sessionInfo=document.createElement("p");sessionInfo.textContent=say("Chỉ cấp quyền chẩn đoán nội bộ, không phải đăng nhập danh tính hay khóa sổ tài chính. Không có quyền AI.","Grants local diagnostic access only, not identity sign-in or a ledger lock. No AI access.");
    const sessionStatus=document.createElement("p");sessionStatus.id="session-status";sessionStatus.setAttribute("role","status");
    const controls=document.createElement("div");controls.className="actions";
    const action=(id,label)=>{const b=document.createElement("button");b.type="button";b.id=id;b.textContent=label;controls.append(b);return b;};
    const open=action("session-open",say("Mở phiên","Start session"));
    const verify=action("session-verify",say("Kiểm tra phiên","Verify session"));
    const close=action("session-close",say("Kết thúc phiên","End session"));
    let active=false,busy=false;
    function renderSession(value,message){
        active=value==="active";sessionStatus.dataset.state=value;sessionStatus.textContent=message;
        open.disabled=busy;verify.disabled=busy;close.disabled=busy;
        // Allow verify and end after a reload: read session status directly from server.
    }
    renderSession("idle",say("Chưa kiểm tra phiên. Mở hoặc kiểm tra khi cần.","Session not checked. Start or verify when needed."));
    async function sessionPost(path,csrf){
        return api("session/"+path,{method:"POST",headers:{"Content-Type":"application/json",...(csrf?{"X-MafiKO-CSRF":csrf}:{})},body:"{}"});
    }
    async function runSession(operation){
        if(busy)return;busy=true;open.disabled=verify.disabled=close.disabled=true;
        try{
            if(operation==="open")await sessionPost("open");
            const current=(await api("session")).session;
            if(!current?.active){
                renderSession("inactive",say("Không có phiên hoạt động hoặc phiên đã hết hạn.","No active session or session expired."));return;
            }
            if(operation==="close"){
                await sessionPost("close",current.csrf);
                renderSession("inactive",say("Đã kết thúc phiên backend.","Backend session ended."));return;
            }
            if(operation==="verify")await sessionPost("probe",current.csrf);
            renderSession("active",say("Phiên local đang hoạt động. Quyền: chẩn đoán. Tự hết hạn khi không sử dụng.","Local session active. Scope: diagnostics. Expires after inactivity."));
        }catch{
            renderSession("unavailable",say("Không xác nhận được phiên. Sổ ngoại tuyến vẫn hoạt động.","Session could not be verified. The offline ledger remains usable."));
        }finally{busy=false;open.disabled=verify.disabled=close.disabled=false;}
    }
    open.onclick=()=>void runSession("open");verify.onclick=()=>void runSession("verify");close.onclick=()=>void runSession("close");
    sessionPanel.append(sessionTitle,sessionInfo,sessionStatus,controls);main.append(sessionPanel);
    check.onclick=async()=>{
        check.disabled=true;providers.replaceChildren();state("checking",say("Đang kiểm tra...","Checking..."));
        try{
            const health=await api("health"),catalog=await api("providers");
            if(health.service!=="mafiko-local"||health.state!=="ready"||health.ledgerLocation!=="browser"||health.externalAiEnabled!==false||!Array.isArray(catalog.providers))throw Error("Invalid runtime");
            const result=await api("providers/probe",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({provider:"local-runtime"})});
            if(result.result?.check!=="runtime-ready"||result.result?.networkUsed!==false)throw Error("Invalid diagnostic");
            for(const item of catalog.providers){
                const names={"local-runtime":say("Backend nội bộ","Local runtime"),"local-rules":say("Quy tắc tự động","Local rules"),chatgpt:"ChatGPT"};
                if(!Object.hasOwn(names,item.id))continue;
                const li=document.createElement("li");li.textContent=names[item.id]+": "+(item.state==="available"?say("Sẵn sàng","Available"):say("Chưa bật","Disabled"));providers.append(li);
            }
            state("ready",say("Backend đang chạy. Dữ liệu tài chính vẫn nằm trong trình duyệt; AI chưa được bật.","Backend ready. Finance data remains in the browser; AI is disabled."));
        }catch{state("unavailable",say("Backend không khả dụng. MafiKO vẫn có thể dùng sổ tài chính ngoại tuyến.","Backend unavailable. The offline finance ledger remains usable."));}
        finally{check.disabled=false;}
    };
}
