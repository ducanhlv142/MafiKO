import {mountDirectAi} from "./ai-direct-panel.js";
import {openDatabase} from "../../storage/database.js";
import {createBackup} from "../../storage/backup.js";
import {createAssistantPrompt} from "../../application/queries/ai-context.js";
import type {AssistantTopic} from "../../application/queries/ai-context";
type Session={active:false}|{active:true;csrf:string;user:{id:string;issuer?:string}};
type Preview={prompt:string;promptHash:string;revision:number;digest:string};
export function initAiPanel(language:"vi"|"en",options?:{parent:HTMLElement;getSession:()=>Session}){
    const en=language==="en",say=(vi:string,english:string)=>en?english:vi;
    const main=options?.parent??document.querySelector<HTMLElement>("#system-tools-body")??document.querySelector("main");if(!main)return;
    const panel=document.createElement("section");panel.id="ai-panel";panel.className="pwa-panel";
    const title=document.createElement("h2");title.textContent="MafiKO AI";
    const info=document.createElement("p");info.textContent=say("Chế độ chuyển sang ChatGPT thủ công. Không tự gửi dữ liệu, không dùng API key. Chỉ tạo tổng hợp tối thiểu trên thiết bị khi bạn yêu cầu.","Manual ChatGPT handoff. No automatic upload or API key. Minimal aggregates are generated locally only on request.");
    const topic=document.createElement("select");topic.id="ai-topic";topic.setAttribute("aria-label",say("Chủ đề phân tích","Analysis topic"));
    for(const [value,label] of [["overview",say("Tổng quan tài chính","Financial overview")],["spending",say("Chi tiêu","Spending")],["planning",say("Lập kế hoạch","Planning")]]){const option=document.createElement("option");option.value=value;option.textContent=label;topic.append(option);}
    const month=document.createElement("input");month.type="month";month.id="ai-month";month.setAttribute("aria-label",say("Tháng phân tích","Analysis month"));const today=new Date();month.value=today.getFullYear()+"-"+String(today.getMonth()+1).padStart(2,"0");
    const source=document.createElement("p");source.id="ai-source";source.textContent=options?say("Nguồn: SQLite theo tài khoản đang đăng nhập","Source: signed-in account SQLite"):say("Nguồn: IndexedDB của trình duyệt","Source: this browser IndexedDB");
    const actions=document.createElement("div");actions.className="actions";
    const button=(id:string,label:string)=>{const b=document.createElement("button");b.type="button";b.id=id;b.textContent=label;actions.append(b);return b;};
    const prepare=button("ai-prepare",say("Tạo nội dung xem trước","Prepare preview"));
    const copy=button("ai-copy",say("Sao chép nội dung","Copy preview"));copy.disabled=true;
    const clear=button("ai-clear",say("Xóa xem trước","Clear preview"));clear.disabled=true;
    const preview=document.createElement("textarea");preview.id="ai-preview";preview.readOnly=true;preview.rows=10;preview.hidden=true;preview.setAttribute("aria-label",say("Nội dung sẽ chia sẻ","Content to share"));preview.style.width="100%";
    const consentLabel=document.createElement("label");consentLabel.hidden=true;const consent=document.createElement("input");consent.type="checkbox";consent.id="ai-consent";
    consentLabel.append(consent,document.createTextNode(say(" Tôi đã đọc nội dung và đồng ý sao chép để tự chia sẻ."," I reviewed this content and consent to copying it for manual sharing.")));
    const link=document.createElement("a");link.href="https://chatgpt.com/";link.target="_blank";link.rel="noopener noreferrer";link.textContent=say("Mở ChatGPT (không gửi nội dung)","Open ChatGPT (no content sent)");
    const status=document.createElement("p");status.id="ai-status";status.setAttribute("role","status");
    let generation=0,prepared:Preview|undefined,preparedOwner="";
    const owner=()=>{const s=options?.getSession();return s?.active?JSON.stringify([s.user.issuer??"mafiko:local",s.user.id,s.csrf]):"";};
    const scope=()=>({topic:topic.value,language,month:month.value});
    async function accountApi<T>(path:string,input:object,runtimeCsrf?:string):Promise<T>{const s=options?.getSession();if(!s?.active)throw Error("ACCOUNT_REQUIRED");const key=owner();const r=await fetch("/api/v1/account/assistant/"+path,{method:"POST",headers:{"X-MafiKO-Client":"1","Content-Type":"application/json","X-MafiKO-Account-CSRF":s.csrf,...(runtimeCsrf?{"X-MafiKO-CSRF":runtimeCsrf}:{})},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(130000),body:JSON.stringify(input)});const data=await r.json();if(!r.ok||data.apiVersion!==1||key!==owner())throw Error("UNAVAILABLE");return data as T;}
    let direct:ReturnType<typeof mountDirectAi>;
    function reset(){generation++;prepared=undefined;preparedOwner="";direct?.resetAnswer();preview.value="";preview.hidden=true;consent.checked=false;consentLabel.hidden=true;copy.disabled=true;clear.disabled=true;status.textContent="";prepare.disabled=false;}
    topic.onchange=month.onchange=reset;document.addEventListener("visibilitychange",()=>{if(document.hidden)reset();});window.addEventListener("pagehide",reset);clear.onclick=reset;consent.onchange=()=>{copy.disabled=!consent.checked||!preview.value;};
    prepare.onclick=async()=>{reset();const version=generation;prepare.disabled=true;let db:IDBDatabase|undefined;
        try{let text:string;const key=owner();if(options){if(!key)throw Error("ACCOUNT_REQUIRED");const result=await accountApi<{preview:Preview}>("preview",scope());if(version!==generation||key!==owner())return;prepared=result.preview;preparedOwner=key;text=prepared.prompt;}else{db=await openDatabase();const snapshot=await createBackup(db);text=createAssistantPrompt(snapshot,topic.value as AssistantTopic,language,month.value);}

            if(version!==generation||document.hidden)return;preview.value=text;preview.hidden=false;consentLabel.hidden=false;clear.disabled=false;status.textContent=say("Kiểm tra tổng hợp tài chính trước khi chia sẻ; số tiền vẫn là thông tin nhạy cảm.","Review the financial aggregates before sharing; amounts are still sensitive.");
        }catch{if(version===generation)status.textContent=say("Không tạo được tổng hợp. Kiểm tra tính toàn vẹn sổ.","Could not prepare context. Check ledger integrity.");}
        finally{db?.close();if(version===generation)prepare.disabled=false;}
    };
    copy.onclick=async()=>{if(!consent.checked||!preview.value||options&&preparedOwner!==owner())return;try{const version=generation,text=preview.value;if(options){const fresh=await accountApi<{preview:Preview}>("preview",scope());if(version!==generation||document.hidden||preview.value!==text||!prepared||prepared.prompt!==text||fresh.preview.revision!==prepared.revision||fresh.preview.digest!==prepared.digest||fresh.preview.promptHash!==prepared.promptHash||!consent.checked)throw Error("STALE");}if(version!==generation||!consent.checked||document.hidden)return;await navigator.clipboard.writeText(text);status.textContent=say("Đã sao chép. Tự dán vào ChatGPT nếu muốn.","Copied. Paste into ChatGPT manually if desired.");}catch{if(options){reset();status.textContent=say("Không xác minh được bản xem trước. Tạo lại trước khi chia sẻ.","Preview could not be verified. Prepare again before sharing.");}else{preview.focus();preview.select();status.textContent=say("Không thể sao chép tự động. Dùng chức năng sao chép của trình duyệt.","Automatic copy unavailable. Use browser copy.");}}};
    panel.append(title,info,source,topic,month,actions,preview,consentLabel,status,link);main.append(panel);
    direct=mountDirectAi(panel,language,()=>consent.checked&&!preview.hidden&&(!options||preparedOwner===owner())?preview.value:"",options?{send:async(model,csrf)=>{if(!prepared||preparedOwner!==owner()||!consent.checked||prepared.prompt!==preview.value||document.hidden)throw Error("STALE");return accountApi<{answer:string}>("ask",{...scope(),revision:prepared.revision,digest:prepared.digest,promptHash:prepared.promptHash,model,confirm:true},csrf);}}:undefined);
    return {reset};
}
