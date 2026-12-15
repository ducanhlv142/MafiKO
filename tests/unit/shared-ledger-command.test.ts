import {describe,it,expect} from "vitest";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {applySharedCommand} from "../../src/application/commands/shared-ledger-command.js";
import {buildFinanceOverview} from "../../src/domain/finance/finance-overview.js";
const at="2026-12-15T09:00:00.000Z";
let n=0;const clock={at,maxDate:"2026-12-15",id:()=>"generated-"+(++n)};
const expense={type:"transaction.create",accountId:"wallet-jpy",kind:"expense",amountMinor:100,date:"2026-11-26",note:"New",categoryId:"food"};
describe("Shared ledger commands",()=>{
    it("creates, updates and deletes ordinary entries with audit and exact amounts",()=>{
        const original=makeFinanceFixture(),frozen=JSON.stringify(original);
        const a=applySharedCommand(original,expense,clock),t=a.transactions.at(-1)!;
        expect(t.revision).toBe(1);expect(t.createdAt).toBe(at);
        expect(buildFinanceOverview(a).currencyTotals[0].netWorthMinor).toBe(-5952);
        const b=applySharedCommand(a,{type:"transaction.update",id:t.id,kind:"income",amountMinor:200,date:t.date,note:"Edit",categoryId:null},clock);
        expect(b.transactions.at(-1)?.revision).toBe(2);
        expect(buildFinanceOverview(b).currencyTotals[0].netWorthMinor).toBe(-5652);
        const c=applySharedCommand(b,{type:"transaction.delete",id:t.id},clock);
        expect(c.transactions).toEqual(original.transactions);
        expect(c.recordHistory.map(h=>[h.sequence,h.operation])).toEqual([[1,"create"],[2,"update"],[3,"delete"]]);
        expect(JSON.stringify(original)).toBe(frozen);
    });
    it("creates, renames and deletes an unreferenced account without modifying others",()=>{
        const original=makeFinanceFixture(),a=applySharedCommand(original,{type:"account.create",name:"USD cash",kind:"cash",currency:"USD",openingBalanceMinor:12345,openingBalanceDate:"2026-12-15"},clock);
        const id=a.accounts.at(-1)!.id;
        const b=applySharedCommand(a,{type:"account.rename",id,name:"Renamed"},clock);
        expect(b.accounts.at(-1)).toMatchObject({id,name:"Renamed",currency:"USD",openingBalanceMinor:12345,revision:2});
        const c=applySharedCommand(b,{type:"account.delete",id},clock);expect(c.accounts).toEqual(original.accounts);
        expect(c.recordHistory).toHaveLength(3);
    });
    it("rejects invalid dates, amounts, references and injected metadata",()=>{
        for(const input of [{...expense,date:"2099-01-01"},{...expense,amountMinor:0},{...expense,amountMinor:1.5},{...expense,accountId:"missing"},{...expense,categoryId:"salary"},{...expense,revision:999},{...expense,owner:"other"},{type:"account.delete",id:"wallet-jpy"},{type:"account.rename",id:"wallet-jpy",name:" "}]){
            expect(()=>applySharedCommand(makeFinanceFixture(),input,clock)).toThrow();
        }
    });
    it("does not edit or delete split, refund-linked or recurring transactions",()=>{
        const original=makeFinanceFixture();original.transactions[0].id="recurring:synthetic";
        expect(()=>applySharedCommand(original,{type:"transaction.delete",id:"recurring:synthetic"},clock)).toThrow();
        const split=makeFinanceFixture();split.transactions[0].categoryId=undefined;split.transactions[0].allocations=[{categoryId:"food",amountMinor:300},{categoryId:"transport",amountMinor:352}];
        expect(()=>applySharedCommand(split,{type:"transaction.delete",id:split.transactions[0].id},clock)).toThrow();
        const refund=makeFinanceFixture();refund.transactions.push({...refund.transactions[0],id:"refund",refundOfId:refund.transactions[0].id,amountMinor:1});
        expect(()=>applySharedCommand(refund,{type:"transaction.delete",id:refund.transactions[0].id},clock)).toThrow();
        expect(()=>applySharedCommand(refund,{type:"transaction.delete",id:"refund"},clock)).toThrow();
    });
});
