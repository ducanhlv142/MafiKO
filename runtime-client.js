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
    const main=document.querySelector("main");if(!main)return;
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
