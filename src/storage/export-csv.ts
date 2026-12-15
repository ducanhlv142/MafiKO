import type { FinanceBackup } from "./backup";
import { createCategoryCatalog } from "../domain/finance/category-catalog.js";
import { getCategoryExportLabel } from "../domain/finance/category-exchange.js";
import { minorToDecimalString } from "../domain/finance/money.js";
import { CSV_V3_HEADER, CSV_V4_HEADER, encodeCsvText, quoteCsvCell } from "./csv-format.js";

export function createLedgerCsv(backup: FinanceBackup): string {
    const catalog = createCategoryCatalog(backup.categories);
    const accounts = new Map(backup.accounts.map(a => [a.id, a]));

    function getAccount(id: string) {
        const account = accounts.get(id);
        if (!account) throw new Error("Không tìm thấy tài khoản " + id + ".");
        return account;
    }

    const rows: string[][] = [];
    const advanced = backup.transactions.some(t => t.refundOfId !== undefined || t.allocations !== undefined);

    for (const t of backup.transactions) {
        const account = getAccount(t.accountId);
        const expense = t.kind === "expense";
        rows.push([
            t.date,
            expense ? "Chi" : "Thu",
            expense ? account.name : "",
            expense ? "" : account.name,
            getCategoryExportLabel(catalog, t.kind, t.categoryId),
            minorToDecimalString(t.amountMinor, account.currency),
            account.currency,
            t.note,
            t.categoryId ?? "",
            t.id,
            expense ? account.id : "",
            expense ? "" : account.id,
            ...(advanced ? [t.refundOfId ?? "", t.allocations ? JSON.stringify(t.allocations) : ""] : []),
        ]);
    }

    for (const t of backup.transfers) {
        rows.push([
            t.date, "Chuyển tiền",
            getAccount(t.fromAccountId).name,
            getAccount(t.toAccountId).name,
            "",
            minorToDecimalString(t.amountMinor, t.currency),
            t.currency, t.note, "", t.id, t.fromAccountId, t.toAccountId,
            ...(advanced ? ["", ""] : []),
        ]);
    }

    rows.sort((a, b) => a[0].localeCompare(b[0]));
    return "\uFEFF" + [
        (advanced ? CSV_V4_HEADER : CSV_V3_HEADER).map(quoteCsvCell).join(","),
        ...rows.map(row => row.map(value => quoteCsvCell(encodeCsvText(value))).join(",")),
    ].join("\r\n");
}
