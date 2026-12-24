import { walletOption } from "../presentation/wallets/wallet-option.js";
import { ask } from "../presentation/shared/ask.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import type { RecurringRule } from "../domain/finance/recurring";
import type { FinanceBackup } from "./backup";
import { dueRules, nextOccurrence } from "../domain/finance/recurring.js";
import { createCategoryCatalog } from "../domain/finance/category-catalog.js";
import { askMoney } from "../presentation/shared/ask-money.js";
import { h } from "../presentation/shared/dom.js";
import { moneyText, readMoney } from "../presentation/shared/money-entry.js";
import { moneyField } from "../presentation/shared/money-field.js";
import { cardButton, recordCard } from "../presentation/shared/record-card.js";
import { populateCategorySelect } from "../presentation/shared/category-select.js";
import { currentLanguage, displayDate, formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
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
let editing:RecurringRule|undefined,busy=false,amountCurrency:string|undefined;

function categories(selected?:string) {
    populateCategorySelect(field("category") as HTMLSelectElement,createCategoryCatalog(snapshot.categories),
        value("kind") as RecurringRule["kind"],{selectedId:selected??"",includeUncategorized:true,keepArchivedIds:editing?.categoryId?[editing.categoryId]:[]});
}
function reset() {
    editing=undefined;form.reset();
    const select=field("account") as HTMLSelectElement;
    select.replaceChildren(new Option(uiText("Chọn tài khoản","Select account"),""));
    for(const a of snapshot.accounts) select.add(walletOption(a));
    put("start",today());amountCurrency=undefined;categories();
    field("start").disabled=false;field("frequency").disabled=false;
    el("form-title").textContent=uiText("Tạo lịch","Create schedule");el("cancel").hidden=true;
}
function edit(rule:RecurringRule) {
    editing=rule;amountCurrency=rule.currency;
    put("name",rule.name);put("account",rule.accountId);put("kind",rule.kind);categories(rule.categoryId);
    put("amount",moneyText(rule.amountMinor,rule.currency,currentLanguage()));put("frequency",rule.frequency);
    put("start",rule.startDate);put("end",rule.endDate??"");put("note",rule.note);
    field("start").disabled=true;field("frequency").disabled=true;
    el("form-title").textContent=uiText("Chỉnh sửa lịch","Edit schedule");el("cancel").hidden=false;field("name").focus();
}
function about(r:RecurringRule) {
    const names=createCategoryCatalog(snapshot.categories);
    return [r.kind==="expense"?uiText("Chi","Expense"):uiText("Thu","Income"),frequencies[r.frequency],snapshot.accounts.find(a=>a.id===r.accountId)?.name??r.accountId,r.categoryId?names.getLabel(r.categoryId):uiText("Chưa phân loại","Uncategorized")].join(" · ");
}
const act=(action:()=>void)=>()=>{if(!busy)action();};
async function post(rule:RecurringRule,scheduled:string) {
    const amount=await askMoney({title:uiText(`Ghi “${rule.name}” vào sổ?`,`Post “${rule.name}”?`),label:uiText("Số tiền kỳ này","Amount this time"),currency:rule.currency,value:moneyText(rule.amountMinor,rule.currency,currentLanguage()),
        text:uiText("Sửa số tiền nếu kỳ này khác thường lệ; các kỳ sau không đổi.","Change the amount if this one differs; later occurrences stay the same."),details:[[uiText("Ngày","Date"),displayDate(scheduled)]],action:uiText("Ghi vào sổ","Post")});
    if(amount!==undefined)void write(()=>finance.resolveRecurring(rule,scheduled,"post",today(),amount),uiText(`Đã ghi ${formatDisplayMoney(amount,rule.currency)} cho ${rule.name}.`,`Posted ${formatDisplayMoney(amount,rule.currency)} for ${rule.name}.`));
}
async function skip(rule:RecurringRule,scheduled:string) {
    if(await ask({title:uiText("Bỏ qua kỳ này?","Skip this occurrence?"),action:uiText("Bỏ qua kỳ","Skip"),text:uiText("Không có giao dịch nào được ghi.","No transaction is posted."),details:[[uiText("Lịch","Schedule"),rule.name],[uiText("Ngày","Date"),displayDate(scheduled)]]}))void write(()=>finance.resolveRecurring(rule,scheduled,"skip",today()),uiText("Đã bỏ qua kỳ này.","Occurrence skipped."));
}
async function remove(rule:RecurringRule) {
    if(await ask({title:uiText("Xóa lịch định kỳ này?","Delete this schedule?"),action:uiText("Xóa lịch","Delete schedule"),text:uiText("Các giao dịch đã ghi vẫn giữ nguyên.","Transactions already posted are kept."),details:[[uiText("Lịch","Schedule"),rule.name]],danger:true}))void write(()=>finance.deleteRecurring(rule),uiText("Đã xóa lịch.","Schedule deleted."));
}
function render(){
    const date=today(),pending=dueRules(snapshot.recurringRules,date);
    el("due-summary").textContent=pending.length?uiText(`${pending.length} lịch có kỳ đến hạn. Mỗi lịch hiện kỳ sớm nhất chưa xử lý.`,`${pending.length} schedules due. Showing the earliest unresolved occurrence of each.`):"";
    el("due").replaceChildren(...pending.map(({rule,date:scheduled})=>recordCard({
        title:rule.name,about:about(rule),badge:scheduled<date?{text:uiText("Quá hạn","Overdue"),tone:"bad"}:{text:uiText("Hôm nay","Today"),tone:"warn"},
        main:{label:uiText("Kỳ ngày ","Occurrence of ")+displayDate(scheduled),value:formatDisplayMoney(rule.amountMinor,rule.currency)},note:rule.note||undefined,
        actions:[cardButton(uiText("Ghi vào sổ","Post"),act(()=>void post(rule,scheduled)),{tone:"main"}),cardButton(uiText("Bỏ qua kỳ này","Skip occurrence"),act(()=>void skip(rule,scheduled)))],
    })));
    if(!pending.length)el("due").append(h("p",{class:"muted",text:uiText("Không có kỳ đến hạn.","No due occurrences.")}));
    el("rules").replaceChildren(...snapshot.recurringRules.map(r=>{
        const next=nextOccurrence(r);
        return recordCard({
            title:r.name,about:about(r),badge:!next?{text:uiText("Đã kết thúc","Ended")}:r.paused?{text:uiText("Tạm dừng","Paused"),tone:"warn"}:{text:uiText("Đang chạy","Running"),tone:"good"},
            main:{label:uiText("Mỗi kỳ","Each time"),value:formatDisplayMoney(r.amountMinor,r.currency)},
            facts:[[uiText("Kỳ tiếp","Next"),next?displayDate(next):"—"],[uiText("Đã xử lý","Processed"),r.cursor+uiText(" kỳ"," occurrences")]],note:r.note||undefined,
            actions:[cardButton(uiText("Sửa","Edit"),act(()=>edit(r))),...(next?[cardButton(r.paused?uiText("Tiếp tục","Resume"):uiText("Tạm dừng","Pause"),act(()=>void write(()=>finance.saveRecurring({...r,paused:!r.paused},r),r.paused?uiText("Lịch chạy lại.","Schedule resumed."):uiText("Đã tạm dừng lịch.","Schedule paused."))))]:[]),cardButton(uiText("Xóa","Delete"),act(()=>void remove(r)),{tone:"danger"})],
        });
    }));
    if(!snapshot.recurringRules.length)el("rules").append(h("p",{class:"muted",text:uiText("Chưa có lịch.","No schedules.")}));
}
function setBusy(b:boolean){busy=b;fields.disabled=b;refreshButton.disabled=b;}
async function refresh(){snapshot=await createBackup(db);reset();render();}
async function write(operation:()=>Promise<void>,done=uiText("Đã lưu.","Saved.")){
    if(busy)return;setBusy(true);
    try{await operation();try{await refresh();status.textContent=done;}catch{status.textContent=uiText("Đã lưu. Hãy tải lại để cập nhật.","Saved. Refresh to update.");}}
    catch(e){status.textContent=localizedError(e);}finally{setBusy(false);}
}
form.onsubmit=e=>{
    e.preventDefault();if(busy)return;
    try{
        const a=snapshot.accounts.find(a=>a.id===value("account"));if(!a)throw new Error(uiText("Hãy chọn tài khoản.","Select an account."));
        const rule:RecurringRule={id:editing?.id??crypto.randomUUID(),name:value("name").trim(),accountId:a.id,currency:a.currency,
            kind:value("kind") as RecurringRule["kind"],amountMinor:readMoney(value("amount"),a.currency),
            categoryId:value("category")||undefined,note:value("note").trim(),frequency:value("frequency") as RecurringRule["frequency"],
            startDate:value("start"),endDate:value("end")||undefined,cursor:editing?.cursor??0,paused:editing?.paused??false};
        const expected=editing;void write(()=>finance.saveRecurring(rule,expected));
    }catch(e){status.textContent=localizedError(e);}
};
moneyField(field("amount") as HTMLInputElement,()=>snapshot?.accounts.find(a=>a.id===value("account"))?.currency);
// An amount typed before choosing the wallet is kept unless the currency really changes.
field("account").onchange=()=>{const next=snapshot.accounts.find(a=>a.id===value("account"))?.currency;if(amountCurrency&&next!==amountCurrency)put("amount","");amountCurrency=next??amountCurrency;};
field("kind").onchange=()=>categories();
el<HTMLButtonElement>("cancel").onclick=()=>{if(!busy)reset();};
refreshButton.onclick=async()=>{if(busy)return;setBusy(true);try{await refresh();status.textContent="";}catch(e){status.textContent=localizedError(e);}finally{setBusy(false);}};
window.addEventListener("focus",()=>{if(!busy&&snapshot)render();});
async function start(){setBusy(true);try{db=await openDatabase();finance=new FinanceService(new IndexedDbFinanceRepository(db));await refresh();setBusy(false);}catch(e){status.textContent=localizedError(e);}}
void start();