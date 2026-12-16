import {describe,it,expect} from "vitest";
import {createAssistantPrompt} from "../../src/application/queries/ai-context.js";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
describe("Minimal AI context",()=>{
    it("emits aggregates only, excluding names, IDs, notes and raw records",()=>{
        const f=makeFinanceFixture();f.accounts[0].name="PRIVATE WALLET";f.transactions[0].note="PRIVATE NOTE";
        const before=JSON.stringify(f),prompt=createAssistantPrompt(f,"overview","vi");
        expect(prompt).toContain("Vietnamese");expect(prompt).toContain("currencyTotals");expect(prompt).not.toContain("PRIVATE");expect(prompt).not.toContain(f.accounts[0].id);expect(prompt).not.toContain("recordHistory");expect(JSON.stringify(f)).toBe(before);
    });
    it("does not invent spending metrics",()=>{expect(createAssistantPrompt(makeFinanceFixture(),"spending","en").toLowerCase()).toContain("do not infer spending");});
    it("computes selected-month report totals without leaking free text or category identifiers",()=>{
        const f=makeFinanceFixture();f.loans=[];f.loanPayments=[];f.savingsPlans=[];f.savingsMovements=[];
        f.transactions[0].note="PRIVATE NOTE";f.accounts[0].name="PRIVATE WALLET";
        const text=createAssistantPrompt(f,"spending","en","2026-11");
        const data=JSON.parse(text.slice(text.indexOf("\n\n{")+2));
        expect(data.period).toBe("2026-11");
        expect(data.monthly).toEqual([{currency:"JPY",income:"0",expense:"10652",net:"-10652",budgetCount:1,budgetsAtOrAboveLimit:0,budgetsWarning:0}]);
        expect(text).not.toContain("PRIVATE");expect(text).not.toContain("wallet-jpy");expect(text).not.toContain("tx-food");
        const other=createAssistantPrompt(f,"planning","en","2026-12");
        expect(JSON.parse(other.slice(other.indexOf("\n\n{")+2)).monthly[0].expense).toBe("0");
        expect(()=>createAssistantPrompt(f,"spending","en","2026-13")).toThrow();
    });
    it("refuses invalid data",()=>{const f=makeFinanceFixture();f.transactions[0].accountId="missing";expect(()=>createAssistantPrompt(f,"overview","en")).toThrow();});
});
