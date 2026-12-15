import type { Transaction, TransactionAllocation } from "../domain/finance/transaction";
import type { FinanceBackup } from "./backup";
import { transactionAllocations, refundableAllocations } from "../domain/finance/transaction-adjustments.js";
import { createCategoryCatalog } from "../domain/finance/category-catalog.js";
import { populateCategorySelect } from "../presentation/shared/category-select.js";
import { minorToDecimalString, sumMinor } from "../domain/finance/money.js";
import { parseMoneyInput } from "../presentation/shared/money-input.js";
import { formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import { FinanceService } from "../application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../infrastructure/indexeddb/finance-repository.js";
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const selection=el<HTMLSelectElement>("original"),split=el<HTMLFormElement>("split-form"),refund=el<HTMLFormElement>("refund-form");
const splitFields=el<HTMLFieldSetElement>("split-fields"),refundFields=el<HTMLFieldSetElement>("refund-fields");
const status=el("status"),parts=el("parts"),refreshButton=el<HTMLButtonElement>("refresh");
const category=refund.elements.namedItem("category") as HTMLSelectElement;
const amount=refund.elements.namedItem("amount") as HTMLInputElement;
const date=refund.elements.namedItem("date") as HTMLInputElement;
const note=refund.elements.namedItem("note") as HTMLInputElement;
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
let db:IDBDatabase,finance:FinanceService,snapshot:FinanceBackup,busy=false;
let remaining:TransactionAllocation[]=[];
let selected=(()=>{try{return decodeURIComponent(location.hash.slice(1));}catch{return "";}})();
function current(){const t=snapshot.transactions.find(t=>t.id===selection.value&&!t.refundOfId);if(!t)throw new Error("Chọn giao dịch gốc.");return t;}
function accountOf(t:Transaction){const a=snapshot.accounts.find(a=>a.id===t.accountId);if(!a)throw new Error("Thiếu tài khoản.");return a;}
function addPart(part?:TransactionAllocation){
    const t=current(),a=accountOf(t),row=document.createElement("div");row.className="part";
    const select=document.createElement("select");select.setAttribute("aria-label","Danh mục");
    populateCategorySelect(select,createCategoryCatalog(snapshot.categories),t.kind,{includeUncategorized:true,selectedId:part?.categoryId??"",keepArchivedIds:part?.categoryId?[part.categoryId]:[]});
    const input=document.createElement("input");input.inputMode="decimal";input.required=true;input.setAttribute("aria-label","Số tiền");input.value=part?minorToDecimalString(part.amountMinor,a.currency):"";
    const remove=document.createElement("button");remove.type="button";remove.textContent="Bỏ";remove.onclick=()=>{if(!busy)row.remove();};
    row.append(select,input,remove);parts.append(row);
}
function setFields(){
    const t=snapshot?.transactions.find(t=>t.id===selection.value&&!t.refundOfId);
    const hasRefund=!!t&&snapshot.transactions.some(r=>r.refundOfId===t.id);
    splitFields.disabled=busy||!t||hasRefund;refundFields.disabled=busy||!t||t.kind!=="expense"||!remaining.length;
    refreshButton.disabled=busy;selection.disabled=busy;
}
function render(){
    parts.replaceChildren();el("refunds").replaceChildren();category.replaceChildren();remaining=[];
    const t=snapshot.transactions.find(t=>t.id===selection.value&&!t.refundOfId);
    if(!t){el("summary").textContent="Chưa có giao dịch.";setFields();return;}
    const a=accountOf(t),money=(n:number)=>formatDisplayMoney(n,a.currency);
    const catalog=createCategoryCatalog(snapshot.categories);
    const label=(id?:string)=>id?catalog.getLabel(id):"Chưa phân loại";
    const refunds=snapshot.transactions.filter(r=>r.refundOfId===t.id);
    el("summary").textContent=(t.kind==="expense"?"Chi":"Thu")+" · "+money(t.amountMinor)+" · "+a.name+(refunds.length?" · Đã hoàn: "+money(sumMinor(refunds.map(r=>r.amountMinor)))+"; xóa hoàn tiền trước khi sửa phân bổ.":"");
    for(const p of transactionAllocations(t))addPart(p);
    remaining=refundableAllocations(t,snapshot.transactions);
    for(const [i,p] of remaining.entries())category.add(new Option(label(p.categoryId)+" · còn "+money(p.amountMinor),String(i)));
    date.min=t.date;date.max=today();date.value=today();note.value="";
    amount.value=remaining.length?minorToDecimalString(remaining[0].amountMinor,a.currency):"";
    for(const r of refunds){
        const line=document.createElement("p");line.textContent=r.date+" · "+money(r.amountMinor)+" · "+label(r.categoryId)+" · "+r.note+" ";
        const button=document.createElement("button");button.type="button";button.textContent="Xóa khoản hoàn";
        button.onclick=()=>{if(!busy&&window.confirm("Xóa khoản hoàn? Chi phí sẽ tăng lại."))void write(()=>finance.deleteTransaction(r));};
        line.append(button);el("refunds").append(line);
    }
    if(!refunds.length)el("refunds").textContent="Chưa có hoàn tiền.";
    setFields();
}
async function refresh(){
    snapshot=await createBackup(db);selection.replaceChildren();
    const originals=snapshot.transactions.filter(t=>!t.refundOfId).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
    for(const t of originals){const a=accountOf(t);selection.add(new Option(t.date+" · "+formatDisplayMoney(t.amountMinor,a.currency)+" · "+t.note+" · "+a.name,t.id));}
    if(originals.some(t=>t.id===selected))selection.value=selected;
    selected=selection.value;render();
}
async function write(op:()=>Promise<void>){
    if(busy)return;busy=true;setFields();
    try{await op();try{await refresh();status.textContent="Đã lưu.";}catch{status.textContent="Đã lưu. Hãy tải lại.";}}
    catch(e){status.textContent=localizedError(e);}finally{busy=false;setFields();}
}
selection.onchange=()=>{selected=selection.value;render();};
el<HTMLButtonElement>("add-part").onclick=()=>{if(!busy&&parts.children.length<100)addPart();};
category.onchange=()=>{const p=remaining[Number(category.value)];if(p)amount.value=minorToDecimalString(p.amountMinor,accountOf(current()).currency);};
split.onsubmit=e=>{
    e.preventDefault();if(busy)return;
    try{
        const t=current(),currency=accountOf(t).currency;
        const allocations=Array.from(parts.children,row=>({categoryId:row.querySelector("select")!.value||undefined,amountMinor:parseMoneyInput(row.querySelector("input")!.value,currency)}));
        if(!allocations.length||sumMinor(allocations.map(p=>p.amountMinor))!==t.amountMinor)throw new Error("Tổng phân bổ phải bằng số tiền gốc.");
        const single=allocations.length===1;
        void write(()=>finance.splitTransaction(t,single?[]:allocations,single?allocations[0].categoryId:undefined));
    }catch(e){status.textContent=localizedError(e);}
};
refund.onsubmit=e=>{
    e.preventDefault();if(busy)return;
    try{
        const t=current(),p=remaining[Number(category.value)],currency=accountOf(t).currency;
        if(!p)throw new Error("Không còn khoản có thể hoàn.");
        const amountMinor=parseMoneyInput(amount.value,currency);
        if(amountMinor>p.amountMinor)throw new Error("Vượt số tiền còn được hoàn.");
        const entry:Transaction={id:crypto.randomUUID(),refundOfId:t.id,accountId:t.accountId,kind:"expense",amountMinor,date:date.value,note:note.value.trim(),categoryId:p.categoryId};
        if(window.confirm("Ghi nhận tiền thực tế đã hoàn về tài khoản gốc?"))void write(()=>finance.refundTransaction(t,entry,today()));
    }catch(e){status.textContent=localizedError(e);}
};
refreshButton.onclick=async()=>{if(busy||!db)return;busy=true;setFields();try{await refresh();status.textContent="";}catch(e){status.textContent=localizedError(e);}finally{busy=false;setFields();}};
async function start(){busy=true;try{db=await openDatabase();finance=new FinanceService(new IndexedDbFinanceRepository(db));await refresh();busy=false;setFields();}catch(e){status.textContent=localizedError(e);}}
void start();