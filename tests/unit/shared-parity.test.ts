import {describe,it,expect} from "vitest";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {applySharedCommand} from "../../src/application/commands/shared-ledger-command.js";
import {buildFinanceOverview} from "../../src/domain/finance/finance-overview.js";
import {inspectFinanceIntegrity} from "../../src/storage/integrity.js";
import {summarizeSavings} from "../../src/domain/finance/savings.js";
import {summarizeLoan} from "../../src/domain/finance/debt.js";
import type {FinanceBackup} from "../../src/storage/backup";
let n=0;const clock={at:"2026-12-15T09:00:00.000Z",maxDate:"2026-12-15",id:()=>"00000000-0000-4000-8000-"+String(++n).padStart(12,"0")};
const worth=(b:FinanceBackup)=>buildFinanceOverview(b).currencyTotals[0].netWorthMinor;
function apply(b:FinanceBackup,c:object){const before=JSON.stringify(b),next=applySharedCommand(b,c,clock);expect(JSON.stringify(b)).toBe(before);expect(inspectFinanceIntegrity(next).ok).toBe(true);return next;}
describe("Shared finance parity",()=>{
    it("splits without changing cash, refunds only the remaining original category and reverses refunds",()=>{
        let b=makeFinanceFixture();const total=worth(b);
        b=apply(b,{type:"adjustment.split",id:"tx-food",categoryId:"food",amountMinor:300,secondCategoryId:"transport"});
        expect(b.transactions[0].allocations?.map(p=>p.amountMinor)).toEqual([300,352]);expect(worth(b)).toBe(total);
        const refund={type:"adjustment.refund",id:"tx-food",categoryId:"food",amountMinor:200,date:"2026-11-26",note:"Refund"};
        b=apply(b,refund);expect(worth(b)).toBe(total+200);
        expect(()=>applySharedCommand(b,{...refund,amountMinor:101},clock)).toThrow();
        expect(()=>applySharedCommand(b,{...refund,categoryId:"salary"},clock)).toThrow();
        expect(()=>applySharedCommand(b,{type:"adjustment.split",id:"tx-food",categoryId:"food",amountMinor:250,secondCategoryId:"transport"},clock)).toThrow();
        b=apply(b,{type:"adjustment.refund.delete",id:b.transactions.at(-1)!.id});expect(worth(b)).toBe(total);
    });
    it("edits loan details and payment without silently changing principal, rejects overpayment",()=>{
        let b=makeFinanceFixture();const total=worth(b);
        b=apply(b,{type:"loan.update",id:"loan-borrowed",counterparty:"Renamed",dueDate:"",annualRateBps:650,note:"New terms"});
        expect(b.loans[0].principalMinor).toBe(20000);expect(worth(b)).toBe(total);
        const payment={type:"loan.payment.update",id:"payment-1",principalMinor:6000,interestMinor:400,feeMinor:200,date:"2026-11-26",note:"Corrected"};
        b=apply(b,payment);expect(summarizeLoan(b.loans[0],b.loanPayments).remainingPrincipalMinor).toBe(14000);expect(worth(b)).toBe(total-100);
        expect(()=>applySharedCommand(b,{...payment,principalMinor:20001},clock)).toThrow();
    });
    it("protects existing savings terms, allows movement correction and atomically renews a fixed plan",()=>{
        let b=makeFinanceFixture();
        const update={type:"savings.update",id:"saving-1",name:"New name",initialMinor:3000,maturityDate:"",annualRateBps:300,interestMethod:"simple",note:""};
        b=apply(b,update);expect(()=>applySharedCommand(b,{...update,initialMinor:5000},clock)).toThrow();
        b=apply(b,{type:"savings.movement.update",id:"movement-1",kind:"deposit",amountMinor:1200,date:"2026-11-26",note:""});
        expect(summarizeSavings(b.savingsPlans[0],b.savingsMovements).balanceMinor).toBe(3750);
        b=apply(b,{type:"savings.create",accountId:"wallet-jpy",name:"Fixed",kind:"fixed",initialMinor:1000,startDate:"2026-11-26",maturityDate:"2026-12-01",annualRateBps:300,interestMethod:"simple",note:""});
        const old=b.savingsPlans.at(-1)!,total=worth(b);
        const renew={type:"savings.renew",savingsId:old.id,name:"Renewed",date:"2026-12-01",maturityDate:"2027-01-01",annualRateBps:500,interestMethod:"simple",note:""};
        expect(()=>applySharedCommand(b,{...renew,date:"2026-11-30"},clock)).toThrow();
        b=apply(b,renew);expect(worth(b)).toBe(total);expect(b.savingsPlans.at(-1)!.renewedFromId).toBe(old.id);
        expect(summarizeSavings(old,b.savingsMovements).status).toBe("closed");
        expect(b.recordHistory.slice(-2).map(e=>e.store)).toEqual(["savingsMovements","savingsPlans"]);
        expect(()=>applySharedCommand(b,renew,clock)).toThrow();
    });
    it("links goal sources uniquely and preserves recurring cursor",()=>{
        let b=makeFinanceFixture();const cmd={type:"goal.link",id:"",name:"Linked",sourceKind:"savings",sourceId:"saving-1",targetMinor:10000,deadline:"",note:""};
        b=apply(b,cmd);expect(b.goals[0]).toMatchObject({currency:"JPY",manualMinor:0,sourceId:"saving-1"});
        expect(()=>applySharedCommand(b,cmd,clock)).toThrow();
        b=apply(b,{type:"recurring.create",name:"Daily",accountId:"wallet-jpy",kind:"expense",amountMinor:100,categoryId:"food",frequency:"daily",startDate:"2026-11-26",endDate:"",note:""});
        const id=b.recurringRules[0].id;
        b=apply(b,{type:"recurring.advance",id,date:"2026-11-26",action:"skip"});
        b=apply(b,{type:"recurring.update",id,name:"Edited",amountMinor:200,endDate:"",note:""});
        expect(b.recurringRules[0]).toMatchObject({cursor:1,frequency:"daily",startDate:"2026-11-26",amountMinor:200});
    });
});
