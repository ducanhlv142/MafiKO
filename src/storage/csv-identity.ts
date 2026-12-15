import { latestHistory } from "./record-history.js";
import type { ImportRow } from "./import-csv";
import type { FinanceBackup } from "./backup";
import { detectDuplicates } from "./detect-duplicates.js";

// IDs are scoped by record type, matching the existing IndexedDB stores.
function identity(row: ImportRow): string {
    return JSON.stringify([row.type, row.data.id]);
}

function signature(row: ImportRow): string {
    if (row.type === "transaction") {
        const t = row.data;
        return JSON.stringify([t.accountId, t.kind, t.date, t.amountMinor, t.note, t.categoryId ?? null, t.refundOfId ?? null, t.allocations?.map(p=>[p.categoryId??null,p.amountMinor]) ?? null]);
    }
    const t = row.data;
    return JSON.stringify([t.fromAccountId, t.toAccountId, t.currency, t.date, t.amountMinor, t.note]);
}

export function analyzeImportIdentity<T extends ImportRow>(rows: T[], backup: FinanceBackup) {
    // Old files have no stable record ID and retain the previous heuristic.
    const duplicates = new Map<number, string>();
    const reservedIds = new Set<string>();
    const deleted = latestHistory(backup.recordHistory);
    const conflicts = new Map<number, string>();
    const existing = new Map<string, string>();
    const seen = new Map<string, string>();

    for (const data of backup.transactions) {
        const row: ImportRow = { rowNumber: 0, type: "transaction", data };
        existing.set(identity(row), signature(row));
    }
    for (const data of backup.transfers) {
        const row: ImportRow = { rowNumber: 0, type: "transfer", data };
        existing.set(identity(row), signature(row));
    }

    for (const row of rows) {
        if (!row.stableIdentity) continue;
        const key = identity(row);
        const store = row.type === "transaction" ? "transactions" : "transfers";
        if (deleted.get(JSON.stringify([store, row.data.id]))?.operation === "delete") {
            conflicts.set(row.rowNumber, "ID thuộc bản ghi đã xóa. Hãy khôi phục từ lịch sử thay vì nhập lại.");
            continue;
        }
        const value = signature(row);
        const previous = existing.get(key) ?? seen.get(key);

        if (previous !== undefined) {
            if (previous === value) {
                duplicates.set(row.rowNumber, "Trùng ID gốc");
                if (existing.has(key)) reservedIds.add(key);
            } else {
                conflicts.set(row.rowNumber, "Xung đột ID: nội dung giao dịch khác nhau.");
            }
        }
        if (!seen.has(key)) seen.set(key, value);
    }

    for (const [rowNumber, message] of detectDuplicates(rows.filter(row => !row.stableIdentity), backup, reservedIds)) {
        duplicates.set(rowNumber, message);
    }

    const newRows = rows.filter(row =>
        !duplicates.has(row.rowNumber) && !conflicts.has(row.rowNumber)
    );
    return { duplicates, conflicts, newRows };
}

// Preserve the existing CSV-facing API for consumers.
export const analyzeCsvIdentity = analyzeImportIdentity;

// Legacy IDs are generated on each parse; v3 IDs must remain part of the lease.
export function csvPreviewFingerprint(rows: ImportRow[]): string {
    return JSON.stringify(rows.map(row => [
        row.rowNumber,
        row.type,
        row.stableIdentity ? row.data.id : null,
        signature(row),
    ]));
}
