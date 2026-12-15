import { describe, expect, it } from "vitest";
import { resolveLanguage, translate, localeFor, formatDisplayMoney, formatBusinessDate, localizedError, localizedDiagnostic } from "../../src/presentation/shared/localization.js";
import { DomainError } from "../../src/domain/finance/errors.js";
import { formatMoney } from "../../src/domain/finance/money.js";

describe("Localization core", () => {
    it("prefers an explicit choice and otherwise uses supported browser languages", () => {
        expect(resolveLanguage("vi", ["en-US"])).toBe("vi");
        expect(resolveLanguage("auto", ["fr-FR", "en-GB"])).toBe("en");
        expect(resolveLanguage("auto", ["ja-JP"])).toBe("vi");
    });
    it("uses language packs without changing identifiers", () => {
        expect(translate("accounts", "en")).toBe("Accounts");
        expect(translate("accounts", "vi")).toBe("Tài khoản");
        expect(localeFor("en")).toBe("en-US");
    });
    it("formats amounts independently of currency and language", () => {
        expect(formatDisplayMoney(1999, "USD", "vi")).toBe(formatMoney(1999, "USD", "vi-VN"));
        expect(formatDisplayMoney(1999, "USD", "en")).toBe(formatMoney(1999, "USD", "en-US"));
    });
    it("does not shift effective dates across timezones", () => {
        expect(formatBusinessDate("2026-11-26", "en")).toBe("Nov 26, 2026");
        expect(() => formatBusinessDate("2026-02-30", "en")).toThrow();
    });
    it("localizes known import diagnostics while preserving inserted names and unknown details",()=>{
        expect(localizedDiagnostic('Không tìm thấy tài khoản "Ví của Kolf" (VND).',"en")).toBe('Account "Ví của Kolf" (VND) not found.');
        expect(localizedError(new Error("Transactions dòng 12: Error: Cột 7 phải là văn bản."),"en")).toBe("Transactions row 12: Column 7 must contain text.");
        expect(localizedDiagnostic("Trùng ID gốc","en")).toBe("Duplicate original ID");
        expect(localizedDiagnostic("Trùng ID gốc","vi")).toBe("Trùng ID gốc");
        expect(localizedDiagnostic("unknown details","en")).toBe("unknown details");
    });
    it("maps domain errors by stable code", () => {
        expect(localizedError(new DomainError("RECORD_CONFLICT"), "en")).toBe("The record has changed.");
        expect(localizedError(new DomainError("RECORD_CONFLICT"), "vi")).toBe("Dữ liệu đã thay đổi.");
    });
});
