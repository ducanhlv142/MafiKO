import { DatabaseError } from "../../storage/database-schema.js";
import { formatMoney } from "../../domain/finance/money.js";
import type { CurrencyCode } from "../../domain/finance/currency";
import { DomainError, domainErrorMessages } from "../../domain/finance/errors.js";
import type { DomainErrorCode } from "../../domain/finance/errors";
import { isISODate } from "../../domain/finance/validation.js";

export const languages = ["vi", "en"] as const;
export type Language = typeof languages[number];

const STORAGE_KEY = "mafiko.preferences.language";
const catalogs = {
    vi: {
        home: "Trang chủ", mind: "MafiKO Mind", accounts: "Tài khoản", transactions: "Thu chi",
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
        home: "Home", mind: "MafiKO Mind", accounts: "Accounts", transactions: "Transactions",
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
/** Short calendar date for lists: 24/12/2026, or 24 Dec 2026 in English where day and month could be swapped. */
export function displayDate(date: string, language: Language = currentLanguage()): string {
    if (!isISODate(date)) return date;
    return new Intl.DateTimeFormat(language === "en" ? "en-GB" : "vi-VN", { day: "2-digit", month: language === "en" ? "short" : "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(date + "T00:00:00.000Z"));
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
    ACCOUNT_LOCKED: "This wallet is frozen or closed. Reopen it before adding records.", ACCOUNT_IN_USE: "This wallet has records, so it cannot be deleted. Close it to keep its history.",
    ACCOUNT_NOT_EMPTY: "This wallet still has a balance, so it cannot be closed yet.", ACCOUNT_SCHEDULED: "An active schedule still uses this wallet. Pause it or change its wallet first.",
    ACCOUNT_NOT_FOUND: "Account not found.", RECORD_NOT_FOUND: "Record not found.",
    RECORD_CONFLICT: "The record has changed.", UNBALANCED_LEDGER_EVENT: "Unbalanced ledger event.",
    LEDGER_POSITION_MISMATCH: "Ledger position mismatch.", INVALID_CATEGORY: "Invalid category.",
    CATEGORY_NOT_FOUND: "Category not found.", CATEGORY_CONFLICT: "Duplicate category ID or name.",
    CATEGORY_ARCHIVED: "Category is archived.", CATEGORY_PROTECTED: "Protected system category.",
};

const diagnosticEnglish = new Map<string,string>([
  [
    "Nghi trùng nội dung (file cũ không có ID)",
    "Possible content duplicate (legacy file without an ID)"
  ],
  [
    "ID thuộc bản ghi đã xóa. Hãy khôi phục từ lịch sử thay vì nhập lại.",
    "ID belongs to a deleted record. Recover it from History instead of importing again."
  ],
  [
    "Trùng ID gốc",
    "Duplicate original ID"
  ],
  [
    "Xung đột ID: nội dung giao dịch khác nhau.",
    "ID conflict: transaction content differs."
  ],
  [
    "Ngày giao dịch trước ngày mở tài khoản.",
    "Transaction date precedes account opening."
  ],
  [
    "CSV không đúng định dạng MafiKO.",
    "CSV does not match the MafiKO format."
  ],
  [
    "Ngày không hợp lệ, yêu cầu YYYY-MM-DD.",
    "Invalid date; expected YYYY-MM-DD."
  ],
  [
    "Tiền tệ không được hỗ trợ.",
    "Unsupported currency."
  ],
  [
    "Số tiền phải lớn hơn 0 và đúng định dạng.",
    "Amount must be positive and correctly formatted."
  ],
  [
    "CSV v3 thiếu ID giao dịch.",
    "CSV v3 is missing a transaction ID."
  ],
  [
    "Chuyển tiền không có hoàn tiền/phân bổ.",
    "Transfers cannot have refunds or allocations."
  ],
  [
    "Chuyển tiền không có danh mục.",
    "Transfers cannot have categories."
  ],
  [
    "CSV v3 thiếu ID tài khoản chuyển tiền.",
    "CSV v3 is missing transfer account IDs."
  ],
  [
    "Sai tài khoản nguồn hoặc đích.",
    "Invalid source or destination account."
  ],
  [
    "CSV v3 thiếu hoặc sai ID tài khoản nguồn/đích.",
    "CSV v3 source/destination account IDs are missing or invalid."
  ],
  [
    "Dữ liệu không hợp lệ.",
    "Invalid data."
  ],
  [
    "CSV có dấu ngoặc kép chưa đóng.",
    "CSV contains an unclosed quoted field."
  ],
  [
    "Excel phải có sheet Transactions và Transfers.",
    "Excel must contain Transactions and Transfers sheets."
  ],
  [
    "Excel v3 thiếu cột điều chỉnh.",
    "Excel v3 is missing adjustment columns."
  ],
  [
    "Cột điều chỉnh yêu cầu Excel v3.",
    "Adjustment columns require Excel v3."
  ],
  [
    "Excel v2 yêu cầu cột ID danh mục.",
    "Excel v2 requires a category ID column."
  ],
  [
    "Cột ID danh mục không hợp lệ.",
    "Invalid category ID column."
  ],
  [
    "Tiền tệ không khớp tài khoản.",
    "Currency does not match the account."
  ],
  [
    "Loại giao dịch không hợp lệ.",
    "Invalid transaction type."
  ],
  [
    "Excel v2 thiếu ID giao dịch.",
    "Excel v2 is missing a transaction ID."
  ],
  [
    "Excel v2 thiếu ID chuyển tiền.",
    "Excel v2 is missing a transfer ID."
  ],
  [
    "Giao dịch Excel không hợp lệ.",
    "Invalid Excel transaction."
  ],
  [
    "Quá trình nhập CSV đã bị hủy.",
    "CSV import was aborted."
  ],
  [
    "CSV có dữ liệu không hợp lệ.",
    "CSV contains invalid data."
  ],
  [
    "CSV có xung đột ID. Không ghi đè dữ liệu đã tồn tại.",
    "CSV contains ID conflicts. Existing data will not be overwritten."
  ],
  [
    "Dữ liệu sổ đã thay đổi. Hãy chọn lại file CSV.",
    "Ledger data changed. Select the CSV file again."
  ],
  [
    "Nhập Excel đã bị hủy.",
    "Excel import was aborted."
  ],
  [
    "Danh sách Excel đã thay đổi hoặc chứa giao dịch trùng. Hãy xem trước lại.",
    "Excel rows changed or include duplicates. Preview again."
  ],
  [
    "Phiên bản số tiền của Transactions và Transfers không hợp lệ hoặc không đồng nhất.",
    "Transactions and Transfers amount versions are invalid or inconsistent."
  ],
  [
    "Excel cũ yêu cầu số nguyên minor units.",
    "Legacy Excel requires integer minor units."
  ],
  [
    "Số tiền Excel phải là văn bản thập phân hoặc ô số an toàn.",
    "Excel amounts must be decimal text or safe numeric cells."
  ],
  [
    "Số tiền Excel không hợp lệ.",
    "Invalid Excel amount."
  ],
  [
    "Số tiền phải lớn hơn 0.",
    "Amount must be greater than zero."
  ],
  [
    "Ô số Excel vượt giới hạn bảo toàn 15 chữ số. Hãy dùng CSV v3 hoặc JSON backup; Excel v2 hỗ trợ số tiền dạng văn bản.",
    "Excel numeric cell exceeds its 15-digit precision limit. Use CSV v3 or JSON backup; Excel v2 supports text amounts."
  ],
  [
    "Danh sách tiết kiệm không hợp lệ.",
    "Invalid savings list."
  ],
  [
    "Danh sách khoản vay hoặc thanh toán không hợp lệ.",
    "Invalid loan or payment list."
  ],
  [
    "Danh sách ngân sách không hợp lệ.",
    "Invalid budget list."
  ],
  [
    "Bản sao chứa khoản vay không hợp lệ.",
    "Backup contains an invalid loan."
  ],
  [
    "Bản sao chứa khoản thanh toán không hợp lệ.",
    "Backup contains an invalid payment."
  ],
  [
    "Bản sao chứa sổ tiết kiệm không hợp lệ.",
    "Backup contains an invalid savings plan."
  ],
  [
    "Bản sao chứa biến động tiết kiệm không hợp lệ.",
    "Backup contains an invalid savings movement."
  ],
  [
    "Khôi phục đã bị hủy.",
    "Restore was aborted."
  ],
  [
    "Không đọc được bản sao lưu.",
    "Could not read backup."
  ],
  [
    "Không đọc được dữ liệu tài chính.",
    "Could not read financial data."
  ],
  [
    "Không đọc được dữ liệu khoản vay.",
    "Could not read loan data."
  ],
  [
    "Không đọc được danh mục.",
    "Could not read categories."
  ]
]);
for(const code of Object.keys(enErrors) as DomainErrorCode[]) diagnosticEnglish.set(domainErrorMessages[code],enErrors[code]);

// Match authored diagnostics only; never translate arbitrary stored names or notes.
export function localizedDiagnostic(message:string, language:Language=currentLanguage()):string {
    if(language==="vi")return message==="Dashboard snapshot read failed."?"Không đọc được dữ liệu tổng quan.":message;
    const known=diagnosticEnglish.get(message);
    if(known!==undefined)return known;
    const nested=/^(Transactions|Transfers) dòng (\d+): ([\s\S]*)$/.exec(message);
    if(nested)return nested[1]+" row "+nested[2]+": "+localizedDiagnostic(nested[3],language);
    const prefix=/^(?:Error|DomainError): ([\s\S]*)$/.exec(message);
    if(prefix)return localizedDiagnostic(prefix[1],language);
    const templates: [RegExp,(m:RegExpExecArray)=>string][]=[
        [/^Không tìm thấy tài khoản "([\s\S]*)" \(([^()]*)\)\.$/,m=>'Account "'+m[1]+'" ('+m[2]+') not found.'],
        [/^Có nhiều tài khoản trùng tên "([\s\S]*)"\.$/,m=>'Multiple accounts named "'+m[1]+'".'],
        [/^Dòng dữ liệu phải có đủ (\d+) cột\.$/,m=>"Data row must contain exactly "+m[1]+" columns."],
        [/^Loại giao dịch "([\s\S]*)" không hợp lệ\.$/,m=>'Invalid transaction type "'+m[1]+'".'],
        [/^CSV không hợp lệ tại bản ghi (\d+)\.$/,m=>"Invalid CSV at record "+m[1]+"."],
        [/^Dấu ngoặc kép không hợp lệ tại bản ghi (\d+)\.$/,m=>"Invalid quotation mark at record "+m[1]+"."],
        [/^Cột (\d+) phải là văn bản\.$/,m=>"Column "+m[1]+" must contain text."],
        [/^Sai cấu trúc sheet ([\s\S]*)\.$/,m=>"Invalid sheet structure: "+m[1]+"."],
        [/^Không tìm thấy tài khoản ([\s\S]*)\.$/,m=>"Account not found: "+m[1]+"."],
        [/^Khoản vay ([\s\S]*) có tài khoản không hợp lệ\.$/,m=>"Loan "+m[1]+" has an invalid account."],
        [/^Khoản thanh toán ([\s\S]*) không hợp lệ\.$/,m=>"Invalid payment "+m[1]+"."],
        [/^Sổ tiết kiệm ([\s\S]*) có tài khoản không hợp lệ\.$/,m=>"Savings plan "+m[1]+" has an invalid account."],
        [/^Biến động tiết kiệm ([\s\S]*) không hợp lệ\.$/,m=>"Invalid savings movement "+m[1]+"."],
    ];
    for(const [pattern,format] of templates){const match=pattern.exec(message);if(match)return format(match);}
    return message;
}

export function localizeLoanMaturity(maturity: import("../../domain/finance/loan-interest").MaturitySummary, language:Language=currentLanguage()):string {
    if(language==="vi")return maturity.label;
    const days=Math.abs(maturity.daysRemaining??0);
    const period=days+" day"+(days===1?"":"s");
    switch(maturity.status){
        case "notStarted":return "Not started";
        case "settled":return "Principal fully repaid";
        case "noDueDate":return "No due date";
        case "overdue":return "Overdue by "+period;
        case "dueToday":return "Due today";
        case "dueSoon":return "Due soon ("+period+")";
        case "active":return period+" remaining";
    }
}

export function localizedError(error: unknown, language: Language = currentLanguage()): string {
    if(error instanceof DatabaseError){
        const messages={
            DATABASE_BLOCKED:["Cơ sở dữ liệu đang bị cửa sổ khác giữ. Đóng tất cả cửa sổ MafiKO rồi thử lại; không xóa dữ liệu.","Database is blocked by another window. Close all MafiKO windows and retry; do not clear data."],
            DATABASE_NEWER_VERSION:["Cơ sở dữ liệu thuộc phiên bản MafiKO mới hơn. Hãy dùng bản ứng dụng mới nhất; không hạ cấp hoặc xóa dữ liệu.","Database belongs to a newer MafiKO version. Use the latest app; do not downgrade or clear data."],
            DATABASE_SCHEMA_MISMATCH:["Cấu trúc cơ sở dữ liệu không khớp. Không tự sửa hoặc xóa dữ liệu. Kiểm tra phiên bản và bản sao lưu.","Database schema does not match. Do not repair by deleting data. Check the app version and backups."],
            DATABASE_OPEN_FAILED:["Không mở được cơ sở dữ liệu. Kiểm tra quyền lưu trữ và thử lại.","Could not open database. Check storage permissions and retry."],
            DATABASE_UPGRADE_FAILED:["Nâng cấp cơ sở dữ liệu thất bại. Không xóa dữ liệu; hãy kiểm tra phiên bản và thử lại.","Database upgrade failed. Do not clear data; check the version and retry."]
        };
        return messages[error.code][language==="en"?1:0];
    }
    if (error instanceof DomainError) return language === "en" ? enErrors[error.code] : error.message;
    // Existing detailed errors remain available; do not hide failure reasons.
    return error instanceof Error ? localizedDiagnostic(error.message, language) : translate("error", language);
}
