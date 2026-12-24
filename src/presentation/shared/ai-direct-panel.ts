import { ask } from "./ask.js";
// Experimental runtime only. All external credentials remain on the PC backend.
type Phase="idle"|"session-required"|"busy"|"authorizing"|"verifying"|"ready"|"running"|"disconnecting";
interface Status {enabled:boolean;phase:Phase;account?:string;registration?:string;models?:{slug:string;name:string}[];registrations?:{id:string;label:string}[];authorizationUrl?:string;revocationUnconfirmed?:boolean}
export function mountDirectAi(panel:HTMLElement,language:"vi"|"en",getPreview:()=>string,options?:{send:(model:string,csrf:string)=>Promise<{answer:string}>}){
    if(location.protocol!=="http:"||location.hostname!=="127.0.0.1")return;
    const en=language==="en",say=(vi:string,eng:string)=>en?eng:vi;
    const section=document.createElement("section");section.id="ai-direct";section.className="pwa-panel";
    const heading=document.createElement("strong");heading.textContent=say("ChatGPT trực tiếp (thử nghiệm)","Direct ChatGPT (experimental)");
    const info=document.createElement("p");info.textContent=say("Chỉ bật khi chạy launcher --ai. Sử dụng hạn mức gói hoặc credits hiện có; kiểm tra giới hạn trong ChatGPT. Không tự mua credits, không dùng API key. Chỉ gửi bản xem trước khi xác nhận từng lần.","Enabled only with launcher --ai. Uses plan allowance or available credits; check limits in ChatGPT. No automatic credit purchase or API key. Sends the preview only on explicit confirmation each time.");
    const status=document.createElement("p");status.id="ai-direct-status";status.setAttribute("role","status");
    const controls=document.createElement("div");controls.className="actions";
    const btn=(id:string,label:string)=>{const b=document.createElement("button");b.id=id;b.type="button";b.textContent=label;controls.append(b);return b;};
    const check=btn("ai-direct-check",say("Kiểm tra kết nối","Check connection"));
    const start=btn("ai-direct-start","Continue with ChatGPT");start.hidden=true;
    const stop=btn("ai-direct-stop",say("Ngắt kết nối","Disconnect"));stop.hidden=true;
    const accounts=document.createElement("select");accounts.id="ai-direct-account";accounts.hidden=true;accounts.setAttribute("aria-label",say("Tài khoản ChatGPT","ChatGPT account"));
    const models=document.createElement("select");models.id="ai-direct-model";models.hidden=true;models.setAttribute("aria-label","Model");
    const auth=document.createElement("a");auth.hidden=true;auth.target="_blank";auth.rel="noopener noreferrer";auth.textContent=say("Mở trang cấp quyền OpenAI","Open OpenAI authorization");
    const send=btn("ai-direct-send",say("Gửi bản xem trước","Send preview"));send.hidden=true;
    const answer=document.createElement("pre");answer.id="ai-direct-answer";answer.hidden=true;answer.style.whiteSpace="pre-wrap";answer.style.overflowWrap="anywhere";
    const usage=document.createElement("a");usage.href="https://chatgpt.com/#settings/Usage";usage.target="_blank";usage.rel="noopener noreferrer";usage.textContent=say("Quản lý hạn mức trong ChatGPT","Manage limits in ChatGPT");
    let busy=false,phase:Phase|undefined,generation=0;
    function resetAnswer(){generation++;answer.hidden=true;answer.textContent="";}
    document.addEventListener("visibilitychange",()=>{if(document.hidden)resetAnswer();});window.addEventListener("pagehide",resetAnswer);
    function setBusy(value:boolean){busy=value;for(const el of [check,start,stop,send,accounts,models])el.disabled=value;}
    function message(value:string){status.textContent=value;}
    function hide(){phase=undefined;start.hidden=stop.hidden=accounts.hidden=models.hidden=send.hidden=auth.hidden=true;auth.removeAttribute("href");}
    async function api<T>(path:string,input?:object,csrf?:string):Promise<T>{
        const res=await fetch("/api/v1/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{"Content-Type":"application/json"}:{}),...(csrf?{"X-MafiKO-CSRF":csrf}:{})},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(input?130000:5000),...(input?{body:JSON.stringify(input)}:{})});
        if(!res.ok||!res.headers.get("content-type")?.startsWith("application/json"))throw Error("Unavailable");
        const data=await res.json();if(data.apiVersion!==1)throw Error("Incompatible");return data;
    }
    async function csrf(){const s=await api<{session:{active:boolean;csrf:string}}>("session");if(!s.session.active)throw Error("Session required");return s.session.csrf;}
    function render(s:Status){
        hide();phase=s.phase;
        const notes:Record<Phase,string>={idle:say("Chọn tài khoản đã đăng ký hoặc thêm tài khoản mới.","Choose a saved registration or add a new account."),"session-required":say("Mở phiên backend ở Dashboard trước.","Start a local backend session first."),busy:say("Một phiên khác đang sử dụng AI.","Another session is using AI."),authorizing:say("Mở trang OpenAI, hoàn tất cấp quyền rồi kiểm tra kết nối.","Open OpenAI authorization, complete consent, then check connection."),verifying:say("Đang xác minh tài khoản. Kiểm tra lại.","Verifying account. Check again."),ready:say("Đã kết nối: ","Connected: ")+(s.account||s.registration||"ChatGPT"),running:say("Đang nhận phản hồi.","Receiving response."),disconnecting:say("Đang ngắt kết nối.","Disconnecting.")};
        message((notes[s.phase]??"Unknown")+(s.revocationUnconfirmed?say(" Chưa xác nhận thu hồi từ xa; kiểm tra ChatGPT Settings."," Remote revocation unconfirmed; check ChatGPT Settings."):""));
        if(s.phase==="idle"){
            accounts.replaceChildren();for(const item of [{id:"",label:say("Thêm tài khoản mới","Add new account")},...(s.registrations??[])]){const o=document.createElement("option");o.value=item.id;o.textContent=item.label;accounts.append(o);}accounts.hidden=start.hidden=false;
        }
        if(s.phase==="authorizing"&&s.authorizationUrl){const u=new URL(s.authorizationUrl);if(u.origin==="https://auth.openai.com"&&u.pathname==="/api/accounts/authorize"){auth.href=u.href;auth.hidden=false;}}
        if(s.phase==="ready"){models.replaceChildren();for(const m of s.models??[]){const o=document.createElement("option");o.value=m.slug;o.textContent=m.name;models.append(o);}models.hidden=send.hidden=false;}
        stop.hidden=!["authorizing","verifying","ready","running"].includes(s.phase);
    }
    async function run(fn:()=>Promise<void>){if(busy)return;setBusy(true);try{await fn();}catch{hide();message(say("Không xác nhận được kết nối. Kiểm tra chế độ --ai, phiên local và quyền gói ChatGPT; không tự chuyển sang API tính phí.","Connection unavailable. Check --ai mode, local session and ChatGPT plan permission; no paid API fallback."));}finally{setBusy(false);}}
    check.onclick=()=>void run(async()=>render(await api<Status>("ai/status")));
    start.onclick=()=>void run(async()=>{if(!await ask({title:say("Kết nối ChatGPT với MafiKO?","Connect ChatGPT to MafiKO?"),action:say("Mở cấp quyền","Authorize"),text:say("Khi gửi yêu cầu, hạn mức hoặc credits của bạn có thể được sử dụng.","Sending requests may use your plan allowance or credits.")}))return;answer.hidden=true;answer.textContent="";render(await api<Status>("ai/start",{registration:accounts.value},await csrf()));});
    stop.onclick=()=>void run(async()=>{const result=await api<{revocationUnconfirmed:boolean}>("ai/disconnect",{},await csrf());answer.hidden=true;answer.textContent="";render(await api<Status>("ai/status"));if(result.revocationUnconfirmed)message(say("Đã xóa token local nhưng chưa xác nhận thu hồi từ xa. Ngắt app trong ChatGPT Settings.","Local tokens cleared; remote revocation unconfirmed. Disconnect the app in ChatGPT Settings."));});
    send.onclick=()=>void run(async()=>{
        const prompt=getPreview(),model=models.value;
        if(phase!=="ready"||!prompt||!model){message(say("Tạo và xác nhận nội dung xem trước trước.","Prepare and consent to the preview first."));return;}
        if(!await ask({title:say("Gửi nội dung này tới OpenAI?","Send this to OpenAI?"),action:say("Gửi","Send"),text:[say("Đúng phần xem trước sẽ được gửi, không thêm gì khác. Số tiền là dữ liệu nhạy cảm.","Exactly the preview is sent, nothing more. Amounts are sensitive."),say("Lượt dùng có thể tính vào hạn mức hoặc credits.","The request may count toward plan limits or credits.")]}))return;
        answer.hidden=true;answer.textContent="";message(say("Đang nhận phản hồi...","Receiving response..."));
        const version=generation,token=await csrf();if(version!==generation||getPreview()!==prompt)return;
        const result=options?await options.send(model,token):await api<{answer:string}>("ai/ask",{model,prompt,confirm:true},token);
        if(version!==generation||getPreview()!==prompt||document.hidden)return;
        if(typeof result.answer!=="string")throw Error("Invalid response");answer.textContent=result.answer;answer.hidden=false;
        message(say("Đã nhận phản hồi. Không thay đổi sổ tài chính.","Response received. Ledger unchanged."));
    });
    message(say("Chưa kiểm tra. AI trực tiếp mặc định tắt.","Not checked. Direct AI is disabled by default."));
    section.append(heading,info,status,accounts,models,controls,auth,answer,usage);panel.append(section);return {resetAnswer};
}
