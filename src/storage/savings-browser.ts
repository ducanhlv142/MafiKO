import type { FinanceSnapshot } from "../application/queries/finance-snapshot";
import type { SavingsContext } from "../application/commands/savings-mutation";
import type { SavingsPlan, SavingsMovement } from "../domain/finance/savings";
import { createSavingsPlan, createSavingsMovement, summarizeSavings } from "../domain/finance/savings.js";
import { forecastSavings, getSavingsMaturity } from "../domain/finance/savings-interest.js";
import { safeAddMinor, minorToDecimalString } from "../domain/finance/money.js";
import { parseMoneyInput } from "../presentation/shared/money-input.js";
import { parseAnnualRate, rateInputValue } from "../presentation/shared/rate-input.js";
import { formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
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
const movementLabels = { deposit: "Gửi thêm", withdrawal: "Rút / tất toán", interestCash: "Lãi nhận", interestCapitalized: "Lãi nhập gốc" };
const maturityLabels = { notStarted: "Chưa bắt đầu", closed: "Đã tất toán", flexible: "Không kỳ hạn", active: "Đang gửi", dueSoon: "Sắp đáo hạn", dueToday: "Đến hạn hôm nay", overdue: "Quá hạn" };

let finance: FinanceService;
let snapshot: FinanceSnapshot;
let selectedId: string | undefined;
let editingPlan: SavingsPlan | undefined;
let editingMovement: SavingsMovement | undefined;
let busy = false;

function context(): SavingsContext {
    const plan = snapshot.savingsPlans.find(p => p.id === selectedId);
    if (!plan) throw new Error("Hãy chọn sổ tiết kiệm.");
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
    s.replaceChildren(new Option("Chọn tài khoản", ""));
    for (const a of snapshot.accounts) {
        if (a.kind === "credit_card" || (currency && a.currency !== currency)) continue;
        s.add(new Option(a.name + " · " + a.currency, a.id));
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
    el("plan-title").textContent = "Mở sổ tiết kiệm";
    syncPlanFields();
}
function editPlan(plan: SavingsPlan) {
    editingPlan = plan; selectAccounts(form, plan.currency, plan.accountId);
    put(form, "name", plan.name); put(form, "kind", plan.kind);
    put(form, "amount", minorToDecimalString(plan.initialMinor, plan.currency));
    put(form, "start", plan.startDate); put(form, "maturity", plan.maturityDate ?? "");
    put(form, "rate", rateInputValue(plan.annualRateBps)); put(form, "method", plan.interestMethod);
    put(form, "note", plan.note); el("plan-title").textContent = "Chỉnh sửa sổ";
    syncPlanFields(); field(form, "name").focus();
}
function syncMovementFields() {
    const { plan, movements } = context();
    const kind = value(movementForm, "kind");
    const account = field(movementForm, "account");
    if (kind === "interestCapitalized") account.value = plan.accountId;
    account.disabled = kind === "interestCapitalized";
    if (!editingMovement && kind === "withdrawal" && plan.kind === "fixed") {
        put(movementForm, "amount", minorToDecimalString(summarizeSavings(plan, movements).balanceMinor, plan.currency));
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
    el("movement-title").textContent = "Ghi nhận biến động";
    syncMovementFields();
}
function editMovement(m: SavingsMovement) {
    editingMovement = m;
    const { plan } = context();
    selectAccounts(movementForm, plan.currency, m.accountId);
    put(movementForm, "kind", m.kind); put(movementForm, "amount", minorToDecimalString(m.amountMinor, plan.currency));
    put(movementForm, "date", m.date); put(movementForm, "note", m.note);
    el("movement-title").textContent = "Chỉnh sửa biến động";
    syncMovementFields(); field(movementForm, "amount").focus();
}
function render() {
    const plans = el<HTMLTableSectionElement>("plans"); plans.replaceChildren();
    const totals = new Map<SavingsPlan["currency"], number>();
    for (const plan of snapshot.savingsPlans) {
        const movements = snapshot.savingsMovements.filter(m => m.savingsId === plan.id);
        const summary = summarizeSavings(plan, movements);
        const maturity = getSavingsMaturity(plan, movements, today());
        totals.set(plan.currency, safeAddMinor(totals.get(plan.currency) ?? 0, summary.balanceMinor));
        const row = plans.insertRow();
        cell(row, plan.name); cell(row, plan.kind === "fixed" ? "Có kỳ hạn" : "Không kỳ hạn");
        cell(row, formatDisplayMoney(summary.balanceMinor, plan.currency));
        cell(row, formatDisplayMoney(summary.interestCashMinor, plan.currency) + " / " + formatDisplayMoney(summary.interestCapitalizedMinor, plan.currency));
        cell(row, (plan.maturityDate ?? "—") + " · " + maturityLabels[maturity.status]);
        const buttons = row.insertCell();
        action(buttons, "Chi tiết", () => { selectedId = plan.id; renderDetail(); });
        action(buttons, "Sửa", () => editPlan(plan));
        action(buttons, "Xóa", () => {
            if (window.confirm("Xóa sổ này? Có thể khôi phục trong Lịch sử.")) void write(() =>
                finance.mutateSavings({ plan, movements }, { kind: "deletePlan" }, today()));
        }, movements.length > 0 || !!plan.renewedFromId || snapshot.savingsPlans.some(p => p.renewedFromId === plan.id));
    }
    el("totals").textContent = Array.from(totals, ([currency, amount]) => formatDisplayMoney(amount, currency)).join(" · ") || "Chưa có sổ.";
    if (!snapshot.savingsPlans.some(p => p.id === selectedId)) selectedId = snapshot.savingsPlans[0]?.id;
    renderDetail();
}
function renderDetail() {
    el("detail").hidden = !selectedId;
    if (!selectedId) return;
    const { plan, movements } = context();
    const summary = summarizeSavings(plan, movements);
    el("detail-title").textContent = plan.name;
    const money = (v: number) => formatDisplayMoney(v, plan.currency);
    const predecessor = snapshot.savingsPlans.find(p => p.id === plan.renewedFromId);
    el("saving-summary").textContent = [
        "Số dư: " + money(summary.balanceMinor), "Gốc ban đầu: " + money(summary.initialMinor),
        "Gửi thêm: " + money(summary.depositedMinor) + " · Rút: " + money(summary.withdrawnMinor),
        "Lãi thực nhận: " + money(summary.totalInterestMinor),
        "Lãi suất năm: " + rateInputValue(plan.annualRateBps) + "%",
        predecessor ? "Tái tục từ: " + predecessor.name : "",
    ].filter(Boolean).join("\n");
    const rows = el<HTMLTableSectionElement>("movements"); rows.replaceChildren();
    const successor = snapshot.savingsPlans.some(p => p.renewedFromId === plan.id);
    for (const m of [...movements].sort((a,b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
        const row = rows.insertRow();
        cell(row, m.date); cell(row, movementLabels[m.kind]);
        cell(row, snapshot.accounts.find(a => a.id === m.accountId)?.name ?? m.accountId);
        cell(row, money(m.amountMinor)); cell(row, m.note);
        const buttons = row.insertCell();
        action(buttons, "Sửa", () => editMovement(m), successor && m.kind === "withdrawal");
        action(buttons, "Xóa", () => {
            if (window.confirm("Xóa biến động? Số dư sẽ được tính lại.")) void write(() =>
                finance.mutateSavings({ plan, movements }, { kind: "deleteMovement", expected: m }, today()));
        }, successor && m.kind === "withdrawal");
    }
    resetMovement();
    el("forecast-result").textContent = "";
    put(forecastForm, "target", plan.maturityDate && plan.maturityDate >= today() ? plan.maturityDate : today());
    (field(forecastForm, "target") as HTMLInputElement).min = today();
    renewForm.hidden = plan.kind !== "fixed" || summary.status !== "active" || successor || !plan.maturityDate || plan.maturityDate > today();
    if (!renewForm.hidden) {
        renewForm.reset();
        put(renewForm, "name", plan.name + " (tái tục)"); put(renewForm, "start", today());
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
    setBusy(true); status.textContent = "Đang lưu...";
    try {
        await operation();
        try { await refresh(); status.textContent = "Đã lưu."; }
        catch { status.textContent = "Đã lưu, hãy tải lại trang để cập nhật."; }
    } catch (error) { status.textContent = localizedError(error); }
    finally { setBusy(false); }
}
form.onsubmit = event => {
    event.preventDefault(); if (busy) return;
    try {
        const original = editingPlan;
        const account = snapshot.accounts.find(a => a.id === value(form, "account"));
        if (!account) throw new Error("Hãy chọn tài khoản.");
        const kind = value(form, "kind") as SavingsPlan["kind"];
        const input = { name: value(form, "name").trim(), kind, accountId: account.id, currency: account.currency,
            initialMinor: parseMoneyInput(value(form, "amount"), account.currency),
            startDate: value(form, "start"), maturityDate: kind === "fixed" ? value(form, "maturity") : undefined,
            annualRateBps: parseAnnualRate(value(form, "rate")),
            interestMethod: value(form, "method") as SavingsPlan["interestMethod"], note: value(form, "note").trim(),
            renewedFromId: original?.renewedFromId };
        const plan = original ? { ...original, ...input } : createSavingsPlan(input);
        if (!window.confirm(original ? "Lưu thay đổi sổ?" : "Mở sổ và chuyển tiền gốc từ tài khoản nguồn?")) return;
        void write(() => original
            ? finance.mutateSavings({ plan: original, movements: snapshot.savingsMovements.filter(m => m.savingsId === original.id) }, { kind: "updatePlan", next: plan }, today())
            : finance.createSavings(plan, today()));
    } catch (error) { status.textContent = localizedError(error); }
};
movementForm.onsubmit = event => {
    event.preventDefault(); if (busy) return;
    try {
        const ctx = context(); const original = editingMovement;
        const input = { savingsId: ctx.plan.id, accountId: value(movementForm, "account"),
            kind: value(movementForm, "kind") as SavingsMovement["kind"],
            amountMinor: parseMoneyInput(value(movementForm, "amount"), ctx.plan.currency),
            date: value(movementForm, "date"), note: value(movementForm, "note").trim() };
        const movement = original ? { ...original, ...input } : createSavingsMovement(input);
        if (!window.confirm("Ghi nhận biến động thực tế?")) return;
        void write(() => finance.mutateSavings(ctx, original ? { kind: "updateMovement", expected: original, next: movement }
            : { kind: "addMovement", movement }, today()));
    } catch (error) { status.textContent = localizedError(error); }
};
forecastForm.onsubmit = event => {
    event.preventDefault(); if (busy) return;
    try {
        const { plan, movements } = context();
        const result = forecastSavings(plan, movements, today(), value(forecastForm, "target"));
        el("forecast-result").textContent = "Lãi dự kiến thêm: " + formatDisplayMoney(result.projectedInterestMinor, plan.currency) +
            " · Số dư dự kiến: " + formatDisplayMoney(result.projectedBalanceMinor, plan.currency) + " · Đến " + result.through;
    } catch (error) { el("forecast-result").textContent = localizedError(error); }
};
renewForm.onsubmit = event => {
    event.preventDefault(); if (busy) return;
    try {
        const ctx = context(); const plan = ctx.plan;
        const amount = summarizeSavings(plan, ctx.movements).balanceMinor;
        const date = value(renewForm, "start");
        const withdrawal = createSavingsMovement({ savingsId: plan.id, accountId: plan.accountId,
            kind: "withdrawal", amountMinor: amount, date, note: "Tất toán để tái tục" });
        const next = createSavingsPlan({ name: value(renewForm, "name").trim(), kind: "fixed",
            currency: plan.currency, accountId: plan.accountId, initialMinor: amount, startDate: date,
            maturityDate: value(renewForm, "maturity"), annualRateBps: parseAnnualRate(value(renewForm, "rate")),
            interestMethod: value(renewForm, "method") as SavingsPlan["interestMethod"], renewedFromId: plan.id, note: "" });
        if (!window.confirm("Tất toán và mở sổ mới với toàn bộ số dư hiện tại?")) return;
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
        await refresh(); setBusy(false);
    } catch (error) { status.textContent = localizedError(error); }
}
void start();
