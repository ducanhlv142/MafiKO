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
const frequencies = {daily:"Hàng ngày",weekly:"Hàng tuần",monthly:"Hàng tháng",yearly:"Hàng năm"};
let db:IDBDatabase, finance:FinanceService, snapshot:FinanceBackup;
let editing:RecurringRule|undefined,busy=false;

function categories(selected?:string) {
    populateCategorySelect(field("category") as HTMLSelectElement,createCategoryCatalog(snapshot.categories),
        value("kind") as RecurringRule["kind"],{selectedId:selected??"",includeUncategorized:true,keepArchivedIds:editing?.categoryId?[editing.categoryId]:[]});
}
function reset() {
    editing=undefined;form.reset();
    const select=field("account") as HTMLSelectElement;
    select.replaceChildren(new Option("Chọn tài khoản",""));
    for(const a of snapshot.accounts) select.add(new Option(a.name+" · "+a.currency,a.id));
    put("start",today());categories();
    field("start").disabled=false;field("frequency").disabled=false;
    el("form-title").textContent="Tạo lịch";
}
function edit(rule:RecurringRule) {
    editing=rule;
    put("name",rule.name);put("account",rule.accountId);put("kind",rule.kind);categories(rule.categoryId);
    put("amount",minorToDecimalString(rule.amountMinor,rule.currency));put("frequency",rule.frequency);
    put("start",rule.startDate);put("end",rule.endDate??"");put("note",rule.note);
    field("start").disabled=true;field("frequency").disabled=true;
    el("form-title").textContent="Chỉnh sửa lịch";field("name").focus();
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
    el("due-summary").textContent=pending.length+" lịch có kỳ đến hạn. Hiển thị kỳ chưa xử lý sớm nhất của từng lịch.";
    for(const {rule,date:scheduled} of pending){
        const item=card(due,rule);
        append(item,"p", "Ngày đến hạn: "+scheduled+(scheduled<date?" · Quá hạn":" · Hôm nay"));
        button(item,"Xác nhận ghi sổ",()=>{if(window.confirm("Ghi giao dịch ngày "+scheduled+"?"))void write(()=>finance.resolveRecurring(rule,scheduled,"post",today()));});
        button(item,"Bỏ qua kỳ này",()=>{if(window.confirm("Bỏ qua kỳ "+scheduled+"? Không ghi giao dịch."))void write(()=>finance.resolveRecurring(rule,scheduled,"skip",today()));});
    }
    if(!pending.length)append(due,"p","Không có kỳ đến hạn.");
    for(const r of snapshot.recurringRules){
        const item=card(rules,r),next=nextOccurrence(r);
        append(item,"p",(!next?"Đã kết thúc":r.paused?"Tạm dừng":"Đang chạy")+" · Kỳ tiếp: "+(next??"—"));
        append(item,"p","Đã xử lý: "+r.cursor+" kỳ");
        button(item,"Sửa",()=>edit(r));
        if(next)button(item,r.paused?"Tiếp tục":"Tạm dừng",()=>void write(()=>finance.saveRecurring({...r,paused:!r.paused},r)));
        button(item,"Xóa",()=>{if(window.confirm("Xóa lịch? Các giao dịch đã ghi vẫn giữ nguyên."))void write(()=>finance.deleteRecurring(r));});
    }
    if(!snapshot.recurringRules.length)append(rules,"p","Chưa có lịch.");
}
function setBusy(b:boolean){busy=b;fields.disabled=b;refreshButton.disabled=b;}
async function refresh(){snapshot=await createBackup(db);reset();render();}
async function write(operation:()=>Promise<void>){
    if(busy)return;setBusy(true);
    try{await operation();try{await refresh();status.textContent="Đã lưu.";}catch{status.textContent="Đã lưu. Hãy tải lại để cập nhật.";}}
    catch(e){status.textContent=localizedError(e);}finally{setBusy(false);}
}
form.onsubmit=e=>{
    e.preventDefault();if(busy)return;
    try{
        const a=snapshot.accounts.find(a=>a.id===value("account"));if(!a)throw new Error("Hãy chọn tài khoản.");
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