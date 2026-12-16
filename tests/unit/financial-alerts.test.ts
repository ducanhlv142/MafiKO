import {describe,it,expect} from "vitest";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {deriveFinancialAlerts} from "../../src/application/queries/financial-alerts.js";
import {applySharedCommand} from "../../src/application/commands/shared-ledger-command.js";
const date="2026-11-26";
let id=0;const clock={at:"2026-12-16T00:00:00.000Z",maxDate:"2026-12-16",id:()=>"alert-test-"+(++id)};
describe("Local financial reminders",()=>{
    it("uses inclusive 80% budget threshold, reports reached/exceeded and ignores past months",()=>{
        const b=makeFinanceFixture();b.budgets[0].limitMinor=815;
        const before=JSON.stringify(b);
        expect(deriveFinancialAlerts(b,date).alerts.find(a=>a.kind==="budget")).toMatchObject({level:"warning",amountMinor:652,targetMinor:815,percent:80});
        expect(JSON.stringify(b)).toBe(before);
        b.budgets[0].limitMinor=652;expect(deriveFinancialAlerts(b,date).alerts.find(a=>a.kind==="budget")?.level).toBe("warning");
        b.budgets[0].limitMinor=651;expect(deriveFinancialAlerts(b,date).alerts.find(a=>a.kind==="budget")?.level).toBe("critical");
        expect(deriveFinancialAlerts(b,"2026-12-01").alerts.some(a=>a.kind==="budget")).toBe(false);
    });
    it("uses normalized refunds, ignores future transactions and excludes transfers from expenses",()=>{
        let b=makeFinanceFixture();b.budgets[0].limitMinor=700;
        b=applySharedCommand(b,{type:"adjustment.refund",id:"tx-food",categoryId:"food",amountMinor:200,date:"2026-11-27",note:"Refund"},clock);
        expect(deriveFinancialAlerts(b,date).alerts.find(a=>a.kind==="budget")?.amountMinor).toBe(652);
        expect(deriveFinancialAlerts(b,"2026-11-27").alerts.some(a=>a.kind==="budget")).toBe(false);
    });
    it("separates payment and collection, excludes settled loans and escalates at due date",()=>{
        const b=makeFinanceFixture();
        expect(deriveFinancialAlerts(b,"2026-12-18").alerts.some(a=>a.kind.startsWith("loan"))).toBe(false);
        expect(deriveFinancialAlerts(b,"2026-12-19").alerts.filter(a=>a.kind.startsWith("loan")).map(a=>[a.kind,a.amountMinor]).sort()).toEqual([["loan-collect",2000],["loan-pay",15000]]);
        expect(deriveFinancialAlerts(b,"2026-12-26").alerts.find(a=>a.kind==="loan-pay")?.level).toBe("critical");
        b.loanPayments.push({...b.loanPayments[0],id:"settlement",principalMinor:15000,interestMinor:0,feeMinor:0,date:"2026-12-26"});
        expect(deriveFinancialAlerts(b,"2026-12-26").alerts.some(a=>a.kind==="loan-pay")).toBe(false);
    });
    it("shows maturity, goal progress and only the next unpaused recurring occurrence",()=>{
        const b=makeFinanceFixture();
        b.savingsPlans.push({...b.savingsPlans[0],id:"fixed",name:"Fixed",kind:"fixed",initialMinor:1000,maturityDate:"2026-12-23"});
        b.goals.push({id:"goal",name:"Target",currency:"JPY",targetMinor:10000,manualMinor:2500,sourceKind:"manual",deadline:"2026-12-16",note:""});
        b.recurringRules.push({id:"rule",name:"Monthly expense",accountId:"wallet-jpy",currency:"JPY",kind:"expense",amountMinor:100,categoryId:"food",frequency:"monthly",startDate:date,cursor:0,paused:false,note:""});
        const r=deriveFinancialAlerts(b,"2026-12-16");
        expect(r.alerts.find(a=>a.kind==="savings")).toMatchObject({date:"2026-12-23",amountMinor:1000});
        expect(r.alerts.find(a=>a.kind==="goal")).toMatchObject({percent:25,level:"warning"});
        expect(r.alerts.find(a=>a.kind==="recurring")).toMatchObject({date,amountMinor:100});
        b.recurringRules[0].paused=true;b.goals[0].manualMinor=10000;
        const next=deriveFinancialAlerts(b,"2026-12-17");
        expect(next.alerts.some(a=>a.kind==="recurring")).toBe(false);
        expect(next.alerts.find(a=>a.kind==="goal")).toMatchObject({percent:100,level:"info"});
    });
    it("groups probable duplicates without changing any stored records, and ignores old groups",()=>{
        const b=makeFinanceFixture();b.transactions.push({...b.transactions[0],id:"possible-copy",note:"Different note"});
        const before=JSON.stringify(b);
        const r=deriveFinancialAlerts(b,date);
        expect(r.alerts.filter(a=>a.kind==="duplicate")).toHaveLength(1);
        expect(r.alerts.find(a=>a.kind==="duplicate")).toMatchObject({count:2,amountMinor:652,currency:"JPY"});
        expect(JSON.stringify(b)).toBe(before);
        expect(deriveFinancialAlerts(b,"2026-12-26").alerts.some(a=>a.kind==="duplicate")).toBe(false);
    });
    it("fails closed on invalid ledger, and refuses invalid date",()=>{
        const b=makeFinanceFixture();b.transactions[0].accountId="missing";
        expect(deriveFinancialAlerts(b,date)).toEqual({asOf:date,total:1,alerts:[{key:"integrity",kind:"integrity",level:"critical",name:"",page:"integrity.html"}]});
        expect(()=>deriveFinancialAlerts(b,"2026-02-30")).toThrow("INVALID_DATE");
    });
});
