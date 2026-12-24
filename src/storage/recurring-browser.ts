import { walletOption } from "../presentation/wallets/wallet-option.js";
import { ask } from "../presentation/shared/ask.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import type { RecurringRule } from "../domain/finance/recurring";
import type { FinanceBackup } from "./backup";
import { dueRules, nextOccurrence } from "../domain/finance/recurring.js";
import { createCategoryCatalog } from "../domain/finance/category-catalog.js";
import { minorToDecimalString } from "../domain/finance/money.js";
import { parseMoneyInput } from "../presentation/shared/money-input.js";
import { populateCategorySelect } from "../presentation/shared/category-select.js";
import { formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import { FinanceService } from "../application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../infrastructure/indexeddb/finance-repository.js";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = el<HTMLFormElement>("rule-form"), fields = el<HTMLFieldSetElement>("fields");
const status = el("status"), refreshButton = el<HTMLButtonElement>("refresh");
const field = (name:string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
const value = (name:string) => field(name).value;
const put = (name:string,v:string) => {field(name).value=v;};
const today = () => {const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
const frequencies = {daily:uiText("Hàng ngày","Daily"),weekly:uiText("Hàng tuần","Weekly"),monthly:uiText("Hàng tháng","Monthly"),yearly:uiText("Hàng năm","Yearly")};
let db:IDBDatabase, finance:FinanceService, snapshot:FinanceBackup;
let editing:RecurringRule|undefined,busy=false;

function categories(selected?:string) {
    populateCategorySelect(field("category") as HTMLSelectElement,createCategoryCatalog(snapshot.categories),
        value("kind") as RecurringRule["kind"],{selectedId:selected??"",includeUncategorized:true,keepArchivedIds:editing?.categoryId?[editing.categoryId]:[]});
}
function reset() {
    editing=undefined;form.reset();
    const select=field("account") as HTMLSelectElement;
    select.replaceChildren(new Option(uiText("Chọn tài khoản","Select account"),""));
    for(const a of snapshot.accounts) select.add(walletOption(a));
    put("start",today());categories();
    field("start").disabled=false;field("frequency").disabled=false;
    el("form-title").textContent=uiText("Tạo lịch","Create schedule");
}
function edit(rule:RecurringRule) {
    editing=rule;
    put("name",rule.name);put("account",rule.accountId);put("kind",rule.kind);categories(rule.categoryId);
    put("amount",minorToDecimalString(rule.amountMinor,rule.currency));put("frequency",rule.frequency);
    put("start",rule.startDate);put("end",rule.endDate??"");put("note",rule.note);
    field("start").disabled=true;field("frequency").disabled=true;
    el("form-title").textContent=uiText("Chỉnh sửa lịch","Edit schedule");field("name").focus();
}
function append(parent:HTMLElement,tag:string,text:string) {
    const node=document.createElement(tag);node.textContent=text;parent.append(node);return node;
}
function button(parent:HTMLElement,label:string,callback:()=>void) {
    const b=document.createElement("button");b.type="button";b.textContent=label;
    b.onclick=()=>{if(!busy)callback();};parent.append(b," ");
}
function card(parent:HTMLElement,r:RecurringRule) {
    const item=document.createElement("article");item.className="item";parent.append(item);
    append(item,"h3",r.name);
    append(item,"p",(r.kind==="expense"?"Chi · ":"Thu · ")+formatDisplayMoney(r.amountMinor,r.currency));
    append(item,"p",(snapshot.accounts.find(a=>a.id===r.accountId)?.name??r.accountId)+" · "+frequencies[r.frequency]);
    if(r.note)append(item,"p",r.note);
    return item;
}
function render(){
    const date=today(), due=el("due"), rules=el("rules");due.replaceChildren();rules.replaceChildren();
    const pending=dueRules(snapshot.recurringRules,date);
    el("due-summary").textContent=pending.length+uiText(" lịch có kỳ đến hạn. Hiển thị kỳ chưa xử lý sớm nhất của từng lịch."," schedules due. Showing the earliest unresolved occurrence of each.");
    for(const {rule,date:scheduled} of pending){
        const item=card(due,rule);
        append(item,"p", uiText("Ngày đến hạn: ","Due date: ")+scheduled+(scheduled<date?uiText(" · Quá hạn"," · Overdue"):uiText(" · Hôm nay"," · Today")));
        button(item,uiText("Xác nhận ghi sổ","Confirm posting"),async ()=>{if(await ask({title:uiText("Ghi giao dịch của kỳ này?","Post this occurrence?"),action:uiText("Ghi vào sổ","Post"),details:[[uiText("Ngày","Date"),scheduled]]}))void write(()=>finance.resolveRecurring(rule,scheduled,"post",today()));});
        button(item,uiText("Bỏ qua kỳ này","Skip occurrence"),async ()=>{if(await ask({title:uiText("Bỏ qua kỳ này?","Skip this occurrence?"),action:uiText("Bỏ qua kỳ","Skip"),text:uiText("Không có giao dịch nào được ghi.","No transaction is posted."),details:[[uiText("Ngày","Date"),scheduled]]}))void write(()=>finance.resolveRecurring(rule,scheduled,"skip",today()));});
    }
    if(!pending.length)append(due,"p",uiText("Không có kỳ đến hạn.","No due occurrences."));
    for(const r of snapshot.recurringRules){
        const item=card(rules,r),next=nextOccurrence(r);
        append(item,"p",(!next?uiText("Đã kết thúc","Ended"):r.paused?uiText("Tạm dừng","Paused"):uiText("Đang chạy","Running"))+uiText(" · Kỳ tiếp: "," · Next: ")+(next??"—"));
        append(item,"p",uiText("Đã xử lý: ","Processed: ")+r.cursor+uiText(" kỳ"," occurrences"));
        button(item,uiText("Sửa","Edit"),()=>edit(r));
        if(next)button(item,r.paused?uiText("Tiếp tục","Resume"):uiText("Tạm dừng","Pause"),()=>void write(()=>finance.saveRecurring({...r,paused:!r.paused},r)));
        button(item,uiText("Xóa","Delete"),async ()=>{if(await ask({title:uiText("Xóa lịch định kỳ này?","Delete this schedule?"),action:uiText("Xóa lịch","Delete schedule"),text:uiText("Các giao dịch đã ghi vẫn giữ nguyên.","Transactions already posted are kept."),danger:true}))void write(()=>finance.deleteRecurring(r));});
    }
    if(!snapshot.recurringRules.length)append(rules,"p",uiText("Chưa có lịch.","No schedules."));
}
function setBusy(b:boolean){busy=b;fields.disabled=b;refreshButton.disabled=b;}
async function refresh(){snapshot=await createBackup(db);reset();render();}
async function write(operation:()=>Promise<void>){
    if(busy)return;setBusy(true);
    try{await operation();try{await refresh();status.textContent=uiText("Đã lưu.","Saved.");}catch{status.textContent=uiText("Đã lưu. Hãy tải lại để cập nhật.","Saved. Refresh to update.");}}
    catch(e){status.textContent=localizedError(e);}finally{setBusy(false);}
}
form.onsubmit=e=>{
    e.preventDefault();if(busy)return;
    try{
        const a=snapshot.accounts.find(a=>a.id===value("account"));if(!a)throw new Error(uiText("Hãy chọn tài khoản.","Select an account."));
        const rule:RecurringRule={id:editing?.id??crypto.randomUUID(),name:value("name").trim(),accountId:a.id,currency:a.currency,
            kind:value("kind") as RecurringRule["kind"],amountMinor:parseMoneyInput(value("amount"),a.currency),
            categoryId:value("category")||undefined,note:value("note").trim(),frequency:value("frequency") as RecurringRule["frequency"],
            startDate:value("start"),endDate:value("end")||undefined,cursor:editing?.cursor??0,paused:editing?.paused??false};
        const expected=editing;void write(()=>finance.saveRecurring(rule,expected));
    }catch(e){status.textContent=localizedError(e);}
};
field("account").onchange=()=>put("amount","");
field("kind").onchange=()=>categories();
el<HTMLButtonElement>("cancel").onclick=()=>{if(!busy)reset();};
refreshButton.onclick=async()=>{if(busy)return;setBusy(true);try{await refresh();status.textContent="";}catch(e){status.textContent=localizedError(e);}finally{setBusy(false);}};
window.addEventListener("focus",()=>{if(!busy&&snapshot)render();});
async function start(){setBusy(true);try{db=await openDatabase();finance=new FinanceService(new IndexedDbFinanceRepository(db));await refresh();setBusy(false);}catch(e){status.textContent=localizedError(e);}}
void start();