import { BACKUP_FORMAT_VERSION, BACKUP_STORES } from "./backup.js";
import { createDefaultCategories } from "../domain/finance/category-catalog.js";
import { DomainError } from "../domain/finance/errors.js";

export type BackupVersion = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | typeof BACKUP_FORMAT_VERSION;
type StoreName = typeof BACKUP_STORES[number];
type RawBackup = Record<string, unknown>;

export type CurrentBackupCandidate = {
    app: "MafiKO";
    formatVersion: typeof BACKUP_FORMAT_VERSION;
    exportedAt: string;
} & Record<StoreName, unknown[]>;

function invalid(message: string): never {
    throw new DomainError("INVALID_BACKUP", message);
}

function isRecord(value: unknown): value is RawBackup {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBackupVersion(value: unknown): value is BackupVersion {
    return typeof value === "number" && Number.isInteger(value) &&
        value >= 1 && value <= BACKUP_FORMAT_VERSION;
}

const introducedIn: Record<StoreName, BackupVersion> = {
    accounts: 1, transactions: 1, transfers: 1,
    budgets: 2,
    loans: 3, loanPayments: 3,
    savingsPlans: 4, savingsMovements: 4,
    categories: 5, recordHistory: 6, goals: 7, recurringRules: 8,
};

function checkVersionShape(data: RawBackup, version: BackupVersion): void {
    for (const name of BACKUP_STORES) {
        const value = data[name];
        if (introducedIn[name] <= version) {
            if (!Array.isArray(value)) invalid("Bản sao thiếu hoặc sai danh sách " + name + ".");
        } else if (value !== undefined && (!Array.isArray(value) || value.length !== 0)) {
            invalid("Bản sao v" + version + " chứa dữ liệu không thuộc phiên bản: " + name + ".");
        }
    }
}

function migrateOne(data: RawBackup, version: BackupVersion): RawBackup {
    switch (version) {
        case 1: return { ...data, formatVersion: 2, budgets: [] };
        case 2: return { ...data, formatVersion: 3, loans: [], loanPayments: [] };
        case 3: return { ...data, formatVersion: 4, savingsPlans: [], savingsMovements: [] };
        case 4: return { ...data, formatVersion: 5, categories: createDefaultCategories() };
        case 5: return { ...data, formatVersion: 6, recordHistory: [] };
        case 6: return { ...data, formatVersion: 7, goals: [] };
        case 7: return { ...data, formatVersion: 8, recurringRules: [] };
        case 8: return { ...data, formatVersion: 9 };
        default: return invalid("Không có migration cho phiên bản " + version + ".");
    }
}

// Pure envelope migration. Existing records and amounts are never modified.
export function migrateBackup(input: unknown): {
    sourceVersion: BackupVersion;
    data: CurrentBackupCandidate;
} {
    if (!isRecord(input) || input.app !== "MafiKO") {
        return invalid("Sai định dạng bản sao MafiKO.");
    }
    if (!isBackupVersion(input.formatVersion)) {
        return invalid("Phiên bản bản sao không được hỗ trợ.");
    }
    if (typeof input.exportedAt !== "string" || !Number.isFinite(Date.parse(input.exportedAt))) {
        return invalid("Ngày xuất bản sao không hợp lệ.");
    }

    const sourceVersion = input.formatVersion;
    if (sourceVersion < 9 && Array.isArray(input.transactions) && input.transactions.some(t => isRecord(t) && (t.refundOfId !== undefined || t.allocations !== undefined)))
        invalid("Giao dịch hoàn tiền/chia danh mục yêu cầu backup v9.");
    let version: BackupVersion = sourceVersion;
    let data = input;

    checkVersionShape(data, version);
    while (version < BACKUP_FORMAT_VERSION) {
        data = migrateOne(data, version);
        const next = data.formatVersion;
        if (!isBackupVersion(next) || next !== version + 1) {
            return invalid("Migration không tăng đúng một phiên bản.");
        }
        version = next;
        checkVersionShape(data, version);
    }

    const current = {
        app: "MafiKO" as const,
        formatVersion: BACKUP_FORMAT_VERSION,
        exportedAt: input.exportedAt,
        accounts: data.accounts, transactions: data.transactions, transfers: data.transfers,
        budgets: data.budgets, loans: data.loans, loanPayments: data.loanPayments,
        savingsPlans: data.savingsPlans, savingsMovements: data.savingsMovements,
        categories: data.categories, recordHistory: data.recordHistory, goals: data.goals, recurringRules: data.recurringRules,
    };
    // All backup arrays were checked by checkVersionShape.
    return { sourceVersion, data: current as CurrentBackupCandidate };
}
