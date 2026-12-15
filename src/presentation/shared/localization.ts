import { formatMoney } from "../../domain/finance/money.js";
import type { CurrencyCode } from "../../domain/finance/currency";
import { DomainError } from "../../domain/finance/errors.js";
import type { DomainErrorCode } from "../../domain/finance/errors";
import { isISODate } from "../../domain/finance/validation.js";

export const languages = ["vi", "en"] as const;
export type Language = typeof languages[number];

const STORAGE_KEY = "mafiko.preferences.language";
const catalogs = {
    vi: {
        home: "Trang chủ", accounts: "Tài khoản", transactions: "Thu chi",
        budgets: "Ngân sách", loans: "Vay và cho vay", savings: "Tiết kiệm", goals: "Mục tiêu", recurring: "Định kỳ", adjustments: "Điều chỉnh", categories: "Danh mục",
        history: "Lịch sử / Thùng rác", recover: "Khôi phục", audit: "Lịch sử thay đổi",
        deleted: "Bản ghi có thể khôi phục", confirmRecover: "Khôi phục bản ghi này? Số dư và báo cáo có thể thay đổi.",
        recovered: "Đã khôi phục.", refresh: "Tải lại", empty: "Không có dữ liệu.",
        integrity: "Kiểm tra dữ liệu", language: "Ngôn ngữ", auto: "Tự động",
        title: "Quản lý tài chính cá nhân", description: "Dữ liệu được lưu trên thiết bị này.",
        inspect: "Kiểm tra sổ", running: "Đang kiểm tra...", healthy: "Không phát hiện lỗi trong các kiểm tra hiện có.",
        failed: "Phát hiện vấn đề cần xử lý.", missingMetadata: "Bản ghi chưa có đầy đủ metadata",
        records: "Bản ghi", counts: "Số lượng theo nhóm dữ liệu",
        note: "Các trang nghiệp vụ đang được chuyển dần sang hệ thống ngôn ngữ chung.",
        noRepair: "Chỉ kiểm tra, không tự sửa hoặc xóa dữ liệu.",
        error: "Không thực hiện được thao tác.",
    },
    en: {
        home: "Home", accounts: "Accounts", transactions: "Transactions",
        budgets: "Budgets", loans: "Loans", savings: "Savings", goals: "Goals", recurring: "Recurring", adjustments: "Adjustments", categories: "Categories",
        history: "History / Trash", recover: "Recover", audit: "Change history",
        deleted: "Recoverable records", confirmRecover: "Recover this record? Balances and reports may change.",
        recovered: "Recovered.", refresh: "Refresh", empty: "No records.",
        integrity: "Data integrity", language: "Language", auto: "Automatic",
        title: "Personal finance", description: "Your data is stored on this device.",
        inspect: "Check ledger", running: "Checking...", healthy: "No problems found by the available checks.",
        failed: "Problems were found.", missingMetadata: "Records without complete metadata",
        records: "Records", counts: "Record counts by store",
        note: "Existing financial screens are being migrated to the shared localization system.",
        noRepair: "Read-only check. No automatic repair or deletion.",
        error: "The operation could not be completed.",
    },
} as const;
export type MessageKey = keyof typeof catalogs.vi;

export function resolveLanguage(preference: unknown, browserLanguages: readonly string[] = []): Language {
    if (preference === "vi" || preference === "en") return preference;
    for (const tag of browserLanguages) {
        const primary = tag.toLowerCase().split(/[-_]/)[0];
        if (primary === "vi" || primary === "en") return primary;
    }
    return "vi";
}

export function readLanguagePreference(): Language | "auto" {
    try {
        const value = globalThis.localStorage?.getItem(STORAGE_KEY);
        return value === "vi" || value === "en" ? value : "auto";
    } catch { return "auto"; }
}
export function saveLanguagePreference(value: Language | "auto"): void {
    try { globalThis.localStorage?.setItem(STORAGE_KEY, value); } catch { /* private browsing */ }
}
export function currentLanguage(): Language {
    return resolveLanguage(readLanguagePreference(), globalThis.navigator?.languages ?? []);
}
export function translate(key: MessageKey, language: Language = currentLanguage()): string {
    return catalogs[language][key] ?? catalogs.vi[key];
}
export function localeFor(language: Language): string {
    return language === "en" ? "en-US" : "vi-VN";
}
export function formatDisplayMoney(amountMinor: number, currency: CurrencyCode, language: Language = currentLanguage()): string {
    return formatMoney(amountMinor, currency, localeFor(language));
}

// A financial effective date is calendar data, never shifted by timezone.
export function formatBusinessDate(date: string, language: Language = currentLanguage()): string {
    if (!isISODate(date)) throw new DomainError("INVALID_DATE");
    return new Intl.DateTimeFormat(localeFor(language), {
        dateStyle: "medium", timeZone: "UTC",
    }).format(new Date(date + "T00:00:00.000Z"));
}
export function formatSystemTime(timestamp: string, timeZone: string, language: Language = currentLanguage()): string {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) throw new DomainError("INVALID_DATE");
    return new Intl.DateTimeFormat(localeFor(language), {
        dateStyle: "medium", timeStyle: "medium", timeZone,
    }).format(date);
}

const enErrors: Record<DomainErrorCode, string> = {
    INVALID_AMOUNT: "Invalid amount.", INVALID_DATE: "Invalid date.", INVALID_ACCOUNT: "Invalid account.",
    INVALID_TRANSACTION: "Invalid transaction.", INVALID_TRANSFER: "Invalid transfer.", INVALID_BUDGET: "Invalid budget.",
    INVALID_LOAN: "Invalid loan.", INVALID_LOAN_PAYMENT: "Invalid loan payment.",
    INVALID_SAVINGS: "Invalid savings plan.", INVALID_SAVINGS_MOVEMENT: "Invalid savings movement.",
    INVALID_BACKUP: "Invalid backup.", UNKNOWN_CURRENCY: "Unknown currency.",
    CURRENCY_MISMATCH: "Currency mismatch.", SAME_ACCOUNT: "Source and destination must differ.",
    MONEY_OVERFLOW: "Amount exceeds the safe range.", MONEY_FORMAT: "Invalid amount format.",
    MONEY_PRECISION: "Invalid currency precision.", INVALID_RATIO: "Invalid ratio.",
    ACCOUNT_NOT_FOUND: "Account not found.", RECORD_NOT_FOUND: "Record not found.",
    RECORD_CONFLICT: "The record has changed.", UNBALANCED_LEDGER_EVENT: "Unbalanced ledger event.",
    LEDGER_POSITION_MISMATCH: "Ledger position mismatch.", INVALID_CATEGORY: "Invalid category.",
    CATEGORY_NOT_FOUND: "Category not found.", CATEGORY_CONFLICT: "Duplicate category ID or name.",
    CATEGORY_ARCHIVED: "Category is archived.", CATEGORY_PROTECTED: "Protected system category.",
};

export function localizedError(error: unknown, language: Language = currentLanguage()): string {
    if (error instanceof DomainError) return language === "en" ? enErrors[error.code] : error.message;
    // Existing detailed errors remain available; do not hide failure reasons.
    return error instanceof Error ? error.message : translate("error", language);
}
