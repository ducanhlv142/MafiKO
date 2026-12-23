import {deriveFinancialAlerts} from "../../application/queries/financial-alerts.js";
import type {AlertReport,AlertKind} from "../../application/queries/financial-alerts";
import {minorToDecimalString} from "../../domain/finance/money.js";
import {openDatabase} from "../../storage/database.js";
import {createBackup} from "../../storage/backup.js";
type Session={active:false}|{active:true;csrf:string;user:{id:string;issuer?:string}};
export function mountAutomation(language:"vi"|"en",options?:{parent:HTMLElement;getSession:()=>Session}){
    const parent=options?.parent??document.querySelector<HTMLElement>("#system-tools-body")??document.querySelector("main");if(!parent)return;
    const say=(vi:string,en:string)=>language==="en"?en:vi;
    const root=document.createElement("section");root.id="automation-panel";root.className="pwa-panel";
    const heading=document.createElement("h2");heading.textContent=say("Trung tâm cảnh báo","Financial reminders");
    const info=document.createElement("p");info.textContent=say("Kiểm tra tại chỗ, không gửi dữ liệu ra ngoài. Chỉ gợi ý, không tự ghi giao dịch. Kết quả là snapshot; đọc lại sau khi sửa sổ.","Local checks only; no external data sharing. Suggestions do not post transactions. Results are snapshots; refresh after edits.");
    const source=document.createElement("p");source.textContent=options?say("Nguồn: sổ SQLite của tài khoản","Source: account SQLite ledger"):say("Nguồn: sổ IndexedDB của trình duyệt","Source: browser IndexedDB ledger");
    const refresh=document.createElement("button");refresh.id="automation-refresh";refresh.type="button";refresh.textContent=say("Kiểm tra cảnh báo","Check reminders");
    const resetButton=document.createElement("button");resetButton.id="automation-reset";resetButton.type="button";resetButton.textContent=say("Hiện lại cảnh báo đã ẩn","Show hidden reminders");resetButton.hidden=true;
    const status=document.createElement("p");status.id="automation-status";status.setAttribute("role","status");
    const list=document.createElement("ul");list.id="automation-list";
    root.append(heading,info,source,refresh,resetButton,status,list);parent.append(root);
    let generation=0,report:AlertReport|undefined,revision:number|undefined;
    // No persisted identifiers, no cross-account dismissal state.
    const hidden=new Map<string,number>();
    const owner=()=>{const s=options?.getSession();return s?.active?JSON.stringify([s.user.issuer??"mafiko:local",s.user.id,s.csrf]):"";};
    const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
    function clear(){generation++;report=undefined;revision=undefined;list.replaceChildren();status.textContent="";delete status.dataset.state;refresh.disabled=false;resetButton.hidden=true;}
    function reset(){clear();hidden.clear();}
    const labels:Record<AlertKind,[string,string]>={
        integrity:["Kiểm tra tính toàn vẹn sổ","Check ledger integrity"],budget:["Ngân sách cần chú ý","Budget needs attention"],"loan-pay":["Khoản vay đến hạn / sắp đến hạn","Loan payment due / approaching"],"loan-collect":["Khoản cho vay đến hạn / sắp đến hạn","Loan collection due / approaching"],savings:["Tiết kiệm đến hạn / sắp đến hạn","Savings maturity due / approaching"],goal:["Tiến độ mục tiêu","Goal progress"],recurring:["Kỳ định kỳ cần xử lý","Recurring occurrence needs review"],duplicate:["Nghi giao dịch trùng — kiểm tra thủ công","Possible duplicate — review manually"]
    };
    const actions:Record<AlertKind,[string,string]>={
        integrity:["Kiểm tra dữ liệu và backup trước khi sửa.","Inspect data and backups before making changes."],
        budget:["Rà soát chi phí và hạn mức còn lại.","Review expenses and remaining budget."],
        "loan-pay":["Kiểm tra nghĩa vụ và ghi thanh toán sau khi thực trả.","Review obligations; record payment only after it occurs."],
        "loan-collect":["Đối chiếu khoản phải thu và ngày đến hạn.","Review receivable and due date."],
        savings:["Kiểm tra điều khoản đáo hạn trước khi tất toán hoặc tái tục.","Review maturity terms before closing or renewing."],
        goal:["Đối chiếu tiến độ và kế hoạch đóng góp.","Review progress and contribution plan."],
        recurring:["Xác minh kỳ này trước khi ghi hoặc bỏ qua.","Verify this occurrence before posting or skipping."],
        duplicate:["Có thể là các giao dịch hợp lệ riêng biệt; không tự xóa.","May be distinct legitimate transactions; never auto-delete."]
    };
    function draw(){
        if(!report)return;
        list.replaceChildren();const now=Date.now();for(const [k,until] of hidden)if(until<=now)hidden.delete(k);
        const visible=report.alerts.filter(a=>a.kind==="integrity"||!hidden.has(a.key));
        for(const a of visible){
            const li=document.createElement("li");li.dataset.kind=a.kind;li.dataset.level=a.level;
            const title=document.createElement("strong");title.textContent=labels[a.kind][language==="en"?1:0]+(a.name?" · "+a.name:"");
            const detail=document.createElement("p"),money=(n:number)=>a.currency?minorToDecimalString(n,a.currency)+" "+a.currency:String(n);
            const parts=[a.date,a.amountMinor===undefined?undefined:money(a.amountMinor),a.targetMinor===undefined?undefined:say("Mục tiêu/hạn mức: ","Target/limit: ")+money(a.targetMinor),a.percent===undefined?undefined:a.percent.toFixed(1)+"%",a.count===undefined?undefined:say("Số bản ghi: ","Record count: ")+a.count].filter(x=>x!==undefined);
            detail.textContent=parts.join(" · ");
            const link=document.createElement("a");link.href="/"+a.page+(options?"?workspace=shared":"");link.textContent=say("Mở phân hệ","Open module");
            const advice=document.createElement("p");advice.textContent=actions[a.kind][language==="en"?1:0];
            li.append(title,detail,advice,link);
            if(a.kind!=="integrity"){
                const snooze=document.createElement("button");snooze.type="button";snooze.textContent=say("Ẩn 24 giờ (tab này)","Snooze 24h (this tab)");
                snooze.onclick=()=>{hidden.set(a.key,Date.now()+86400000);draw();};
                li.append(" ",snooze);
            }
            list.append(li);
        }
        resetButton.hidden=hidden.size===0;
        status.dataset.state="ready";status.textContent=report.asOf+" · "+visible.length+"/"+report.total+" "+say("cảnh báo đang hiển thị","reminders shown")+(revision===undefined?"":" · revision "+revision)+(report.total>report.alerts.length?say(" · Giới hạn 200 cảnh báo ưu tiên."," · Showing up to 200 prioritized reminders."):"");
    }
    resetButton.onclick=()=>{hidden.clear();draw();};
    refresh.onclick=async()=>{
        clear();const version=generation,key=owner(),asOf=today();refresh.disabled=true;let db:IDBDatabase|undefined;
        try{
            let result:AlertReport,rev:number|undefined;
            if(options){
                const s=options.getSession();if(!s.active)throw Error("ACCOUNT_REQUIRED");
                const r=await fetch("/api/v1/account/automation/alerts",{method:"POST",headers:{"Content-Type":"application/json","X-MafiKO-Client":"1","X-MafiKO-Account-CSRF":s.csrf},body:JSON.stringify({asOf}),credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000)});
                const data=await r.json();if(!r.ok||data.apiVersion!==1||!Array.isArray(data.report?.alerts))throw Error("UNAVAILABLE");result=data.report;rev=data.revision;
            }else{db=await openDatabase();result=deriveFinancialAlerts(await createBackup(db),asOf);}
            if(version!==generation||key!==owner()||document.hidden)return;
            report=result;revision=rev;draw();
        }catch{if(version===generation){status.dataset.state="error";status.textContent=say("Không đọc được sổ đã chọn. Kiểm tra phiên và toàn vẹn dữ liệu; không chuyển sang sổ khác.","Could not read selected ledger. Check session and data integrity; no fallback.");}}
        finally{db?.close();if(version===generation)refresh.disabled=false;}
    };
    document.addEventListener("visibilitychange",()=>{if(document.hidden)clear();});window.addEventListener("pagehide",reset);
    return {reset};
}
