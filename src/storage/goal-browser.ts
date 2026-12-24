import { ask } from "../presentation/shared/ask.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import type { FinancialGoal } from "../domain/finance/goal";
import type { FinanceBackup } from "./backup";
import { goalProgress } from "../domain/finance/goal.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { isValidCurrency, listSupportedCurrencies } from "../domain/finance/currency.js";
import { safeAddMinor } from "../domain/finance/money.js";
import { askMoney } from "../presentation/shared/ask-money.js";
import { h } from "../presentation/shared/dom.js";
import { moneyText, readMoney } from "../presentation/shared/money-entry.js";
import { moneyField } from "../presentation/shared/money-field.js";
import { cardButton, recordCard } from "../presentation/shared/record-card.js";
import { currentLanguage, displayDate, formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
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
    el("form-title").textContent = uiText("Tạo mục tiêu","Create goal"); el("cancel").hidden = true;
    syncSource();
}
function edit(goal: FinancialGoal) {
    editing = goal;
    put("name",goal.name); put("sourceKind",goal.sourceKind); put("currency",goal.currency);
    syncSource(goal.sourceId);
    put("target",moneyText(goal.targetMinor,goal.currency,currentLanguage()));
    put("saved",moneyText(goal.manualMinor,goal.currency,currentLanguage()));
    put("deadline",goal.deadline ?? ""); put("note",goal.note);
    el("form-title").textContent = uiText("Chỉnh sửa mục tiêu","Edit goal"); el("cancel").hidden = false; field("name").focus();
}
const act=(action:()=>void)=>()=>{if(!busy)action();};
/** Adds to what was already saved, so nobody has to work out the new total. */
async function contribute(g:FinancialGoal) {
    const amount=await askMoney({title:uiText(`Góp thêm vào “${g.name}”?`,`Add to “${g.name}”?`),label:uiText("Số tiền góp","Amount to add"),currency:g.currency,text:uiText("Chỉ cập nhật tiến độ mục tiêu, không chuyển tiền giữa các ví.","This only updates the goal; no money moves between wallets."),details:[[uiText("Đã có","Saved so far"),formatDisplayMoney(g.manualMinor,g.currency)]],action:uiText("Góp thêm","Add")});
    if(amount!==undefined)void write(async()=>finance.saveGoal({...g,manualMinor:safeAddMinor(g.manualMinor,amount)},g),uiText(`Đã góp thêm ${formatDisplayMoney(amount,g.currency)}.`,`Added ${formatDisplayMoney(amount,g.currency)}.`));
}
async function remove(g:FinancialGoal) {
    if(await ask({title:uiText("Xóa mục tiêu này?","Delete this goal?"),action:uiText("Xóa mục tiêu","Delete goal"),text:uiText("Số dư tài khoản không thay đổi.","Account balances do not change."),details:[[uiText("Mục tiêu","Goal"),g.name]],danger:true}))void write(()=>finance.deleteGoal(g),uiText("Đã xóa mục tiêu.","Goal deleted."));
}
function render() {
    const overview = buildFinanceOverview(snapshot), wanted = el<HTMLSelectElement>("filter").value;
    const rows = snapshot.goals.map(g => ({ g, p: goalProgress(g,overview,today()) })), shown = rows.filter(({ p }) => wanted === "all" || wanted === p.status);
    el("goals").replaceChildren(...shown.map(({ g, p }) => {
        const money = (n:number) => formatDisplayMoney(n,g.currency), manual = g.sourceKind === "manual";
        const source = manual ? uiText("Tự cập nhật","Updated by hand") : (g.sourceKind === "account" ? snapshot.accounts : snapshot.savingsPlans).find(s=>s.id===g.sourceId)?.name ?? "—";
        return recordCard({
            title: g.name, about: source, badge: { text: labels[p.status], tone: p.status === "completed" ? "good" : p.status === "overdue" ? "bad" : undefined },
            main: { label: uiText("Đã có","Saved"), value: money(p.savedMinor) }, progress: { percent: p.percent, label: g.name, tone: "good" },
            facts: [[uiText("Mục tiêu","Target"), money(g.targetMinor) + " (" + p.percent.toFixed(1) + "%)"], [uiText("Còn thiếu","Remaining"), money(p.remainingMinor)], ...(g.deadline ? [[uiText("Hạn","Deadline"), displayDate(g.deadline)] as [string, string]] : [])],
            note: g.note || undefined,
            actions: [...(manual && p.status !== "completed" ? [cardButton(uiText("Góp thêm","Add money"), act(()=>void contribute(g)), { tone: "main" })] : []), cardButton(uiText("Sửa","Edit"), act(()=>edit(g))), cardButton(uiText("Xóa","Delete"), act(()=>void remove(g)), { tone: "danger" })],
        });
    }));
    el("summary").textContent = snapshot.goals.length ? uiText(`Đạt ${rows.filter(({ p }) => p.status === "completed").length}/${rows.length} mục tiêu`,`${rows.filter(({ p }) => p.status === "completed").length} of ${rows.length} goals reached`) : "";
    if(!shown.length)el("goals").append(h("p",{class:"muted",text:uiText("Không có mục tiêu.","No goals.")}));
}
function setBusy(b:boolean){busy=b;fields.disabled=b;refreshButton.disabled=b;}
async function refresh(){snapshot=await createBackup(db);reset();render();}
async function write(operation:()=>Promise<void>,done=uiText("Đã lưu.","Saved.")){
    if(busy)return;setBusy(true);
    try{await operation();try{await refresh();status.textContent=done;}catch{status.textContent=uiText("Đã lưu. Hãy tải lại để cập nhật.","Saved. Refresh to update.");}}
    catch(error){status.textContent=localizedError(error);}finally{setBusy(false);}
}
form.onsubmit=e=>{
    e.preventDefault();if(busy)return;
    try{
        const currency=value("currency");if(!isValidCurrency(currency))throw new Error(uiText("Tiền tệ không hợp lệ.","Invalid currency."));
        const sourceKind=value("sourceKind") as FinancialGoal["sourceKind"];
        const goal:FinancialGoal={id:editing?.id ?? crypto.randomUUID(),name:value("name").trim(),currency,
            targetMinor:readMoney(value("target"),currency),sourceKind,
            sourceId:sourceKind==="manual"?undefined:value("sourceId"),
            manualMinor:sourceKind==="manual"?readMoney(value("saved"),currency,"nonNegative"):0,
            deadline:value("deadline")||undefined,note:value("note").trim()};
        const expected=editing;void write(()=>finance.saveGoal(goal,expected));
    }catch(error){status.textContent=localizedError(error);}
};
for(const name of ["target","saved"])moneyField(field(name) as HTMLInputElement,()=>{const code=value("currency");return isValidCurrency(code)?code:undefined;});
field("sourceKind").onchange=()=>{put("saved","0");syncSource();};
field("sourceId").onchange=()=>{const before=value("currency");syncCurrency();if(before!==value("currency"))put("target","");};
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