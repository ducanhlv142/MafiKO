import {describe,it,expect} from "vitest";
import {createAssistantPrompt} from "../../src/application/queries/ai-context.js";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
describe("Minimal AI context",()=>{
    it("emits aggregates only, excluding names, IDs, notes and raw records",()=>{
        const f=makeFinanceFixture();f.accounts[0].name="PRIVATE WALLET";f.transactions[0].note="PRIVATE NOTE";
        const before=JSON.stringify(f),prompt=createAssistantPrompt(f,"overview","vi");
        expect(prompt).toContain("Vietnamese");expect(prompt).toContain("currencyTotals");expect(prompt).not.toContain("PRIVATE");expect(prompt).not.toContain(f.accounts[0].id);expect(prompt).not.toContain("recordHistory");expect(JSON.stringify(f)).toBe(before);
    });
    it("does not invent spending metrics",()=>{expect(createAssistantPrompt(makeFinanceFixture(),"spending","en")).toContain("do not infer spending");});
    it("refuses invalid data",()=>{const f=makeFinanceFixture();f.transactions[0].accountId="missing";expect(()=>createAssistantPrompt(f,"overview","en")).toThrow();});
});
