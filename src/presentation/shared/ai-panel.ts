import {mountDirectAi} from "./ai-direct-panel.js";
import {openDatabase} from "../../storage/database.js";
import {createBackup} from "../../storage/backup.js";
import {createAssistantPrompt} from "../../application/queries/ai-context.js";
import type {AssistantTopic} from "../../application/queries/ai-context";
export function initAiPanel(language:"vi"|"en"){
    const en=language==="en",say=(vi:string,english:string)=>en?english:vi;
    const main=document.querySelector("main");if(!main)return;
    const panel=document.createElement("section");panel.id="ai-panel";panel.className="pwa-panel";
    const title=document.createElement("h2");title.textContent="MafiKO AI";
    const info=document.createElement("p");info.textContent=say("Chế độ chuyển sang ChatGPT thủ công. Không tự gửi dữ liệu, không dùng API key. Chỉ tạo tổng hợp tối thiểu trên thiết bị khi bạn yêu cầu.","Manual ChatGPT handoff. No automatic upload or API key. Minimal aggregates are generated locally only on request.");
    const topic=document.createElement("select");topic.id="ai-topic";topic.setAttribute("aria-label",say("Chủ đề phân tích","Analysis topic"));
    for(const [value,label] of [["overview",say("Tổng quan tài chính","Financial overview")],["spending",say("Chi tiêu","Spending")],["planning",say("Lập kế hoạch","Planning")]]){const option=document.createElement("option");option.value=value;option.textContent=label;topic.append(option);}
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
    let generation=0;
    function reset(){generation++;preview.value="";preview.hidden=true;consent.checked=false;consentLabel.hidden=true;copy.disabled=true;clear.disabled=true;status.textContent="";prepare.disabled=false;}
    topic.onchange=reset;clear.onclick=reset;consent.onchange=()=>{copy.disabled=!consent.checked||!preview.value;};
    prepare.onclick=async()=>{reset();const version=generation;prepare.disabled=true;let db:IDBDatabase|undefined;
        try{db=await openDatabase();const snapshot=await createBackup(db);const text=createAssistantPrompt(snapshot,topic.value as AssistantTopic,language);
            if(version!==generation)return;preview.value=text;preview.hidden=false;consentLabel.hidden=false;clear.disabled=false;status.textContent=say("Kiểm tra tổng hợp tài chính trước khi chia sẻ; số tiền vẫn là thông tin nhạy cảm.","Review the financial aggregates before sharing; amounts are still sensitive.");
        }catch{if(version===generation)status.textContent=say("Không tạo được tổng hợp. Kiểm tra tính toàn vẹn sổ.","Could not prepare context. Check ledger integrity.");}
        finally{db?.close();if(version===generation)prepare.disabled=false;}
    };
    copy.onclick=async()=>{if(!consent.checked||!preview.value)return;try{await navigator.clipboard.writeText(preview.value);status.textContent=say("Đã sao chép. Tự dán vào ChatGPT nếu muốn.","Copied. Paste into ChatGPT manually if desired.");}catch{preview.focus();preview.select();status.textContent=say("Không thể sao chép tự động. Dùng chức năng sao chép của trình duyệt.","Automatic copy unavailable. Use browser copy.");}};
    panel.append(title,info,topic,actions,preview,consentLabel,status,link);main.append(panel);
    mountDirectAi(panel,language,()=>consent.checked&&!preview.hidden?preview.value:"");
}
