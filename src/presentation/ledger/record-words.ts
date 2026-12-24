import type { CategoryRecord } from "../../domain/finance/category-catalog";
import type { Account } from "../../domain/finance/account";
import { isValidCurrency } from "../../domain/finance/currency.js";
import type { SupportedCurrencyCode } from "../../domain/finance/currency";
import { isISODate } from "../../domain/finance/validation.js";
import type { FinanceStore, HistoricalRecord, HistoryEntry } from "../../storage/record-history";
import { displayDate, formatDisplayMoney } from "../shared/localization.js";
import type { Language } from "../shared/localization";

type Row = Record<string, unknown>;
type Pair = [vi: string, en: string];
export interface RecordNames { accounts: ReadonlyMap<string, Account>; categories: ReadonlyMap<string, CategoryRecord>; loans?: ReadonlyMap<string, string>; plans?: ReadonlyMap<string, string> }

export const storeNames: Record<FinanceStore, Pair> = {
    accounts: ["Tài khoản", "Account"], transactions: ["Giao dịch", "Transaction"], transfers: ["Chuyển tiền", "Transfer"], budgets: ["Ngân sách", "Budget"], loans: ["Khoản vay", "Loan"],
    loanPayments: ["Thanh toán vay", "Loan payment"], savingsPlans: ["Sổ tiết kiệm", "Savings plan"], savingsMovements: ["Biến động tiết kiệm", "Savings movement"], categories: ["Danh mục", "Category"], goals: ["Mục tiêu", "Goal"], recurringRules: ["Lịch định kỳ", "Schedule"],
};
/** Fields worth showing to a person, in reading order. Everything else stays in the technical view. */
const fields: Record<string, Pair> = {
    name: ["Tên", "Name"], counterparty: ["Đối tác", "Counterparty"], kind: ["Loại", "Type"], direction: ["Loại", "Type"], amountMinor: ["Số tiền", "Amount"], limitMinor: ["Hạn mức", "Limit"], targetMinor: ["Mục tiêu", "Target"], manualMinor: ["Đã tích lũy", "Saved"], principalMinor: ["Tiền gốc", "Principal"], interestMinor: ["Tiền lãi", "Interest"], feeMinor: ["Phí", "Fees"], initialMinor: ["Gốc ban đầu", "Initial principal"], openingBalanceMinor: ["Số dư đầu kỳ", "Opening balance"],
    accountId: ["Ví", "Wallet"], fromAccountId: ["Từ ví", "From"], toAccountId: ["Đến ví", "To"], categoryId: ["Danh mục", "Category"], parentId: ["Danh mục cha", "Parent category"], date: ["Ngày", "Date"], month: ["Tháng", "Month"], startDate: ["Bắt đầu", "Start"], dueDate: ["Đáo hạn", "Due"], maturityDate: ["Đáo hạn", "Maturity"], endDate: ["Kết thúc", "End"], deadline: ["Hạn", "Deadline"],
    annualRateBps: ["Lãi suất năm", "Annual rate"], frequency: ["Chu kỳ", "Frequency"], cursor: ["Số kỳ đã xử lý", "Occurrences handled"], paused: ["Tạm dừng", "Paused"], archived: ["Lưu trữ", "Archived"], status: ["Trạng thái", "State"], includeChildren: ["Tính cả danh mục con", "Includes sub-categories"], allocations: ["Chia danh mục", "Split"], note: ["Ghi chú", "Note"],
};
const words: Record<string, Pair> = {
    expense: ["Chi", "Expense"], income: ["Thu", "Income"], borrowed: ["Mình vay", "Borrowed"], lent: ["Mình cho vay", "Lent"], cash: ["Tiền mặt", "Cash"], bank: ["Ngân hàng", "Bank"], e_wallet: ["Ví điện tử", "E-wallet"], credit_card: ["Thẻ tín dụng", "Credit card"], frozen: ["Tạm khóa", "Frozen"], closed: ["Đã đóng", "Closed"],
    daily: ["Hàng ngày", "Daily"], weekly: ["Hàng tuần", "Weekly"], monthly: ["Hàng tháng", "Monthly"], yearly: ["Hàng năm", "Yearly"], fixed: ["Có kỳ hạn", "Fixed term"], flexible: ["Không kỳ hạn", "Flexible"], deposit: ["Gửi thêm", "Deposit"], withdrawal: ["Rút", "Withdrawal"], interestCash: ["Lãi nhận vào ví", "Interest received"], interestCapitalized: ["Lãi nhập gốc", "Interest capitalized"],
};
const pick = (pair: Pair, language: Language) => pair[language === "en" ? 1 : 0];

function currencyOf(row: Row, names: RecordNames): SupportedCurrencyCode {
    const own = row.currency, wallet = names.accounts.get(String(row.accountId))?.currency;
    return typeof own === "string" && isValidCurrency(own) ? own : wallet && isValidCurrency(wallet) ? wallet : "VND";
}
function show(key: string, value: unknown, row: Row, names: RecordNames, language: Language): string {
    if (value === undefined || value === null || value === "") return "—";
    if (key.endsWith("Minor") && typeof value === "number") return formatDisplayMoney(value, currencyOf(row, names), language);
    if (/^(accountId|fromAccountId|toAccountId)$/.test(key)) return names.accounts.get(String(value))?.name ?? String(value);
    if (key === "categoryId" || key === "parentId") return names.categories.get(String(value))?.name ?? String(value);
    if (key === "annualRateBps") return Number(value) / 100 + "%";
    if (key === "allocations" && Array.isArray(value)) return value.map(part => show("categoryId", part.categoryId, row, names, language) + " " + show("amountMinor", part.amountMinor, row, names, language)).join(", ");
    if (typeof value === "boolean") return value ? language === "en" ? "Yes" : "Có" : language === "en" ? "No" : "Không";
    if (typeof value === "string" && isISODate(value)) return displayDate(value, language);
    return typeof value === "string" && Object.hasOwn(words, value) && ["kind", "direction", "status", "frequency"].includes(key) ? pick(words[value], language) : String(value);
}
/** One line that tells a person which record this is. */
export function recordTitle(store: FinanceStore, record: HistoricalRecord, names: RecordNames, language: Language): string {
    const row = record as unknown as Row, value = (key: string) => row[key] === undefined || row[key] === "" ? "" : show(key, row[key], row, names, language);
    const linked = store === "loanPayments" ? names.loans?.get(String(row.loanId)) : store === "savingsMovements" ? names.plans?.get(String(row.savingsId)) : undefined;
    const main = value("name") || value("counterparty") || linked || value("note") || value("categoryId") || (store === "transfers" ? value("fromAccountId") + " → " + value("toAccountId") : "");
    const amount = store === "loanPayments" ? formatDisplayMoney(["principalMinor", "interestMinor", "feeMinor"].reduce((sum, key) => sum + (Number(row[key]) || 0), 0), currencyOf(row, names), language)
        : value("amountMinor") || value("limitMinor") || value("targetMinor") || value("principalMinor") || value("initialMinor") || value("openingBalanceMinor");
    return [pick(storeNames[store], language), main, amount, value("date") || value("month")].filter(Boolean).join(" · ");
}
export interface FieldChange { label: string; before: string; after: string }
/** What an update really changed, in the person's words. */
export function recordChanges(entry: Pick<HistoryEntry, "before" | "after">, names: RecordNames, language: Language): FieldChange[] {
    const before = (entry.before ?? {}) as unknown as Row, after = (entry.after ?? {}) as unknown as Row;
    return Object.keys(fields).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map(key => ({ label: pick(fields[key], language), before: show(key, before[key], before, names, language), after: show(key, after[key], after, names, language) }));
}
