import type {FinanceBackup} from "../../storage/backup";
import {BACKUP_STORES} from "../../storage/backup.js";
import {buildFinanceOverview} from "../../domain/finance/finance-overview.js";
import {formatMoney} from "../../domain/finance/money.js";
import {inspectFinanceIntegrity} from "../../storage/integrity.js";
import {nextOccurrence} from "../../domain/finance/recurring.js";
import {protectBackup} from "../../storage/protected-backup.js";
import type {CurrencyCode} from "../../domain/finance/currency";

export function mountSharedWorkspaceView(parent:HTMLElement,language:"vi"|"en",page:string){
    const en=language==="en",say=(vi:string,eng:string)=>en?eng:vi;
    const root=document.createElement("section");root.id="shared-workspace-view";root.hidden=true;
    const title=document.createElement("h3");title.textContent=say("Dữ liệu của tài khoản","Account ledger data");
    const help=document.createElement("p");help.textContent=say("Các bảng chỉ đọc lấy từ cùng snapshot SQLite. Chỉ các lệnh được hỗ trợ ở trình sửa sổ và nghiệp vụ của trang này mới được ghi.","Read-only tables use the same SQLite snapshot. Only supported commands in the editors can write.");
    const list=document.createElement("div");list.id="shared-workspace-records";
    const form=document.createElement("form");form.id="shared-backup-form";
    const password=document.createElement("input"),confirm=document.createElement("input");
    for(const [el,id,label] of [[password,"shared-backup-password",say("Mật khẩu backup (ít nhất 12 ký tự)","Backup password (at least 12 characters)")],[confirm,"shared-backup-confirm",say("Nhập lại mật khẩu","Confirm password")]] as const){
        const wrap=document.createElement("label");wrap.textContent=label;el.id=id;el.type="password";el.required=true;el.minLength=12;el.maxLength=256;el.setAttribute("autocomplete","new-password");wrap.append(el);form.append(wrap);
    }
    const download=document.createElement("button");download.type="submit";download.id="shared-backup-export";download.textContent=say("Xuất backup mã hóa sổ SQLite","Export encrypted SQLite backup");form.append(download);
    const status=document.createElement("p");status.id="shared-backup-status";status.setAttribute("role","status");
    let snapshot:FinanceBackup|undefined,generation=0,working=false;
    function clear(){generation++;snapshot=undefined;root.hidden=true;list.replaceChildren();password.value=confirm.value="";status.textContent="";}
    function render(backup:FinanceBackup){
        clear();snapshot=backup;root.hidden=false;
        const overview=buildFinanceOverview(backup);
        const money=(n:number,c:CurrencyCode)=>formatMoney(n,c,en?"en-US":"vi-VN");
        const acc=new Map(backup.accounts.map(a=>[a.id,a]));
        const name=(id:string)=>acc.get(id)?.name??id;
        const cat=(id?:string)=>backup.categories.find(c=>c.id===id)?.name??say("Không phân loại","Uncategorized");
        function table(heading:string,headers:string[],rows:string[][]){
            const section=document.createElement("section"),h=document.createElement("h4");h.textContent=heading+" ("+rows.length+")";section.append(h);
            if(!rows.length){const empty=document.createElement("p");empty.textContent=say("Chưa có dữ liệu","No records");section.append(empty);}
            else{
                const wrap=document.createElement("div");wrap.className="table-scroll";
                const t=document.createElement("table"),thead=t.createTHead(),header=thead.insertRow();
                for(const label of headers){const th=document.createElement("th");th.scope="col";th.textContent=label;header.append(th);}
                const body=t.createTBody();
                for(const row of rows.slice(0,200)){const tr=body.insertRow();for(const value of row)tr.insertCell().textContent=value;}
                wrap.append(t);section.append(wrap);
                if(rows.length>200){const note=document.createElement("p");note.textContent=say("Hiển thị 200 bản ghi đầu. Backup gồm tất cả bản ghi.","Showing first 200 records. Backup contains all records.");section.append(note);}
            }list.append(section);
        }
        const H=(vi:string,eng:string)=>say(vi,eng);
        if(page==="index.html"||page==="account-demo.html"){
            table(H("Tài sản và nghĩa vụ","Assets and liabilities"),[H("Tiền tệ","Currency"),H("Tài sản","Assets"),H("Nợ","Liabilities"),H("Tài sản ròng","Net worth")],overview.currencyTotals.map(t=>[t.currency,money(t.assetsMinor,t.currency),money(t.liabilitiesMinor,t.currency),money(t.netWorthMinor,t.currency)]));
            table(H("Vị thế tài khoản","Account positions"),[H("Tên","Name"),H("Loại","Kind"),H("Số dư","Balance")],overview.positions.filter(p=>p.kind==="account").map(p=>[p.record.name,p.record.kind,money(p.balanceMinor,p.currency)]));
        }
        if(page==="transactions.html"||page==="adjustments.html"){
            const records=page==="adjustments.html"?backup.transactions.filter(t=>t.refundOfId!==undefined||t.allocations!==undefined):backup.transactions;
            table(H("Giao dịch","Transactions"),[H("Ngày","Date"),H("Tài khoản","Account"),H("Loại","Kind"),H("Số tiền","Amount"),H("Danh mục","Category"),H("Ghi chú","Note")],records.map(t=>[t.date,name(t.accountId),t.refundOfId?H("Hoàn tiền","Refund"):t.kind,money(t.amountMinor,acc.get(t.accountId)!.currency),t.allocations?t.allocations.map(a=>cat(a.categoryId)).join(", "):cat(t.categoryId),t.note]));
            if(page==="transactions.html")table(H("Chuyển tiền","Transfers"),[H("Ngày","Date"),H("Từ","From"),H("Đến","To"),H("Số tiền","Amount"),H("Ghi chú","Note")],backup.transfers.map(t=>[t.date,name(t.fromAccountId),name(t.toAccountId),money(t.amountMinor,t.currency),t.note]));
        }
        if(page==="budgets.html")table(H("Ngân sách","Budgets"),[H("Tháng","Month"),H("Danh mục","Category"),H("Hạn mức","Limit")],backup.budgets.map(b=>[b.month,cat(b.categoryId),money(b.limitMinor,b.currency)]));
        if(page==="loans.html"){
            table(H("Khoản vay","Loans"),[H("Đối tác","Counterparty"),H("Hướng","Direction"),H("Gốc","Principal"),H("Vị thế ròng","Net position")],backup.loans.map(l=>[l.counterparty,l.direction,money(l.principalMinor,l.currency),money(overview.positions.find(p=>p.kind==="loan"&&p.record.id===l.id)!.netMinor,l.currency)]));
            table(H("Thanh toán","Payments"),[H("Ngày","Date"),H("Đối tác","Counterparty"),H("Gốc","Principal"),H("Lãi","Interest"),H("Phí","Fee")],backup.loanPayments.map(p=>{const l=backup.loans.find(l=>l.id===p.loanId)!;return [p.date,l.counterparty,money(p.principalMinor,l.currency),money(p.interestMinor,l.currency),money(p.feeMinor,l.currency)];}));
        }
        if(page==="savings.html"){
            table(H("Sổ tiết kiệm","Savings"),[H("Tên","Name"),H("Loại","Kind"),H("Số dư","Balance")],backup.savingsPlans.map(p=>[p.name,p.kind,money(overview.positions.find(x=>x.kind==="savings"&&x.record.id===p.id)!.balanceMinor,p.currency)]));
            table(H("Biến động","Movements"),[H("Ngày","Date"),H("Sổ","Plan"),H("Loại","Kind"),H("Số tiền","Amount")],backup.savingsMovements.map(m=>{const p=backup.savingsPlans.find(p=>p.id===m.savingsId)!;return [m.date,p.name,m.kind,money(m.amountMinor,p.currency)];}));
        }
        if(page==="goals.html")table(H("Mục tiêu","Goals"),[H("Tên","Name"),H("Mục tiêu","Target"),H("Nguồn","Source"),H("Hạn","Deadline")],backup.goals.map(g=>[g.name,money(g.targetMinor,g.currency),g.sourceKind,g.deadline??"—"]));
        if(page==="recurring.html")table(H("Định kỳ","Recurring rules"),[H("Tên","Name"),H("Số tiền","Amount"),H("Tần suất","Frequency"),H("Kỳ tiếp","Next"),H("Tạm dừng","Paused")],backup.recurringRules.map(r=>[r.name,money(r.amountMinor,r.currency),r.frequency,nextOccurrence(r)??"—",r.paused?H("Có","Yes"):H("Không","No")]));
        if(page==="categories.html")table(H("Danh mục","Categories"),[H("Tên","Name"),H("Loại","Kind"),H("Ngừng dùng","Archived")],backup.categories.map(c=>[c.name,c.kind,c.archived?H("Có","Yes"):H("Không","No")]));
        if(page==="history.html")table(H("Lịch sử","History"),[H("Thời điểm","Time"),H("Kho","Store"),H("Thao tác","Operation"),H("ID bản ghi","Record ID")],[...backup.recordHistory].sort((a,b)=>b.sequence-a.sequence).map(h=>[h.at,h.store,h.operation,h.recordId]));
        if(page==="integrity.html"){
            const result=document.createElement("p");result.textContent=inspectFinanceIntegrity(backup).ok?H("Kiểm tra toàn vẹn: PASS","Integrity check: PASS"):H("Kiểm tra toàn vẹn: FAIL","Integrity check: FAIL");list.append(result);
            table(H("Số bản ghi","Record counts"),[H("Kho dữ liệu","Store"),H("Số lượng","Count")],BACKUP_STORES.map(s=>[s,String(backup[s].length)]));
        }
    }
    form.onsubmit=async event=>{
        event.preventDefault();if(!snapshot||working||!form.reportValidity())return;
        const secret=password.value,other=confirm.value;password.value=confirm.value="";
        if(secret!==other){status.textContent=say("Mật khẩu không khớp.","Passwords do not match.");return;}
        const version=generation,source=snapshot;working=true;download.disabled=true;
        try{
            const encrypted=await protectBackup(JSON.stringify(source),secret);
            if(version!==generation||snapshot!==source||document.hidden)return;
            const url=URL.createObjectURL(new Blob([encrypted],{type:"application/json"})),link=document.createElement("a");
            link.href=url;link.download="mafiko-sqlite-protected-"+new Date().toISOString().replace(/[:.]/g,"-")+".json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
            status.textContent=say("Đã tạo bản sao mã hóa. Kiểm tra file tải xuống và giữ mật khẩu.","Encrypted backup generated. Check the download and retain the password.");
        }catch{if(version===generation)status.textContent=say("Không tạo được bản sao mã hóa.","Could not create encrypted backup.");}
        finally{working=false;download.disabled=false;}
    };
    root.append(title,help,list,form,status);parent.append(root);return {clear,render};
}
