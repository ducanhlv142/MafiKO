import { categoryGroups } from "../presentation/categories/category-choices.js";
import { buildDashboard, dashboardCurrencies } from "../application/queries/dashboard.js";
import type { DashboardDue, DashboardSnapshot } from "../application/queries/dashboard";
import { planningBasis } from "../application/queries/planning.js";
import { isValidCurrency } from "../domain/finance/currency.js";
import { projectNetWorth, MIN_HISTORY_MONTHS } from "../domain/planning/cash-flow.js";
import { sumMinor } from "../domain/finance/money.js";
import { mountSeriesChart } from "../presentation/charts/series-chart.js";
import { mountAwareness } from "../presentation/dashboard/awareness.js";
import { mountWorkspace } from "../presentation/dashboard/workspace.js";
import { dashboardWords } from "../presentation/dashboard/words.js";
import type { DashKey } from "../presentation/dashboard/words";
import { APPEARANCE_EVENT } from "../presentation/shared/appearance.js";
import { CALM_EVENT } from "../presentation/shared/calm-mode.js";
import { h, localDate, svg } from "../presentation/shared/dom.js";
import { currentLanguage, formatBusinessDate, formatDisplayMoney, localizedError } from "../presentation/shared/localization.js";
import { uiIcon } from "../presentation/shared/ui-icons.js";
import { mountScene } from "../presentation/themes/theme-scenes.js";
import type { ThemeId } from "../presentation/themes/theme-catalog";
import { readDashboardSnapshot } from "../infrastructure/indexeddb/finance-query.js";
import { openDatabase } from "./database.js";

const lang = currentLanguage(), locale = lang === "en" ? "en-US" : "vi-VN", words = dashboardWords(lang);
const tr = (key: DashKey) => words[key];
for (const node of document.querySelectorAll<HTMLElement>("[data-dash]")) node.textContent = tr(node.dataset.dash as DashKey);
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const filters = el<HTMLFieldSetElement>("filters"), currency = el<HTMLSelectElement>("currency"), month = el<HTMLInputElement>("month"), trend = el<HTMLSelectElement>("trend");
const result = el("result"), status = el("status"), refreshButton = el<HTMLButtonElement>("refresh"), skeleton = el("dash-skeleton"), focusLine = el("hero-focus");
refreshButton.classList.add("refresh-control"); refreshButton.setAttribute("aria-label", tr("refresh")); refreshButton.title = tr("refresh");
refreshButton.replaceChildren(uiIcon("refresh"), h("span", { text: tr("refresh") }));
el("dash-date").textContent = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());

let db: IDBDatabase | undefined, snapshot: DashboardSnapshot | undefined, busy = false, seen = false;
type Data = ReturnType<typeof buildDashboard>;
const charts = new Map<string, () => void>();
function chart(id: string, options: Parameters<typeof mountSeriesChart>[1]): void { charts.get(id)?.(); charts.set(id, mountSeriesChart(el(id), options)); }

// ---- Scene behind net worth: follows the active or previewed theme ----
const scene = document.querySelector<HTMLElement>(".hero .scene")!;
const paintScene = () => { const theme = (document.documentElement.dataset.season ?? "classic") as ThemeId; if (scene.dataset.scene !== theme) mountScene(scene, theme); };
paintScene();
window.addEventListener(APPEARANCE_EVENT, paintScene);

const workspace = mountWorkspace(tr);
const awareness = mountAwareness(lang, tr, journal => {
    // The long-term focus is the person's own sentence; it takes the place of the chart in Calm Mode.
    focusLine.textContent = journal?.longTermFocus ?? "";
    focusLine.hidden = !focusLine.textContent;
});

function table(id: string, headers: string[], rows: (string | Node)[][], money: number[] = []): void {
    const target = el<HTMLTableElement>(id); target.replaceChildren();
    const header = target.createTHead().insertRow();
    headers.forEach((label, index) => header.append(h("th", { scope: "col", text: label, class: money.includes(index) ? "amount" : undefined })));
    const body = target.createTBody();
    for (const row of rows) { const line = body.insertRow(); row.forEach((value, index) => { const cell = line.insertCell(); cell.append(value); if (money.includes(index)) cell.className = "amount"; }); }
}
function empty(parent: HTMLElement, text: string): void { parent.append(h("p", { class: "empty-note", text })); }
function bar(percent: number, tone = ""): HTMLElement {
    const fill = h("i"); fill.style.width = Math.max(0, Math.min(100, percent)) + "%";
    return h("span", { class: "track " + tone, "aria-hidden": "true" }, fill);
}
const monthName = (value: string, style: "short" | "long" = "long") =>
    new Intl.DateTimeFormat(locale, { month: style === "long" ? "long" : "numeric", year: style === "long" ? "numeric" : "2-digit", timeZone: "UTC" }).format(new Date(value + "-01T00:00:00Z"));

function renderHero(data: Data, money: (value: number) => string): void {
    const worth = el("worth"), first = data.trend[0], change = data.total.netWorthMinor - first.netWorthMinor;
    const previous = monthName(first.month);
    worth.replaceChildren(
        h("p", { class: "hero-label" }, tr("worth"), h("span", { text: " · " + tr("asOf") + " " + formatBusinessDate(data.asOf, lang) })),
        h("strong", { class: "hero-number num private-amount" + (data.total.netWorthMinor < 0 ? " is-negative" : ""), text: money(data.total.netWorthMinor) }),
        h("p", { class: "hero-change noncritical" }, change === 0 ? tr("unchanged") + " " + previous : h("span", {}, h("b", { class: "num private-amount", text: (change > 0 ? "+" : "") + money(change) }), " " + tr("since") + " " + previous)),
        h("dl", { class: "hero-facts" },
            h("div", {}, h("dt", { text: tr("assets") }), h("dd", { class: "num private-amount", text: money(data.total.assetsMinor) })),
            h("div", { "data-essential": true }, h("dt", { text: tr("liabilities") }), h("dd", { class: "num", text: money(data.total.liabilitiesMinor) }))));
    chart("worth-chart", {
        label: tr("trend"), bare: true, height: 128, legend: true, lineClass: "worth-line", periods: data.trend.map(point => monthName(point.month, "short")),
        series: [{ label: tr("worth"), color: "var(--hero-line)", values: data.trend.map(point => point.netWorthMinor), kind: "line", area: true }],
        still: { label: tr("startLevel"), value: first.netWorthMinor }, format: money, compact: money,
    });
}
function renderEssentials(data: Data, money: (value: number) => string): void {
    // Overdue, due within a week, and exceeded budgets. Independent of layout and Calm Mode.
    const items: Node[] = [];
    for (const due of data.due.filter(item => item.daysRemaining <= 7 && !["goal", "recurringIncome"].includes(item.kind)))
        items.push(h("li", { class: due.daysRemaining < 0 ? "is-late" : "is-soon" }, h("span", {}, h("a", { href: "./" + destinations[due.kind], text: due.name }), " · " + tr(due.kind)), h("span", { class: "num" }, money(due.amountMinor)), h("span", { text: relative(due.daysRemaining) })));
    for (const budget of data.budgets.filter(item => item.status === "exceeded"))
        items.push(h("li", { class: "is-late" }, h("span", {}, h("a", { href: "./budgets.html", text: budget.label }), " · " + tr("exceededStatus")), h("span", { class: "num", text: money(budget.spentMinor) + " " + tr("ofLimit") + " " + money(budget.budget.limitMinor) }), h("span", { text: percent(budget.usagePercent) })));
    el("essential-list").replaceChildren(...items);
    el("essential").hidden = items.length === 0;
}
const destinations: Record<DashboardDue["kind"], string> = { recurringIncome: "recurring.html", recurringExpense: "recurring.html", loanPayable: "loans.html", loanReceivable: "loans.html", savingsMaturity: "savings.html", goal: "goals.html" };
const relative = (days: number) => days === 0 ? tr("today") : days < 0 ? tr("overdueBy") + " " + -days + " " + tr("days") : tr("dueIn") + " " + days + " " + tr("days");
const percent = (value: number | null) => value === null ? "—" : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value) + "%";

function renderPeriod(data: Data, money: (value: number) => string): void {
    const fact = (label: string, value: number, tone = "") => h("div", {}, h("span", { text: label }), h("strong", { class: "num private-amount " + tone, text: money(value) }));
    el("period-label").textContent = monthName(data.month);
    el("period").replaceChildren(fact(tr("income"), data.period.incomeMinor), fact(tr("expense"), data.period.expenseMinor),
        fact(tr("net"), data.period.netMinor, data.period.netMinor < 0 ? "negative" : data.period.netMinor > 0 ? "positive" : ""));
}
function renderPlans(data: Data, money: (value: number) => string): void {
    const budgets = el("budgets"), goals = el("goals"); budgets.replaceChildren(); goals.replaceChildren();
    for (const item of data.budgets) budgets.append(h("div", { class: "entry" }, h("div", {}, h("span", { text: item.label }), h("strong", { class: "num", text: money(item.spentMinor) })),
        bar(item.usagePercent, "is-" + item.status), h("p", { class: "muted" }, tr(item.status === "exceeded" ? "exceededStatus" : item.status) + " · " + percent(item.usagePercent) + " " + tr("ofLimit") + " " + money(item.budget.limitMinor))));
    if (!data.budgets.length) empty(budgets, tr("emptyBudgets"));
    for (const item of data.goals) goals.append(h("div", { class: "entry" }, h("div", {}, h("span", { text: item.goal.name }), h("strong", { class: "num private-amount", text: money(item.savedMinor) })),
        bar(item.percent), h("p", { class: "muted" }, percent(item.percent) + " " + tr("ofLimit") + " " + money(item.goal.targetMinor) + " · " + (item.status === "active" ? tr("remaining") + " " + money(item.remainingMinor) : tr(item.status === "overdue" ? "overdueStatus" : item.status)))));
    if (!data.goals.length) empty(goals, tr("emptyGoals"));
}
function renderAllocation(data: Data, money: (value: number) => string): void {
    const host = el("allocation-chart"); host.replaceChildren();
    const positive = data.positions.filter(position => position.netMinor > 0), total = data.total.assetsMinor;
    if (total <= 0) { empty(host, tr("empty")); return; }
    const parts = ([["account", "account", "var(--chart-worth)"], ["savings", "saving", "var(--chart-income)"], ["loan", "loan", "var(--chart-expense)"]] as const)
        .map(([kind, label, color]) => ({ label: tr(label), color, value: sumMinor(positive.filter(position => position.kind === kind).map(position => position.netMinor)) })).filter(part => part.value > 0);
    const ring = svg("svg", { viewBox: "0 0 120 120", role: "img", "aria-label": tr("allocation") + ": " + parts.map(part => part.label + " " + percent(part.value / total * 100)).join(", ") },
        svg("circle", { cx: 60, cy: 60, r: 47, fill: "none", stroke: "var(--border)", "stroke-width": 12 }));
    let offset = 0;
    const legend = h("div", { class: "allocation-legend" });
    for (const part of parts) {
        const share = part.value / total * 100, gap = parts.length > 1 ? 1 : 0;
        ring.append(svg("circle", { cx: 60, cy: 60, r: 47, fill: "none", stroke: part.color, "stroke-width": 12, pathLength: 100, "stroke-dasharray": Math.max(.5, share - gap) + " 100", "stroke-dashoffset": -offset, transform: "rotate(-90 60 60)" }));
        offset += share;
        const mark = h("i"); mark.style.background = part.color;
        legend.append(h("div", {}, mark, h("span", { text: part.label }), h("strong", { class: "num", text: percent(share) }), h("small", { class: "num private-amount", text: money(part.value) })));
    }
    ring.append(svg("text", { x: 60, y: 65, "text-anchor": "middle", class: "ring-label" }, data.currency));
    host.append(ring, legend);
}
function fact(label: string, value: string, note?: string, secret = false): HTMLElement {
    return h("div", {}, h("dt", { text: label }), h("dd", { class: "num" + (secret ? " private-amount" : ""), text: value }), note !== undefined && h("dd", { class: "muted", text: note }));
}
function renderIntelligence(data: Data, money: (value: number) => string, compact: (value: number) => string): void {
    const periods = data.trend.map(point => monthName(point.month, "short"));
    chart("flow-chart", { label: tr("flow"), periods, format: money, compact, series: [
        { label: tr("income"), color: "var(--chart-income)", kind: "bar", values: data.trend.map(point => point.incomeMinor) },
        { label: tr("expense"), color: "var(--chart-expense)", kind: "bar", values: data.trend.map(point => point.expenseMinor) }] });
    table("trend-table", [tr("monthColumn"), tr("through"), tr("income"), tr("expense"), tr("net"), tr("worth")],
        data.trend.map(point => [point.month, point.through, money(point.incomeMinor), money(point.expenseMinor), money(point.netMinor), money(point.netWorthMinor)]), [2, 3, 4, 5]);
    chart("trend-chart", { label: tr("trend"), periods, format: money, compact, series: [{ label: tr("worth"), color: "var(--chart-worth)", kind: "line", area: true, values: data.trend.map(point => point.netWorthMinor) }],
        still: { label: tr("startLevel"), value: data.trend[0].netWorthMinor } });

    const now = data.asOf.slice(0, 7), { history, stability: facts } = planningBasis(snapshot!, data.currency, data.asOf);
    const stability = el("stability"), projection = el("projection"), future = projectNetWorth(history, data.total.netWorthMinor, now, 6);
    const missing = tr("notEnough") + " " + history.length + "/" + MIN_HISTORY_MONTHS + ".";
    stability.replaceChildren();
    if (!facts) stability.append(h("div", {}, h("dd", { class: "empty-note", text: missing })));
    else stability.append(
        fact(tr("covered"), facts.monthsCovered === null ? "—" : new Intl.NumberFormat(locale).format(facts.monthsCovered) + " " + tr("monthsShort"), facts.monthsCovered === null ? tr("noExpense") : undefined),
        fact(tr("averageIncome"), money(facts.averageIncomeMinor), undefined, true), fact(tr("averageExpense"), money(facts.averageExpenseMinor), undefined, true),
        fact(tr("positive"), facts.positiveMonths + "/" + facts.months), fact(tr("spread"), money(facts.expenseSpreadMinor), undefined, true),
        h("div", {}, h("dd", { class: "muted", text: tr("basis") + ": " + monthName(history[0].month) + " – " + monthName(history[history.length - 1].month) + "." })));
    charts.get("projection-chart")?.(); charts.delete("projection-chart");
    if (!future) projection.replaceChildren(h("p", { class: "empty-note", text: missing }));
    else {
        projection.replaceChildren(h("div", { id: "projection-chart" }), h("p", { class: "muted", text: tr("projectionNote").replace("{avg}", money(future.averageNetMinor)).replace("{low}", money(future.lowestNetMinor)).replace("{high}", money(future.highestNetMinor)) + " " + tr("basis") + ": " + future.basisMonths + "." }));
        const today = data.total.netWorthMinor;
        chart("projection-chart", { label: tr("projection"), format: money, compact, periods: [monthName(now, "short"), ...future.points.map(point => monthName(point.month, "short"))],
            band: { label: tr("projectionRange"), color: "var(--mind)", low: [today, ...future.points.map(point => point.lowMinor)], high: [today, ...future.points.map(point => point.highMinor)] },
            series: [{ label: tr("projectionAverage"), color: "var(--mind)", kind: "line", dashed: true, values: [today, ...future.points.map(point => point.averageMinor)] }] });
    }

    const categories = el("categories"); categories.replaceChildren();
    // Main categories first; what sits below them opens on demand. Every line leads to its records.
    const groups = categoryGroups(data.categories, snapshot!.categories), largest = Math.max(1, ...groups.map(group => Math.abs(group.totalMinor)));
    const line = (label: string, id: string | undefined, amount: number) => h("div", {}, h("a", { href: `./transactions.html?month=${data.month}&category=${encodeURIComponent(id ?? "uncategorized")}`, text: label }), h("strong", { class: "num private-amount", text: money(amount) }));
    for (const group of groups) categories.append(h("div", { class: "entry" }, line(group.name ?? tr("uncategorized"), group.id, group.totalMinor), bar(Math.abs(group.totalMinor) / largest * 100, group.totalMinor < 0 ? "is-refund" : ""),
        group.parts.length > 0 && h("details", { class: "entry-parts" }, h("summary", { text: group.parts.length + " " + tr("subcategories") }), ...group.parts.map(part => line(part.id === group.id ? tr("directly") + " " + part.name : part.name, part.id, part.amountMinor)))));
    if (!data.categories.length) empty(categories, tr("emptySpending"));
    renderAllocation(data, money);
    table("positions", [tr("name"), tr("type"), tr("amount")], data.positions.map(position => [position.kind === "loan" ? position.record.counterparty : position.record.name, tr(position.kind === "savings" ? "saving" : position.kind), money(position.netMinor)]), [2]);
    el("health").replaceChildren(fact(tr("liquid"), money(data.health.liquidNetMinor), undefined, true), fact(tr("savings"), money(data.health.savingsMinor), undefined, true),
        fact(tr("ratio"), percent(data.health.liabilityAssetPercent)), fact(tr("margin"), percent(data.health.netIncomePercent)), fact(tr("exceeded"), String(data.health.budgetsExceeded)), fact(tr("overdue"), String(data.health.overdueItems)));
    awareness.update(snapshot!, data, facts);
}
function render(): void {
    if (!snapshot || !isValidCurrency(currency.value)) { result.hidden = true; return; }
    const data = buildDashboard(snapshot, { currency: currency.value, asOf: localDate(), month: month.value, trendMonths: trend.value === "12" ? 12 : 6 });
    const money = (value: number) => formatDisplayMoney(value, data.currency, lang);
    const digits = new Intl.NumberFormat("en", { style: "currency", currency: data.currency }).resolvedOptions().maximumFractionDigits ?? 0;
    const short = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }), compact = (value: number) => short.format(value / 10 ** digits);
    result.hidden = false; // charts measure their container
    renderHero(data, money); renderEssentials(data, money); renderPeriod(data, money); renderPlans(data, money); renderIntelligence(data, money, compact);
    table("due", [tr("date"), tr("type"), tr("name"), tr("amount")], data.due.map(due => [formatBusinessDate(due.date, lang) + " · " + relative(due.daysRemaining), tr(due.kind), h("a", { href: "./" + destinations[due.kind], text: due.name }), money(due.amountMinor)]), [3]);
    if (!data.due.length) { const cell = el<HTMLTableElement>("due").tBodies[0].insertRow().insertCell(); cell.colSpan = 4; cell.textContent = tr("emptyDue"); }
    if (!seen) { seen = true; result.classList.add("reveal"); window.setTimeout(() => result.classList.remove("reveal"), 1500); }
}
function safeRender(): void { try { render(); status.textContent = ""; } catch (error) { result.hidden = true; status.textContent = localizedError(error, lang); } }
async function refresh(): Promise<void> {
    if (busy) return;
    busy = true; filters.disabled = true; refreshButton.disabled = true; el("welcome").hidden = true;
    // Keep the current figures on screen while refreshing; only the first load shows a skeleton.
    if (!snapshot) { skeleton.hidden = false; status.textContent = ""; }
    try {
        db ??= await openDatabase(); const next = await readDashboardSnapshot(db); snapshot = next;
        const previous = currency.value, codes = dashboardCurrencies(next);
        currency.replaceChildren(...codes.map(code => new Option(code, code)));
        if (isValidCurrency(previous) && codes.includes(previous)) currency.value = previous; else if (codes.includes("VND")) currency.value = "VND";
        month.max = localDate().slice(0, 7); if (!month.value || month.value > month.max) month.value = month.max;
        skeleton.hidden = true;
        if (!codes.length) {
            result.hidden = true; status.textContent = "";
            el("welcome-title").textContent = lang === "en" ? "Start managing your money" : "Bắt đầu quản lý tài chính";
            el("welcome-copy").textContent = lang === "en" ? "Add your first account or restore a backup to see your actual financial overview." : "Thêm tài khoản đầu tiên hoặc khôi phục bản sao để xem tổng quan tài chính thực tế.";
            el("welcome-account").textContent = lang === "en" ? "Add account" : "Thêm tài khoản";
            el("welcome-restore").textContent = lang === "en" ? "Restore backup" : "Khôi phục bản sao";
            el("welcome").hidden = false;
        } else safeRender();
    } catch (error) { snapshot = undefined; skeleton.hidden = true; result.hidden = true; status.textContent = localizedError(error, lang); }
    finally { busy = false; filters.disabled = !snapshot || !currency.value; refreshButton.disabled = false; workspace.setEnabled(!filters.disabled); }
}
for (const control of [currency, month, trend]) control.onchange = () => { if (!busy) safeRender(); };
refreshButton.onclick = () => void refresh();
window.addEventListener("focus", () => void refresh());
window.addEventListener(CALM_EVENT, () => { if (!busy) safeRender(); });
window.addEventListener("pagehide", () => { db?.close(); db = undefined; });
// Links into the system section open it first.
const openTools = () => { if (["#identity-panel", "#ai-panel", "#automation-panel"].includes(location.hash)) { el<HTMLDetailsElement>("system-tools").open = true; document.querySelector(location.hash)?.scrollIntoView(); } };
el("dashboard-account-link").addEventListener("click", () => { el<HTMLDetailsElement>("system-tools").open = true; });
window.addEventListener("hashchange", openTools); openTools();
void refresh();
