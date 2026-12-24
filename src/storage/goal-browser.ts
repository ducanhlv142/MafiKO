import { ask } from "../presentation/shared/ask.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import type { FinancialGoal } from "../domain/finance/goal";
import type { FinanceBackup } from "./backup";
import { goalProgress } from "../domain/finance/goal.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { isValidCurrency, listSupportedCurrencies } from "../domain/finance/currency.js";
import { minorToDecimalString } from "../domain/finance/money.js";
import { parseMoneyInput } from "../presentation/shared/money-input.js";
import { formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import { FinanceService } from "../application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../infrastructure/indexeddb/finance-repository.js";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = el<HTMLFormElement>("goal-form"), fields = el<HTMLFieldSetElement>("fields");
const status = el("status"), refreshButton = el<HTMLButtonElement>("refresh");
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
const value = (name: string) => field(name).value;
const put = (name: string, v: string) => { field(name).value = v; };
const today = () => { const d = new Date(); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); };
const labels = { active:uiText("Đang thực hiện","In progress"), completed:uiText("Đạt mục tiêu","Goal reached"), overdue:uiText("Quá hạn","Overdue") };
let db: IDBDatabase, finance: FinanceService, snapshot: FinanceBackup;
let editing: FinancialGoal | undefined, busy = false;

function sources() {
    return value("sourceKind") === "account" ? snapshot.accounts.filter(a => a.kind !== "credit_card") : snapshot.savingsPlans;
}
function syncSource(selected?: string) {
    const manual = value("sourceKind") === "manual";
    el("source-label").hidden = manual; el("manual-label").hidden = !manual;
    field("sourceId").disabled = manual; field("sourceId").required = !manual;
    field("saved").disabled = !manual; field("saved").required = manual;
    field("currency").disabled = !manual;
    const select = field("sourceId") as HTMLSelectElement;
    select.replaceChildren(new Option(uiText("Chọn nguồn","Select source"), ""));
    if (!manual) {
        for (const s of sources()) {
            if (snapshot.goals.some(g => g.id !== editing?.id && g.sourceKind === value("sourceKind") && g.sourceId === s.id)) continue;
            select.add(new Option(s.name+" · "+s.currency,s.id));
        }
        if (selected) select.value = selected;
        syncCurrency();
    }
}
function syncCurrency() {
    const source = sources().find(s => s.id === value("sourceId"));
    if (source && value("sourceKind") !== "manual") put("currency",source.currency);
}
function reset() {
    editing = undefined; form.reset();
    el("form-title").textContent = uiText("Tạo mục tiêu","Create goal");
    syncSource();
}
function edit(goal: FinancialGoal) {
    editing = goal;
    put("name",goal.name); put("sourceKind",goal.sourceKind); put("currency",goal.currency);
    syncSource(goal.sourceId);
    put("target",minorToDecimalString(goal.targetMinor,goal.currency));
    put("saved",minorToDecimalString(goal.manualMinor,goal.currency));
    put("deadline",goal.deadline ?? ""); put("note",goal.note);
    el("form-title").textContent = uiText("Chỉnh sửa mục tiêu","Edit goal"); field("name").focus();
}
function append(parent: HTMLElement, tag: string, text: string) {
    const node = document.createElement(tag); node.textContent = text; parent.append(node); return node;
}
function button(parent: HTMLElement, label: string, callback: () => void) {
    const b = document.createElement("button"); b.type="button"; b.textContent=label; b.onclick=()=>{if(!busy)callback();}; parent.append(b," ");
}
function render() {
    const overview = buildFinanceOverview(snapshot);
    const cards = el("goals"); cards.replaceChildren();
    let completed = 0, count = 0;
    for (const g of snapshot.goals) {
        const p = goalProgress(g,overview,today());
        if (p.status === "completed") completed++;
        if (el<HTMLSelectElement>("filter").value !== "all" && el<HTMLSelectElement>("filter").value !== p.status) continue;
        count++;
        const card = document.createElement("article"); card.className="goal"; cards.append(card);
        const money = (n:number) => formatDisplayMoney(n,g.currency);
        append(card,"h3",g.name); append(card,"p",labels[p.status]+" · "+p.percent.toFixed(1)+"%");
        const progress = document.createElement("progress"); progress.max=100; progress.value=p.percent; progress.setAttribute("aria-label",g.name); card.append(progress);
        append(card,"p",money(p.savedMinor)+" / "+money(g.targetMinor));
        append(card,"p",uiText("Còn thiếu: ","Remaining: ")+money(p.remainingMinor));
        const source = g.sourceKind === "manual" ? uiText("Thủ công","Manual") : (g.sourceKind === "account" ? snapshot.accounts : snapshot.savingsPlans).find(s=>s.id===g.sourceId)?.name ?? "—";
        append(card,"p",uiText("Nguồn: ","Source: ")+source+uiText(" · Hạn: "," · Deadline: ")+(g.deadline ?? uiText("Không đặt","Not set")));
        if(g.note)append(card,"p",g.note);
        button(card,uiText("Sửa / cập nhật","Edit / update"),()=>edit(g));
        button(card,uiText("Xóa","Delete"),async ()=>{if(await ask({title:uiText("Xóa mục tiêu này?","Delete this goal?"),action:uiText("Xóa mục tiêu","Delete goal"),text:uiText("Số dư tài khoản không thay đổi.","Account balances do not change."),danger:true}))void write(()=>finance.deleteGoal(g));});
    }
    el("summary").textContent = completed+"/"+snapshot.goals.length+uiText(" mục tiêu đạt · "," goals reached · ")+count+uiText(" đang hiển thị"," shown");
    if(!count)append(cards,"p",uiText("Không có mục tiêu.","No goals."));
}
function setBusy(b:boolean){busy=b;fields.disabled=b;refreshButton.disabled=b;}
async function refresh(){snapshot=await createBackup(db);reset();render();}
async function write(operation:()=>Promise<void>){
    if(busy)return;setBusy(true);
    try{await operation();try{await refresh();status.textContent=uiText("Đã lưu.","Saved.");}catch{status.textContent=uiText("Đã lưu. Hãy tải lại để cập nhật.","Saved. Refresh to update.");}}
    catch(error){status.textContent=localizedError(error);}finally{setBusy(false);}
}
form.onsubmit=e=>{
    e.preventDefault();if(busy)return;
    try{
        const currency=value("currency");if(!isValidCurrency(currency))throw new Error(uiText("Tiền tệ không hợp lệ.","Invalid currency."));
        const sourceKind=value("sourceKind") as FinancialGoal["sourceKind"];
        const goal:FinancialGoal={id:editing?.id ?? crypto.randomUUID(),name:value("name").trim(),currency,
            targetMinor:parseMoneyInput(value("target"),currency),sourceKind,
            sourceId:sourceKind==="manual"?undefined:value("sourceId"),
            manualMinor:sourceKind==="manual"?parseMoneyInput(value("saved"),currency,"nonNegative"):0,
            deadline:value("deadline")||undefined,note:value("note").trim()};
        const expected=editing;void write(()=>finance.saveGoal(goal,expected));
    }catch(error){status.textContent=localizedError(error);}
};
field("sourceKind").onchange=()=>{put("target","");put("saved","0");syncSource();};
field("sourceId").onchange=()=>{put("target","");syncCurrency();};
field("currency").onchange=()=>{put("target","");put("saved","0");};
el<HTMLButtonElement>("cancel").onclick=()=>{if(!busy)reset();};
el<HTMLSelectElement>("filter").onchange=()=>{if(snapshot)render();};
refreshButton.onclick=async()=>{if(busy)return;setBusy(true);try{await refresh();status.textContent="";}catch(e){status.textContent=localizedError(e);}finally{setBusy(false);}};
async function start(){setBusy(true);try{
    const currency=field("currency") as HTMLSelectElement;
    for(const code of listSupportedCurrencies())currency.add(new Option(code,code));
    db=await openDatabase();finance=new FinanceService(new IndexedDbFinanceRepository(db));await refresh();setBusy(false);
}catch(e){status.textContent=localizedError(e);}}
void start();