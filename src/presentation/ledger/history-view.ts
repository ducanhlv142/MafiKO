import type { Account } from "../../domain/finance/account";
import type { CategoryCatalog } from "../../domain/finance/category-catalog";
import { h } from "../shared/dom.js";
import { currentLanguage, formatDisplayMoney, localeFor } from "../shared/localization.js";
import { uiIcon } from "../shared/ui-icons.js";
import { uiText } from "../shared/workspace-localization.js";
import { cashFor, historyTotals } from "./history-rows.js";
import type { CurrencyTotals, HistoryRow } from "./history-rows";

export interface RowNames { accounts: ReadonlyMap<string, Account>; catalog: CategoryCatalog }
const language = currentLanguage();
const previousDay = (day: string) => new Date(Date.parse(day + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10);

export function dayHeading(date: string, today: string): string {
    const day = new Date(date + "T00:00:00Z"), options = { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" } as const;
    const plain = new Intl.DateTimeFormat(language === "en" ? "en-GB" : localeFor(language), options).format(day);
    const name = date === today ? uiText("Hôm nay", "Today") : date === previousDay(today) ? uiText("Hôm qua", "Yesterday") : new Intl.DateTimeFormat(localeFor(language), { timeZone: "UTC", weekday: "long" }).format(day);
    return name + ", " + plain;
}
function savingsLabel(row: HistoryRow): string {
    switch (row.movement?.kind) {
        case undefined: return uiText("Mở sổ tiết kiệm", "Savings plan opened");
        case "deposit": return uiText("Gửi thêm tiết kiệm", "Savings deposit");
        case "withdrawal": return uiText("Rút tiền tiết kiệm", "Savings withdrawal");
        case "interestCash": return uiText("Nhận lãi tiết kiệm", "Savings interest received");
        default: return uiText("Nhập lãi vào sổ (không đổi số dư ví)", "Interest capitalized (wallet balance unchanged)");
    }
}
function categoryLabel(row: HistoryRow, catalog: CategoryCatalog): string {
    const entry = row.entry!;
    if (entry.allocations) return uiText(`Chia ${entry.allocations.length} danh mục`, `Split into ${entry.allocations.length} categories`);
    if (entry.categoryId === undefined) return uiText("Chưa phân loại", "Uncategorized");
    // The full path, so "Ăn uống / Ăn sáng" is never mistaken for another "Ăn sáng".
    const names: string[] = [];
    for (let id: string | undefined = entry.categoryId, step = 0; id !== undefined && step < 10; step++) { names.unshift(catalog.getLabel(id)); id = catalog.get(id)?.parentId; }
    return names.join(" / ");
}
const walletName = (names: RowNames, id: string) => names.accounts.get(id)?.name ?? id;

export function rowText(row: HistoryRow, names: RowNames): { title: string; detail: string } {
    if (row.entry) {
        const category = categoryLabel(row, names.catalog), detail = [row.kind === "refund" ? uiText("Hoàn tiền", "Refund") : "", row.note ? category : "", walletName(names, row.entry.accountId)];
        return { title: row.note || category, detail: detail.filter(Boolean).join(" · ") };
    }
    if (row.transfer) return { title: row.note || uiText("Chuyển tiền", "Transfer"), detail: walletName(names, row.transfer.fromAccountId) + " → " + walletName(names, row.transfer.toAccountId) };
    const wallet = walletName(names, row.accountIds[0]);
    if (row.loan) {
        const borrowed = row.loan.direction === "borrowed";
        const label = row.payment ? borrowed ? uiText("Trả nợ", "Repay loan") : uiText("Thu hồi nợ", "Recover loan") : borrowed ? uiText("Nhận tiền vay", "Loan received") : uiText("Cho vay", "Loan issued");
        const parts = row.payment ? [[uiText("Gốc", "Principal"), row.payment.principalMinor], [uiText("Lãi", "Interest"), row.payment.interestMinor], [uiText("Phí", "Fees"), row.payment.feeMinor]].filter(([, value]) => value !== 0).map(([name, value]) => name + " " + formatDisplayMoney(value as number, row.currency)) : [];
        return { title: label + " · " + row.note, detail: [...parts, wallet].join(" · ") };
    }
    return { title: savingsLabel(row) + " · " + row.note, detail: [row.movement?.note, wallet].filter(Boolean).join(" · ") };
}
/** Everything a search may match, including dates in both everyday and ISO form. */
export function rowSearchText(row: HistoryRow, names: RowNames): string {
    const { title, detail } = rowText(row, names), [year, month, day] = row.date.split("-");
    return [title, detail, row.date, `${day}/${month}/${year}`, `${Number(day)}/${Number(month)}`, Math.abs(row.cashMinor), formatDisplayMoney(Math.abs(row.cashMinor), row.currency)].join(" ");
}
export const totalsText = (totals: readonly CurrencyTotals[]): string => totals.flatMap(({ currency, incomeMinor, expenseMinor }) => [
    expenseMinor !== 0 ? uiText("Chi ", "Spent ") + formatDisplayMoney(expenseMinor, currency) : "",
    incomeMinor !== 0 ? uiText("Thu ", "Received ") + formatDisplayMoney(incomeMinor, currency) : "",
]).filter(Boolean).join(" · ");

const icons = { expense: "expense", income: "income", refund: "income", transfer: "arrows", loan: "loan", savings: "saving" } as const;
export interface HistoryViewOptions { names: RowNames; wallet: string; today: string; limit: number; categories?: ReadonlySet<string>; open(row: HistoryRow): void; extra?(row: HistoryRow): Node | undefined }

/** Groups matching records by day. Day totals cover the whole day, also when only part of it is on screen. */
export function drawHistory(target: HTMLElement, rows: readonly HistoryRow[], options: HistoryViewOptions): void {
    const byDay = new Map<string, HistoryRow[]>();
    for (const row of rows) { const day = byDay.get(row.date); if (day) day.push(row); else byDay.set(row.date, [row]); }
    let room = options.limit;
    const sections: HTMLElement[] = [];
    for (const [date, day] of byDay) {
        if (room <= 0) break;
        const list = h("ul", {}, ...day.slice(0, room).map(row => drawRow(row, options)));
        sections.push(h("section", { class: "ledger-day" }, h("h3", {}, h("span", { text: dayHeading(date, options.today) }), h("small", { class: "num private-amount", text: totalsText(historyTotals(day, options.categories)) })), list));
        room -= day.length;
    }
    target.replaceChildren(...sections);
}
function drawRow(row: HistoryRow, options: HistoryViewOptions): HTMLLIElement {
    const { title, detail } = rowText(row, options.names), cash = cashFor(row, options.wallet), sign = cash === undefined || cash === 0 ? "" : cash > 0 ? "+" : "−";
    const amount = h("strong", { class: "ledger-amount num private-amount", "data-sign": cash === undefined || row.kind === "transfer" ? "none" : cash > 0 ? "in" : cash < 0 ? "out" : "none", text: sign + formatDisplayMoney(Math.abs(row.kind === "savings" && row.cashMinor === 0 ? row.movement?.amountMinor ?? 0 : row.cashMinor), row.currency) });
    const inside = [h("span", { class: "ledger-icon", "data-kind": row.kind, "aria-hidden": "true" }, uiIcon(icons[row.kind])), h("span", { class: "ledger-row-text" }, h("strong", { text: title }), h("small", { text: detail })), amount];
    const page = row.loan ? "./loans.html" : row.plan ? "./savings.html" : undefined;
    const body = page ? h("a", { class: "ledger-open", href: page }, ...inside) : h("button", { type: "button", class: "ledger-open", "data-id": row.id, "aria-haspopup": "dialog" }, ...inside);
    if (body instanceof HTMLButtonElement) body.onclick = () => options.open(row);
    const extra = options.extra?.(row);
    return h("li", {}, body, extra && h("div", { class: "ledger-extra" }, extra));
}
