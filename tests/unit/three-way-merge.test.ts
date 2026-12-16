import {describe,it,expect} from "vitest";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {applySharedCommand} from "../../src/application/commands/shared-ledger-command.js";
import {mergeFinanceBranches} from "../../src/storage/three-way-merge.js";
import {inspectFinanceIntegrity} from "../../src/storage/integrity.js";
import {buildFinanceOverview} from "../../src/domain/finance/finance-overview.js";
const at="2026-12-16T00:00:00.000Z",date="2026-11-26";
let n=0;const clock={at,maxDate:"2026-12-16",id:()=>"id-"+(++n)};
const cmd=(b:ReturnType<typeof makeFinanceFixture>,c:object)=>applySharedCommand(b,c,clock);
const spend=(amountMinor:number)=>({type:"transaction.create",accountId:"wallet-jpy",kind:"expense",amountMinor,date,note:"Expense",categoryId:"food"});
const worth=(b:ReturnType<typeof makeFinanceFixture>)=>buildFinanceOverview(b).currencyTotals[0].netWorthMinor;
describe("Conservative three-way merge",()=>{
    it("combines disjoint audited expenses and preserves both event IDs without duplicate sequences",()=>{
        const base=makeFinanceFixture(),a=cmd(base,spend(100)),b=cmd(base,spend(200)),before=JSON.stringify([base,a,b]);
        const result=mergeFinanceBranches(base,a,b,at);
        expect(result.ok).toBe(true);if(!result.ok)throw Error("merge");
        expect(worth(result.backup)).toBe(worth(base)-300);
        expect(result.backup.recordHistory.map(e=>e.id)).toEqual([a.recordHistory[0].id,b.recordHistory[0].id]);
        expect(result.backup.recordHistory.map(e=>e.sequence)).toEqual([1,2]);
        expect(inspectFinanceIntegrity(result.backup).ok).toBe(true);
        expect(JSON.stringify([base,a,b])).toBe(before);
    });
    it("blocks independent likely duplicate cash flows",()=>{
        const base=makeFinanceFixture(),a=cmd(base,spend(100)),b=cmd(base,{...spend(100),note:"Different note"});
        expect(mergeFinanceBranches(base,a,b,at)).toMatchObject({ok:false,conflicts:[{code:"POSSIBLE_DUPLICATE"}]});
    });
    it("blocks deletion versus edit",()=>{
        const base=makeFinanceFixture(),a=cmd(base,{type:"transaction.delete",id:"tx-food"}),b=cmd(base,{type:"transaction.update",id:"tx-food",kind:"expense",amountMinor:300,date,note:"Edit",categoryId:"food"});
        expect(mergeFinanceBranches(base,a,b,at)).toMatchObject({ok:false,conflicts:[{code:"BOTH_CHANGED",id:"tx-food"}]});
    });
    it("rejects unaudited edits and rewound history",()=>{
        const base=makeFinanceFixture(),a=structuredClone(base);a.transactions[0].note="No event";
        expect(mergeFinanceBranches(base,a,base,at)).toMatchObject({ok:false,conflicts:[{code:"NO_COMMON_HISTORY"}]});
        const b=cmd(base,spend(100));
        expect(mergeFinanceBranches(b,base,b,at)).toMatchObject({ok:false,conflicts:[{code:"NO_COMMON_HISTORY"}]});
    });
    it("rejects disjoint payments that together overpay the same loan",()=>{
        const base=makeFinanceFixture(),pay=(principalMinor:number)=>({type:"loan.payment",loanId:"loan-borrowed",accountId:"wallet-jpy",principalMinor,interestMinor:0,feeMinor:0,date,note:""});
        const a=cmd(base,pay(8000)),b=cmd(base,pay(9000));
        expect(mergeFinanceBranches(base,a,b,at)).toMatchObject({ok:false,conflicts:[{code:"INVALID_MERGE"}]});
    });
    it("merges a deletion and unrelated budget change",()=>{
        const base=makeFinanceFixture(),a=cmd(base,{type:"transaction.delete",id:"tx-food"}),b=cmd(base,{type:"budget.save",month:"2026-11",currency:"JPY",categoryId:"food",limitMinor:7000});
        const r=mergeFinanceBranches(base,a,b,at);expect(r.ok).toBe(true);if(r.ok){expect(r.backup.transactions.some(t=>t.id==="tx-food")).toBe(false);expect(r.backup.budgets[0].limitMinor).toBe(7000);}
    });
});
