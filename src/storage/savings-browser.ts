import { walletOption } from "../presentation/wallets/wallet-option.js";
import { h } from "../presentation/shared/dom.js";
import { ask } from "../presentation/shared/ask.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import type { FinanceSnapshot } from "../application/queries/finance-snapshot";
import type { SavingsContext } from "../application/commands/savings-mutation";
import type { SavingsPlan, SavingsMovement } from "../domain/finance/savings";
import { createSavingsPlan, createSavingsMovement, summarizeSavings } from "../domain/finance/savings.js";
import { forecastSavings, getSavingsMaturity } from "../domain/finance/savings-interest.js";
import { safeAddMinor } from "../domain/finance/money.js";
import { moneyText, readMoney } from "../presentation/shared/money-entry.js";
import { moneyField } from "../presentation/shared/money-field.js";
import { cardButton, recordCard } from "../presentation/shared/record-card.js";
import { parseAnnualRate, rateInputValue } from "../presentation/shared/rate-input.js";
import { currentLanguage, displayDate, formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
import { openDatabase } from "./database.js";
import { FinanceService } from "../application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../infrastructure/indexeddb/finance-repository.js";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = el<HTMLFormElement>("plan-form");
const movementForm = el<HTMLFormElement>("movement-form");
const renewForm = el<HTMLFormElement>("renew-form");
const forecastForm = el<HTMLFormElement>("forecast-form");
const refreshButton = el<HTMLButtonElement>("refresh");
const status = el("status");
const planFields = el<HTMLFieldSetElement>("plan-fields");
const movementFields = el<HTMLFieldSetElement>("movement-fields");
const renewFields = el<HTMLFieldSetElement>("renew-fields");
const field = (f: HTMLFormElement, name: string) => f.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
const value = (f: HTMLFormElement, name: string) => field(f, name).value;
const put = (f: HTMLFormElement, name: string, v: string) => { field(f, name).value = v; };
const today = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
};
const movementLabels = { deposit: uiText("Gửi thêm","Deposit"), withdrawal: uiText("Rút / tất toán","Withdraw / close"), interestCash: uiText("Lãi nhận","Interest received"), interestCapitalized: uiText("Lãi nhập gốc","Capitalized interest") };
const maturityLabels = { notStarted: uiText("Chưa bắt đầu","Not started"), closed: uiText("Đã tất toán","Closed"), flexible: uiText("Không kỳ hạn","Flexible"), active: uiText("Đang gửi","Active"), dueSoon: uiText("Sắp đáo hạn","Maturing soon"), dueToday: uiText("Đến hạn hôm nay","Due today"), overdue: uiText("Quá hạn","Overdue") };

let finance: FinanceService;
let snapshot: FinanceSnapshot;
let selectedId: string | undefined;
let editingPlan: SavingsPlan | undefined;
let editingMovement: SavingsMovement | undefined;
let busy = false;

function context(): SavingsContext {
    const plan = snapshot.savingsPlans.find(p => p.id === selectedId);
    if (!plan) throw new Error(uiText("Hãy chọn sổ tiết kiệm.","Select a savings plan."));
    return { plan, movements: snapshot.savingsMovements.filter(m => m.savingsId === plan.id) };
}
function cell(row: HTMLTableRowElement, text: string) { row.insertCell().textContent = text; }
function action(parent: HTMLElement, text: string, fn: () => void, disabled = false) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = text; b.disabled = disabled;
    b.onclick = () => { if (!busy) fn(); };
    parent.append(b, " ");
}
function selectAccounts(f: HTMLFormElement, currency?: SavingsPlan["currency"], selected?: string) {
    const s = field(f, "account") as HTMLSelectElement;
    s.replaceChildren(new Option(uiText("Chọn tài khoản","Select account"), ""));
    for (const a of snapshot.accounts) {
        if (a.kind === "credit_card" || (currency && a.currency !== currency)) continue;
        s.add(walletOption(a));
    }
    if (selected) s.value = selected;
}
function syncPlanFields() {
    const fixed = value(form, "kind") === "fixed";
    const locked = !!editingPlan && (snapshot.savingsMovements.some(m => m.savingsId === editingPlan!.id) ||
        !!editingPlan.renewedFromId || snapshot.savingsPlans.some(p => p.renewedFromId === editingPlan!.id));
    for (const name of ["account", "kind", "start"]) field(form, name).disabled = !!editingPlan;
    for (const name of ["amount", "rate", "method"]) field(form, name).disabled = locked;
    const maturity = field(form, "maturity") as HTMLInputElement;
    maturity.disabled = !fixed || locked;
    maturity.required = fixed;
    if (!fixed) maturity.value = "";
}
function resetPlan() {
    editingPlan = undefined; form.reset(); selectAccounts(form); put(form, "start", today());
    (field(form, "start") as HTMLInputElement).max = today();
    el("plan-title").textContent = uiText("Mở sổ tiết kiệm","Open savings plan"); el("cancel-plan").hidden = true;
    syncPlanFields();
}
function editPlan(plan: SavingsPlan) {
    editingPlan = plan; selectAccounts(form, plan.currency, plan.accountId);
    put(form, "name", plan.name); put(form, "kind", plan.kind);
    put(form, "amount", moneyText(plan.initialMinor, plan.currency, currentLanguage()));
    put(form, "start", plan.startDate); put(form, "maturity", plan.maturityDate ?? "");
    put(form, "rate", rateInputValue(plan.annualRateBps)); put(form, "method", plan.interestMethod);
    put(form, "note", plan.note); el("cancel-plan").hidden = false; planBox.open = true; el("plan-title").textContent = uiText("Chỉnh sửa sổ","Edit plan");
    syncPlanFields(); field(form, "name").focus();
}
function syncMovementFields() {
    const { plan, movements } = context();
    const kind = value(movementForm, "kind");
    const account = field(movementForm, "account");
    if (kind === "interestCapitalized") account.value = plan.accountId;
    account.disabled = kind === "interestCapitalized";
    if (!editingMovement && kind === "withdrawal" && plan.kind === "fixed") {
        put(movementForm, "amount", moneyText(summarizeSavings(plan, movements).balanceMinor, plan.currency, currentLanguage()));
    }
}
function resetMovement() {
    editingMovement = undefined; movementForm.reset();
    const { plan } = context();
    selectAccounts(movementForm, plan.currency, plan.accountId);
    put(movementForm, "kind", plan.kind === "fixed" ? "withdrawal" : "deposit");
    put(movementForm, "date", today());
    const date = field(movementForm, "date") as HTMLInputElement;
    date.min = plan.startDate; date.max = today();
    el("movement-title").textContent = uiText("Ghi nhận biến động","Record movement"); el("cancel-movement").hidden = true;
    syncMovementFields();
}
function editMovement(m: SavingsMovement) {
    editingMovement = m;
    const { plan } = context();
    selectAccounts(movementForm, plan.currency, m.accountId);
    put(movementForm, "kind", m.kind); put(movementForm, "amount", moneyText(m.amountMinor, plan.currency, currentLanguage()));
    put(movementForm, "date", m.date); put(movementForm, "note", m.note);
    el("movement-title").textContent = uiText("Chỉnh sửa biến động","Edit movement"); el("cancel-movement").hidden = false;
    syncMovementFields(); field(movementForm, "amount").focus();
}
const planBox = el<HTMLDetailsElement>("plan-new");
function render() {
    const plans = el("plans"); plans.replaceChildren();
    const totals = new Map<SavingsPlan["currency"], number>();
    for (const plan of snapshot.savingsPlans) {
        const movements = snapshot.savingsMovements.filter(m => m.savingsId === plan.id);
        const summary = summarizeSavings(plan, movements), maturity = getSavingsMaturity(plan, movements, today()), money = (value: number) => formatDisplayMoney(value, plan.currency);
        totals.set(plan.currency, safeAddMinor(totals.get(plan.currency) ?? 0, summary.balanceMinor));
        const successor = snapshot.savingsPlans.some(p => p.renewedFromId === plan.id);
        const remove = async () => {
            if (await ask({title:uiText("Xóa sổ tiết kiệm này?","Delete this savings plan?"),action:uiText("Xóa sổ","Delete plan"),text:uiText("Có thể khôi phục trong Lịch sử.","It can be recovered from History."),details:[[uiText("Tên sổ","Plan name"),plan.name],[uiText("Số dư","Balance"),money(summary.balanceMinor)]],danger:true})) void write(() =>
                finance.mutateSavings({ plan, movements }, { kind: "deletePlan" }, today()));
        };
        const card = recordCard({
            title: plan.name,
            about: [plan.kind === "fixed" ? uiText("Có kỳ hạn","Fixed term") : uiText("Không kỳ hạn","Flexible"), snapshot.accounts.find(a => a.id === plan.accountId)?.name ?? ""].filter(Boolean).join(" · "),
            badge: plan.kind === "fixed" || summary.status !== "active" ? { text: maturityLabels[maturity.status] } : undefined,
            main: { label: uiText("Số dư","Balance"), value: money(summary.balanceMinor) },
            facts: [
                [uiText("Lãi đã nhận","Interest received"), money(summary.interestCashMinor)], [uiText("Lãi nhập gốc","Interest capitalized"), money(summary.interestCapitalizedMinor)],
                [uiText("Lãi suất năm","Annual rate"), rateInputValue(plan.annualRateBps) + "%"], ...(plan.maturityDate ? [[uiText("Đáo hạn","Maturity"), displayDate(plan.maturityDate)] as [string, string]] : []),
            ],
            note: plan.note || undefined,
            actions: [
                cardButton(uiText("Chi tiết và gửi, rút","Details, deposits, withdrawals"), () => { if (busy) return; selectedId = plan.id; renderDetail(); render.mark(); el("detail").scrollIntoView({ block: "start" }); el("detail-title").focus({ preventScroll: true }); }, { tone: "main" }),
                cardButton(uiText("Sửa","Edit"), () => { if (!busy) editPlan(plan); }),
                // A plan with movements is closed by withdrawing everything, never by erasing its history.
                cardButton(uiText("Xóa","Delete"), () => { if (!busy) void remove(); }, { tone: "danger", disabled: movements.length > 0 || !!plan.renewedFromId || successor }),
            ],
        });
        card.dataset.id = plan.id; plans.append(card);
    }
    el("totals").textContent = Array.from(totals, ([currency, amount]) => formatDisplayMoney(amount, currency)).join(" · ");
    if (!snapshot.savingsPlans.length) plans.append(h("p", { class: "muted", text: uiText("Chưa có sổ tiết kiệm. Mở sổ đầu tiên ở khung bên dưới.","No savings plans yet. Open the first one below.") }));
    if (!snapshot.savingsPlans.some(p => p.id === selectedId)) selectedId = snapshot.savingsPlans[0]?.id;
    renderDetail(); render.mark();
}
/** Shows which plan the details below belong to. */
render.mark = () => { for (const card of el("plans").querySelectorAll<HTMLElement>(".record-card")) card.toggleAttribute("data-current", card.dataset.id === selectedId && snapshot.savingsPlans.length > 1); };
function renderDetail() {
    el("detail").hidden = !selectedId;
    if (!selectedId) return;
    const { plan, movements } = context();
    const summary = summarizeSavings(plan, movements);
    el("detail-title").textContent = plan.name;
    const money = (v: number) => formatDisplayMoney(v, plan.currency);
    const predecessor = snapshot.savingsPlans.find(p => p.id === plan.renewedFromId);
    el("saving-summary").textContent = [
        uiText("Số dư: ","Balance: ") + money(summary.balanceMinor), uiText("Gốc ban đầu: ","Initial principal: ") + money(summary.initialMinor),
        uiText("Gửi thêm: ","Deposits: ") + money(summary.depositedMinor) + uiText(" · Rút: "," · Withdrawals: ") + money(summary.withdrawnMinor),
        uiText("Lãi thực nhận: ","Interest received: ") + money(summary.totalInterestMinor),
        uiText("Lãi suất năm: ","Annual rate: ") + rateInputValue(plan.annualRateBps) + "%",
        predecessor ? uiText("Tái tục từ: ","Renewed from: ") + predecessor.name : "",
    ].filter(Boolean).join("\n");
    const rows = el<HTMLTableSectionElement>("movements"); rows.replaceChildren();
    const successor = snapshot.savingsPlans.some(p => p.renewedFromId === plan.id);
    for (const m of [...movements].sort((a,b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
        const row = rows.insertRow();
        cell(row, displayDate(m.date)); cell(row, movementLabels[m.kind]);
        cell(row, snapshot.accounts.find(a => a.id === m.accountId)?.name ?? m.accountId);
        cell(row, money(m.amountMinor)); cell(row, m.note);
        const buttons = row.insertCell();
        action(buttons, uiText("Sửa","Edit"), () => editMovement(m), successor && m.kind === "withdrawal");
        action(buttons, uiText("Xóa","Delete"), async () => {
            if (await ask({title:uiText("Xóa biến động này?","Delete this movement?"),action:uiText("Xóa biến động","Delete movement"),text:uiText("Số dư sẽ được tính lại.","The balance is recalculated."),danger:true})) void write(() =>
                finance.mutateSavings({ plan, movements }, { kind: "deleteMovement", expected: m }, today()));
        }, successor && m.kind === "withdrawal");
    }
    el("movements-table").hidden = !movements.length; el("movements-empty").hidden = movements.length > 0;
    resetMovement();
    el("forecast-result").textContent = "";
    put(forecastForm, "target", plan.maturityDate && plan.maturityDate >= today() ? plan.maturityDate : today());
    (field(forecastForm, "target") as HTMLInputElement).min = today();
    renewForm.hidden = plan.kind !== "fixed" || summary.status !== "active" || successor || !plan.maturityDate || plan.maturityDate > today();
    if (!renewForm.hidden) {
        renewForm.reset();
        put(renewForm, "name", plan.name + uiText(" (tái tục)", " (renewed)")); put(renewForm, "start", today());
        put(renewForm, "rate", rateInputValue(plan.annualRateBps)); put(renewForm, "method", plan.interestMethod);
        (field(renewForm, "start") as HTMLInputElement).max = today();
        (field(renewForm, "start") as HTMLInputElement).min = plan.maturityDate!;
    }
}
function setBusy(value: boolean) {
    busy = value; planFields.disabled = value; movementFields.disabled = value;
    renewFields.disabled = value; refreshButton.disabled = value;
}
async function refresh() {
    snapshot = await finance.getFinanceSnapshot();
    resetPlan(); render();
}
async function write(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true); status.textContent = uiText("Đang lưu...","Saving...");
    try {
        await operation();
        try { await refresh(); status.textContent = uiText("Đã lưu.","Saved."); }
        catch { status.textContent = uiText("Đã lưu, hãy tải lại trang để cập nhật.","Saved. Refresh the page to update."); }
    } catch (error) { status.textContent = localizedError(error); }
    finally { setBusy(false); }
}
form.onsubmit = async event => {
    event.preventDefault(); if (busy) return;
    try {
        const original = editingPlan;
        const account = snapshot.accounts.find(a => a.id === value(form, "account"));
        if (!account) throw new Error(uiText("Hãy chọn tài khoản.","Select an account."));
        const kind = value(form, "kind") as SavingsPlan["kind"];
        const input = { name: value(form, "name").trim(), kind, accountId: account.id, currency: account.currency,
            initialMinor: readMoney(value(form, "amount"), account.currency),
            startDate: value(form, "start"), maturityDate: kind === "fixed" ? value(form, "maturity") : undefined,
            annualRateBps: parseAnnualRate(value(form, "rate")),
            interestMethod: value(form, "method") as SavingsPlan["interestMethod"], note: value(form, "note").trim(),
            renewedFromId: original?.renewedFromId };
        const plan = original ? { ...original, ...input } : createSavingsPlan(input);
        if (!await ask(original?{title:uiText("Lưu thay đổi của sổ?","Save plan changes?"),action:uiText("Lưu","Save")}:{title:uiText("Mở sổ tiết kiệm?","Open this savings plan?"),text:uiText("Tiền gốc sẽ được chuyển từ tài khoản nguồn.","The principal moves from the source account."),action:uiText("Mở sổ","Open plan")})) return;
        void write(() => original
            ? finance.mutateSavings({ plan: original, movements: snapshot.savingsMovements.filter(m => m.savingsId === original.id) }, { kind: "updatePlan", next: plan }, today())
            : finance.createSavings(plan, today()));
    } catch (error) { status.textContent = localizedError(error); }
};
movementForm.onsubmit = async event => {
    event.preventDefault(); if (busy) return;
    try {
        const ctx = context(); const original = editingMovement;
        const input = { savingsId: ctx.plan.id, accountId: value(movementForm, "account"),
            kind: value(movementForm, "kind") as SavingsMovement["kind"],
            amountMinor: readMoney(value(movementForm, "amount"), ctx.plan.currency),
            date: value(movementForm, "date"), note: value(movementForm, "note").trim() };
        const movement = original ? { ...original, ...input } : createSavingsMovement(input);
        if (!await ask({title:uiText("Ghi biến động này?","Record this movement?"),action:uiText("Ghi vào sổ","Record"),text:uiText("Chỉ ghi khi biến động đã thực sự xảy ra.","Record it only when it has actually happened.")})) return;
        void write(() => finance.mutateSavings(ctx, original ? { kind: "updateMovement", expected: original, next: movement }
            : { kind: "addMovement", movement }, today()));
    } catch (error) { status.textContent = localizedError(error); }
};
forecastForm.onsubmit = event => {
    event.preventDefault(); if (busy) return;
    try {
        const { plan, movements } = context();
        const result = forecastSavings(plan, movements, today(), value(forecastForm, "target"));
        el("forecast-result").textContent = uiText("Lãi dự kiến thêm: ","Estimated additional interest: ") + formatDisplayMoney(result.projectedInterestMinor, plan.currency) +
            uiText(" · Số dư dự kiến: "," · Estimated balance: ") + formatDisplayMoney(result.projectedBalanceMinor, plan.currency) + uiText(" · Đến "," · Through ") + displayDate(result.through);
    } catch (error) { el("forecast-result").textContent = localizedError(error); }
};
renewForm.onsubmit = async event => {
    event.preventDefault(); if (busy) return;
    try {
        const ctx = context(); const plan = ctx.plan;
        const amount = summarizeSavings(plan, ctx.movements).balanceMinor;
        const date = value(renewForm, "start");
        const withdrawal = createSavingsMovement({ savingsId: plan.id, accountId: plan.accountId,
            kind: "withdrawal", amountMinor: amount, date, note: uiText("Tất toán để tái tục", "Closed for renewal") });
        const next = createSavingsPlan({ name: value(renewForm, "name").trim(), kind: "fixed",
            currency: plan.currency, accountId: plan.accountId, initialMinor: amount, startDate: date,
            maturityDate: value(renewForm, "maturity"), annualRateBps: parseAnnualRate(value(renewForm, "rate")),
            interestMethod: value(renewForm, "method") as SavingsPlan["interestMethod"], renewedFromId: plan.id, note: "" });
        if (!await ask({title:uiText("Tất toán và mở sổ mới?","Close and reopen as a new plan?"),action:uiText("Tất toán và mở mới","Close and reopen"),text:uiText("Toàn bộ số dư hiện tại chuyển sang sổ mới.","The entire current balance moves to the new plan.")})) return;
        void write(() => finance.mutateSavings(ctx, { kind: "renew", withdrawal, next }, today()));
    } catch (error) { status.textContent = localizedError(error); }
};
el<HTMLButtonElement>("cancel-plan").onclick = () => { if (!busy) resetPlan(); };
el<HTMLButtonElement>("cancel-movement").onclick = () => { if (!busy) resetMovement(); };
field(form, "kind").onchange = syncPlanFields;
field(form, "account").onchange = () => { if (!editingPlan) put(form, "amount", ""); };
field(movementForm, "kind").onchange = () => { if (!editingMovement) put(movementForm, "amount", ""); syncMovementFields(); };
refreshButton.onclick = async () => {
    if (busy) return;
    setBusy(true);
    try { await refresh(); status.textContent = ""; }
    catch (error) { status.textContent = localizedError(error); }
    finally { setBusy(false); }
};
async function start() {
    setBusy(true);
    try {
        const db = await openDatabase();
        finance = new FinanceService(new IndexedDbFinanceRepository(db));
        moneyField(field(form, "amount") as HTMLInputElement, () => snapshot?.accounts.find(a => a.id === value(form, "account"))?.currency); moneyField(field(movementForm, "amount") as HTMLInputElement, () => snapshot?.savingsPlans.find(p => p.id === selectedId)?.currency);
        await refresh(); setBusy(false); planBox.open = !snapshot.savingsPlans.length;
    } catch (error) { status.textContent = localizedError(error); }
}
void start();
