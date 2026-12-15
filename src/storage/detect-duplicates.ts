import type { Transaction } from "../domain/finance/transaction";
import type { Transfer } from "../domain/finance/transfer";
import type { FinanceBackup } from "./backup";
import type { ImportRow } from "./import-csv";

function comparableNote(note: string): string {
    return /^\s*[=+\-@]/.test(note) || /^[\t\r\n]/.test(note)
        ? `'${note}`
        : note;
}

function transactionKey(t: Transaction): string {
    return JSON.stringify([
        "transaction",
        t.accountId,
        t.kind,
        t.date,
        t.amountMinor,
        comparableNote(t.note),
        t.categoryId ?? null,
        t.refundOfId ?? null,
        t.allocations?.map(p=>[p.categoryId??null,p.amountMinor]) ?? null,
    ]);
}

function transferKey(t: Transfer): string {
    return JSON.stringify([
        "transfer",
        t.fromAccountId,
        t.toAccountId,
        t.currency,
        t.date,
        t.amountMinor,
        comparableNote(t.note),
    ]);
}

// Legacy files have no record identity. Match each existing occurrence at most
// once; do not collapse identical rows within a file.
export function detectDuplicates(
    rows: ImportRow[],
    backup: FinanceBackup,
    reservedIds: ReadonlySet<string> = new Set(),
): Map<number, string> {
    const counts = new Map<string, number>();
    const duplicates = new Map<number, string>();
    function add(key: string) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const t of backup.transactions) {
        if (!reservedIds.has(JSON.stringify(["transaction", t.id]))) add(transactionKey(t));
    }
    for (const t of backup.transfers) {
        if (!reservedIds.has(JSON.stringify(["transfer", t.id]))) add(transferKey(t));
    }
    for (const row of rows) {
        const key = row.type === "transaction" ? transactionKey(row.data) : transferKey(row.data);
        const count = counts.get(key) ?? 0;
        if (count > 0) {
            counts.set(key, count - 1);
            duplicates.set(row.rowNumber, "Nghi trùng nội dung (file cũ không có ID)");
        }
    }
    return duplicates;
}
