import {describe,it,expect} from "vitest";
import {workspaceText,uiText} from "../../src/presentation/shared/workspace-localization.js";
describe("Workspace localization",()=>{
    it("translates authored labels with whitespace normalization",()=>{
        expect(workspaceText("  Sổ thu chi\n","en")).toBe("Transaction ledger");
        expect(workspaceText("Sao lưu & xuất dữ liệu","en")).toBe("Backup & export");
        expect(workspaceText("Số tiền","vi")).toBe("Số tiền");
    });
    it("preserves unknown text and prevents inherited object keys",()=>{
        expect(workspaceText("Ví của Kolf","en")).toBe("Ví của Kolf");
        expect(workspaceText("constructor","en")).toBe("constructor");
        expect(workspaceText("__proto__","en")).toBe("__proto__");
    });
    it("selects explicit dynamic messages without translating interpolated content",()=>{
        expect(uiText("Đã lưu Ví của Kolf","Saved Ví của Kolf","en")).toBe("Saved Ví của Kolf");
        expect(uiText("Đã lưu.","Saved.","vi")).toBe("Đã lưu.");
    });
});