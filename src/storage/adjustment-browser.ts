import { ask } from "../presentation/shared/ask.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import type { Transaction, TransactionAllocation } from "../domain/finance/transaction";
import type { FinanceBackup } from "./backup";
import { transactionAllocations, refundableAllocations } from "../domain/finance/transaction-adjustments.js";
import { createCategoryCatalog } from "../domain/finance/category-catalog.js";
import { populateCategorySelect } from "../presentation/shared/category-select.js";
import { sumMinor } from "../domain/finance/money.js";
import { moneyText, readMoney } from "../presentation/shared/money-entry.js";
import { moneyField } from "../presentation/shared/money-field.js";
import { searchable } from "../presentation/ledger/history-rows.js";
import { currentLanguage, displayDate, formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import { FinanceService } from "../application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../infrastructure/indexeddb/finance-repository.js";
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const selection=el<HTMLSelectElement>("original"),split=el<HTMLFormElement>("split-form"),refund=el<HTMLFormElement>("refund-form");
const splitFields=el<HTMLFieldSetElement>("split-fields"),refundFields=el<HTMLFieldSetElement>("refund-fields");
const find=el<HTMLInputElement>("original-search");
const status=el("status"),parts=el("parts"),refreshButton=el<HTMLButtonElement>("refresh");
const category=refund.elements.namedItem("category") as HTMLSelectElement;
const amount=refund.elements.namedItem("amount") as HTMLInputElement;
const date=refund.elements.namedItem("date") as HTMLInputElement;
const note=refund.elements.namedItem("note") as HTMLInputElement;
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
let db:IDBDatabase,finance:FinanceService,snapshot:FinanceBackup,busy=false;
let remaining:TransactionAllocation[]=[];
let selected=(()=>{try{return decodeURIComponent(location.hash.slice(1));}catch{return "";}})();
function current(){const t=snapshot.transactions.find(t=>t.id===selection.value&&!t.refundOfId);if(!t)throw new Error(uiText("Chọn giao dịch gốc.","Select original transaction."));return t;}
function accountOf(t:Transaction){const a=snapshot.accounts.find(a=>a.id===t.accountId);if(!a)throw new Error(uiText("Thiếu tài khoản.","Missing account."));return a;}
function addPart(part?:TransactionAllocation){
    const t=current(),a=accountOf(t),row=document.createElement("div");row.className="part";
    const select=document.createElement("select");select.setAttribute("aria-label",uiText("Danh mục","Category"));
    populateCategorySelect(select,createCategoryCatalog(snapshot.categories),t.kind,{includeUncategorized:true,selectedId:part?.categoryId??"",keepArchivedIds:part?.categoryId?[part.categoryId]:[]});
    const input=document.createElement("input");input.inputMode="decimal";input.required=true;input.setAttribute("aria-label",uiText("Số tiền","Amount"));input.value=part?moneyText(part.amountMinor,a.currency,currentLanguage()):"";
    const remove=document.createElement("button");remove.type="button";remove.textContent=uiText("Bỏ","Remove");remove.onclick=()=>{if(!busy){row.remove();showLeft();}};
    row.append(select,input,remove);parts.append(row);moneyField(input,()=>a.currency);input.addEventListener("input",showLeft);showLeft();
}
/** Says how much still has to be assigned, so nobody has to add the lines up. */
function showLeft(){
    const t=snapshot?.transactions.find(t=>t.id===selection.value&&!t.refundOfId),left=el("split-left");if(!t){left.textContent="";return;}
    const currency=accountOf(t).currency;let total=0;
    for(const input of parts.querySelectorAll("input")){try{total+=input.value.trim()?readMoney(input.value,currency):0;}catch{left.textContent="";return;}}
    const rest=t.amountMinor-total;
    left.textContent=rest===0?uiText("Đã chia đủ.","Fully assigned."):rest>0?uiText("Còn phải chia: ","Still to assign: ")+formatDisplayMoney(rest,currency):uiText("Chia dư: ","Too much by: ")+formatDisplayMoney(-rest,currency);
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
    if(!t){el("summary").textContent=uiText("Chưa có giao dịch.","No transactions.");setFields();return;}
    const a=accountOf(t),money=(n:number)=>formatDisplayMoney(n,a.currency);
    const catalog=createCategoryCatalog(snapshot.categories);
    const label=(id?:string)=>id?catalog.getLabel(id):uiText("Chưa phân loại","Uncategorized");
    const refunds=snapshot.transactions.filter(r=>r.refundOfId===t.id);
    el("summary").textContent=(t.kind==="expense"?uiText("Chi","Expense"):uiText("Thu","Income"))+" · "+money(t.amountMinor)+" · "+a.name+(refunds.length?uiText(" · Đã hoàn: "," · Refunded: ")+money(sumMinor(refunds.map(r=>r.amountMinor)))+uiText("; xóa hoàn tiền trước khi sửa phân bổ.","; delete refunds before editing allocations."):"");
    for(const p of transactionAllocations(t))addPart(p);
    remaining=refundableAllocations(t,snapshot.transactions);
    for(const [i,p] of remaining.entries())category.add(new Option(label(p.categoryId)+uiText(" · còn "," · remaining ")+money(p.amountMinor),String(i)));
    date.min=t.date;date.max=today();date.value=today();note.value="";
    amount.value=remaining.length?moneyText(remaining[0].amountMinor,a.currency,currentLanguage()):"";
    for(const r of refunds){
        const line=document.createElement("p");line.textContent=displayDate(r.date)+" · "+money(r.amountMinor)+" · "+label(r.categoryId)+" · "+r.note+" ";
        const button=document.createElement("button");button.type="button";button.textContent=uiText("Xóa khoản hoàn","Delete refund");
        button.onclick=async ()=>{if(!busy&&await ask({title:uiText("Xóa khoản hoàn tiền?","Delete this refund?"),action:uiText("Xóa khoản hoàn","Delete refund"),text:uiText("Chi phí sẽ tăng lại đúng số đã hoàn.","The expense goes back up by the refunded amount."),danger:true}))void write(()=>finance.deleteTransaction(r));};
        line.append(button);el("refunds").append(line);
    }
    if(!refunds.length)el("refunds").textContent=uiText("Chưa có hoàn tiền.","No refunds.");
    setFields();
}
async function refresh(){
    snapshot=await createBackup(db);
    const names=createCategoryCatalog(snapshot.categories);
    choices=snapshot.transactions.filter(t=>!t.refundOfId).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id)).map(t=>{const a=accountOf(t);return {id:t.id,text:[displayDate(t.date),formatDisplayMoney(t.amountMinor,a.currency),t.note||(t.categoryId?names.getLabel(t.categoryId):""),a.name].filter(Boolean).join(" · ")};});
    fillChoices();
}
let choices:{id:string;text:string}[]=[];
function fillChoices(){
    const words=searchable(find.value).split(/\s+/).filter(Boolean),shown=choices.filter(c=>words.every(w=>searchable(c.text).includes(w)));
    selection.replaceChildren(...shown.map(c=>new Option(c.text,c.id)));
    if(shown.some(c=>c.id===selected))selection.value=selected;
    selected=selection.value||selected;render();
}
async function write(op:()=>Promise<void>){
    if(busy)return;busy=true;setFields();
    try{await op();try{await refresh();status.textContent=uiText("Đã lưu.","Saved.");}catch{status.textContent=uiText("Đã lưu. Hãy tải lại.","Saved. Please refresh.");}}
    catch(e){status.textContent=localizedError(e);}finally{busy=false;setFields();}
}
selection.onchange=()=>{selected=selection.value;render();};
el<HTMLButtonElement>("add-part").onclick=()=>{
    if(busy||parts.children.length>=100)return;
    // A new line starts with whatever is still unassigned.
    const t=current(),currency=accountOf(t).currency;let rest=t.amountMinor;
    try{for(const input of parts.querySelectorAll("input"))rest-=input.value.trim()?readMoney(input.value,currency):0;}catch{rest=0;}
    addPart();const input=parts.lastElementChild!.querySelector("input")!;if(rest>0)input.value=moneyText(rest,currency,currentLanguage());showLeft();input.focus();
};
find.oninput=()=>{if(snapshot&&!busy)fillChoices();};
moneyField(amount,()=>{const t=snapshot?.transactions.find(t=>t.id===selection.value);return t&&accountOf(t).currency;});
category.onchange=()=>{const p=remaining[Number(category.value)];if(p)amount.value=moneyText(p.amountMinor,accountOf(current()).currency,currentLanguage());};
split.onsubmit=e=>{
    e.preventDefault();if(busy)return;
    try{
        const t=current(),currency=accountOf(t).currency;
        const allocations=Array.from(parts.children,row=>({categoryId:row.querySelector("select")!.value||undefined,amountMinor:readMoney(row.querySelector("input")!.value,currency)}));
        if(!allocations.length||sumMinor(allocations.map(p=>p.amountMinor))!==t.amountMinor)throw new Error(uiText("Tổng phân bổ phải bằng số tiền gốc.","Allocations must total the original amount."));
        const single=allocations.length===1;
        void write(()=>finance.splitTransaction(t,single?[]:allocations,single?allocations[0].categoryId:undefined));
    }catch(e){status.textContent=localizedError(e);}
};
refund.onsubmit=async e=>{
    e.preventDefault();if(busy)return;
    try{
        const t=current(),p=remaining[Number(category.value)],currency=accountOf(t).currency;
        if(!p)throw new Error(uiText("Không còn khoản có thể hoàn.","Nothing remains refundable."));
        const amountMinor=readMoney(amount.value,currency);
        if(amountMinor>p.amountMinor)throw new Error(uiText("Vượt số tiền còn được hoàn.","Exceeds remaining refundable amount."));
        const entry:Transaction={id:crypto.randomUUID(),refundOfId:t.id,accountId:t.accountId,kind:"expense",amountMinor,date:date.value,note:note.value.trim(),categoryId:p.categoryId};
        if(await ask({title:uiText("Ghi nhận khoản hoàn tiền?","Record this refund?"),action:uiText("Ghi nhận","Record"),text:uiText("Chỉ ghi khi tiền đã thực sự về tài khoản gốc.","Record it only when the money is back in the original account.")}))void write(()=>finance.refundTransaction(t,entry,today()));
    }catch(e){status.textContent=localizedError(e);}
};
refreshButton.onclick=async()=>{if(busy||!db)return;busy=true;setFields();try{await refresh();status.textContent="";}catch(e){status.textContent=localizedError(e);}finally{busy=false;setFields();}};
async function start(){busy=true;try{db=await openDatabase();finance=new FinanceService(new IndexedDbFinanceRepository(db));await refresh();busy=false;setFields();}catch(e){status.textContent=localizedError(e);}}
void start();