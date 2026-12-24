import type { FinanceSnapshot } from "../../application/queries/finance-snapshot";
import type { Account } from "../../domain/finance/account";
import type { CategoryKind, CategoryRecord } from "../../domain/finance/category-catalog";
import { getCurrencyDecimals } from "../../domain/finance/currency.js";
import type { CurrencyCode } from "../../domain/finance/currency";
import type { Transaction } from "../../domain/finance/transaction";
import { readMoney } from "../shared/money-entry.js";
import { plainText, readDate } from "./table-guess.js";
import type { Cell, Columns, DateOrder, PlusMeans, Table } from "./table-guess";

export type RowProblem = "date" | "amount" | "both-sides" | "before-opening" | "future";
export interface TableRow {
    /** Row number as the file shows it, starting at 1. */
    line: number; date: string; kind: CategoryKind; amountMinor: number; note: string;
    categoryId?: string; /** Name written in the file that matches no category here. */ missingCategory?: string;
    problem?: RowProblem; /** What was written where a value could not be read. */ found?: string;
    duplicate?: "transaction" | "transfer"; carriedDate?: true;
}
export interface TableReading { rows: TableRow[]; skipped: number }
export interface ReadOptions { header: number; columns: Columns; order: DateOrder; plus: PlusMeans; account: Account; today: string }

/** A signed amount in minor units, null for an empty cell, undefined when it cannot be read with certainty. */
export function readAmount(value: Cell | undefined, currency: CurrencyCode): number | null | undefined {
    if (value === null || value === undefined || value === "") return null;
    if (value instanceof Date) return undefined;
    const decimals = getCurrencyDecimals(currency);
    if (typeof value === "number") {
        const minor = Math.round(value * 10 ** decimals);
        return Number.isSafeInteger(minor) && Math.abs(value * 10 ** decimals - minor) < 1e-4 ? minor : undefined;
    }
    let text = value.replace(/[−–]/g, "-").trim(), sign = 1;
    if (!text || /^-+$/.test(text)) return null;
    const side = /\s*\b(dr|cr)\.?$/i.exec(text);
    if (side) { sign = side[1].toLowerCase() === "dr" ? -1 : 1; text = text.slice(0, side.index); }
    if (/^\(.*\)$/.test(text)) { sign = -1; text = text.slice(1, -1); }
    if (/\d.*-$/.test(text)) { sign = -1; text = text.slice(0, -1); }
    text = text.replace(/^([+-]?)\s*(vnd|vnđ|usd|eur|jpy|₫|đ|\$|€|¥)\s*/i, "$1").replace(/\s*(vnđ|usd|eur)$/i, "").replace(/^([+-])\s+/, "$1").trim();
    // Statements print whole dong as "1,250,000.00".
    if (decimals === 0) text = text.replace(/(\d)[.,]0{1,2}$/, "$1");
    try { const minor = readMoney(text, currency, "signed"); return minor === 0 ? 0 : sign * minor; } catch { return undefined; }
}

const expenseWords = new Set(["chi", "chi phi", "chi tieu", "tien ra", "ra", "no", "ghi no", "rut", "expense", "debit", "dr", "d", "out", "withdrawal", "-"]);
const incomeWords = new Set(["thu", "thu nhap", "tien vao", "vao", "co", "ghi co", "nap", "gui", "income", "credit", "cr", "c", "in", "deposit", "+"]);
const summary = /^(tong|so du|total|balance|opening balance|closing balance)\b|^cong( phat sinh| ps|\s*:|$)/;
export const nameKey = (value: string): string => plainText(value);

export function readTable(table: Table, options: ReadOptions, snapshot: FinanceSnapshot): TableReading {
    const { columns, account } = options, rows: TableRow[] = []; let skipped = 0, lastDate: string | null = null;
    const categories = new Map<string, CategoryRecord>();
    for (const record of snapshot.categories) if (!record.archived) { const key = record.kind + "|" + nameKey(record.name); if (!categories.has(key)) categories.set(key, record); }
    const active = new Set([...categories.values()].map(record => record.id));
    // The same words were filed somewhere before: the newest choice wins.
    const habits = new Map<string, string>();
    for (const entry of [...snapshot.transactions].sort((a, b) => a.date.localeCompare(b.date)))
        if (entry.categoryId && entry.note.trim() && active.has(entry.categoryId)) habits.set(entry.kind + "|" + nameKey(entry.note), entry.categoryId);

    for (const [index, cells] of table.entries()) {
        if (index <= options.header || cells.every(cell => cell === null || cell === "")) continue;
        const at = (column: number) => column < 0 ? null : cells[column] ?? null, words = (column: number) => { const cell = at(column); return cell === null || cell instanceof Date ? "" : String(cell).replace(/\s+/g, " ").trim(); };
        const amounts = { out: readAmount(at(columns.out), account.currency), in: readAmount(at(columns.in), account.currency), amount: readAmount(at(columns.amount), account.currency) };
        const written = at(columns.date), hasDate = written !== null && String(written).trim() !== "", note = words(columns.note).slice(0, 500);
        let date = readDate(written, options.order), carriedDate: true | undefined;
        const money = Object.values(amounts).some(amount => amount === undefined || (amount !== null && amount !== 0));
        const isSummary = cells.some(cell => typeof cell === "string" && summary.test(plainText(cell)));
        // Titles, totals and footers are not records. A row says so by missing its date or its amount.
        if (!money || (!date && isSummary) || (!hasDate && !lastDate)) { skipped++; continue; }
        // Handwritten sheets often write the day once and list several rows under it.
        if (!hasDate && lastDate) { date = lastDate; carriedDate = true; }
        const row: TableRow = { line: index + 1, date: date ?? "", kind: "expense", amountMinor: 0, note, ...(carriedDate ? { carriedDate } : {}) };
        rows.push(row);
        if (!date) { row.problem = "date"; row.found = words(columns.date); } else lastDate = date;

        const wrong = (["out", "in", "amount"] as const).find(role => amounts[role] === undefined);
        if (wrong) { row.problem ??= "amount"; row.found ??= words(columns[wrong]); continue; }
        if (amounts.out && amounts.in) { row.problem ??= "both-sides"; continue; }
        if (amounts.out || amounts.in) { row.kind = amounts.out ? "expense" : "income"; row.amountMinor = Math.abs((amounts.out || amounts.in)!); }
        else {
            const signed = amounts.amount!, kind = plainText(at(columns.kind));
            row.amountMinor = Math.abs(signed);
            row.kind = expenseWords.has(kind) ? "expense" : incomeWords.has(kind) ? "income" : (signed > 0) === (options.plus === "in") ? "income" : "expense";
        }
        const category = words(columns.category), known = category ? categories.get(row.kind + "|" + nameKey(category)) : undefined;
        if (known) row.categoryId = known.id;
        else {
            if (category) row.missingCategory = category.slice(0, 80);
            const habit = note && habits.get(row.kind + "|" + nameKey(note)); if (habit) row.categoryId = habit;
        }
        if (!row.problem && row.date > options.today) row.problem = "future";
        if (!row.problem && row.date < account.openingBalanceDate) row.problem = "before-opening";
    }
    markDuplicates(rows, account, snapshot);
    return { rows, skipped };
}

/** Same wallet, day, direction and amount. Each existing record answers for one row only. */
function markDuplicates(rows: readonly TableRow[], account: Account, snapshot: FinanceSnapshot): void {
    const key = (kind: CategoryKind, date: string, amount: number) => kind + "|" + date + "|" + amount;
    const records = new Map<string, number>(), transfers = new Map<string, number>(), add = (map: Map<string, number>, id: string) => map.set(id, (map.get(id) ?? 0) + 1);
    for (const entry of snapshot.transactions) if (entry.accountId === account.id) add(records, key(entry.refundOfId ? "income" : entry.kind, entry.date, entry.amountMinor));
    for (const transfer of snapshot.transfers) {
        if (transfer.fromAccountId === account.id) add(transfers, key("expense", transfer.date, transfer.amountMinor));
        if (transfer.toAccountId === account.id) add(transfers, key("income", transfer.date, transfer.amountMinor));
    }
    for (const row of rows) {
        if (row.problem) continue;
        const id = key(row.kind, row.date, row.amountMinor);
        for (const [map, name] of [[records, "transaction"], [transfers, "transfer"]] as const) {
            const left = map.get(id) ?? 0; if (!left) continue;
            map.set(id, left - 1); row.duplicate = name; break;
        }
    }
}

export const toTransaction = (row: TableRow, accountId: string): Transaction => ({
    id: crypto.randomUUID(), accountId, kind: row.kind, amountMinor: row.amountMinor, date: row.date, note: row.note, ...(row.categoryId ? { categoryId: row.categoryId } : {}),
});
