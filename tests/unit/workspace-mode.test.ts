import {describe,it,expect} from "vitest";
import {isSharedWorkspace,workspaceHref} from "../../src/presentation/shared/workspace-mode.js";
import {navigation} from "../../src/presentation/shared/navigation.js";
describe("Explicit finance workspace routing",()=>{
    it("requires an explicit shared URL; normal URLs remain browser mode",()=>{
        expect(isSharedWorkspace("")).toBe(false);
        expect(isSharedWorkspace("?workspace=browser")).toBe(false);
        expect(isSharedWorkspace("?workspace=shared")).toBe(true);
    });
    it("preserves all thirteen navigation targets with the selected source",()=>{
        for(const page of navigation){
            const path=workspaceHref(page.href,true);
            expect(path).toBe("/"+page.href+"?workspace=shared");
            expect(workspaceHref(path,false)).toBe("/"+page.href);
        }
        expect(workspaceHref("transactions.html#shared-command-form",true)).toBe("/transactions.html?workspace=shared#shared-command-form");
    });
});
