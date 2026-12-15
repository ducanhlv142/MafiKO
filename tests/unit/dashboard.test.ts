import {describe,it,expect} from "vitest";
import {buildDashboard,dashboardCurrencies,overviewAt} from "../../src/application/queries/dashboard.js";
import type {DashboardOptions} from "../../src/application/queries/dashboard";
import {makeFinanceFixture,TEST_DATE} from "../fixtures/finance.fixture";
const options:DashboardOptions={currency:"JPY",asOf:TEST_DATE,month:"2026-11",trendMonths:6};
describe("Dashboard projection",()=>{
    it("reconciles asset and liability positions with the unified ledger",()=>{
        const data=buildDashboard(makeFinanceFixture(),options);
        expect(data.total).toEqual({currency:"JPY",assetsMinor:9148,liabilitiesMinor:15000,netWorthMinor:-5852});
        expect(data.health.liquidNetMinor).toBe(3598);
        expect(data.health.savingsMinor).toBe(3550);
        expect(data.positions).toHaveLength(4);
        expect(data.health.liabilityAssetPercent).toBeCloseTo(15000/9148*100);
    });
    it("reports recognized income and expenses without loan and savings principal",()=>{
        const d=buildDashboard(makeFinanceFixture(),options);
        expect(d.period).toEqual({incomeMinor:300,expenseMinor:11152,netMinor:-10852});
        expect(d.categories.find(c=>c.categoryId==="loanCost")?.amountMinor).toBe(500);
        expect(d.categories.find(c=>c.categoryId==="food")?.amountMinor).toBe(652);
        expect(d.health.netIncomePercent).toBeCloseTo(-10852/300*100);
        expect(d.budgets[0]).toMatchObject({spentMinor:652,remainingMinor:4348});
    });
    it("excludes future effective dates and reconstructs month end balances",()=>{
        const b=makeFinanceFixture();
        b.transactions.push({id:"dec",accountId:"wallet-jpy",kind:"income",amountMinor:1000,date:"2026-12-01",note:""});
        b.accounts.push({id:"future",name:"Future",kind:"cash",currency:"JPY",openingBalanceMinor:5000,openingBalanceDate:"2027-01-01"});
        const d=buildDashboard(b,{...options,asOf:"2026-12-15",month:"2026-12",trendMonths:12});
        expect(d.total.netWorthMinor).toBe(-4852);
        expect(d.trend[0].month).toBe("2026-01");
        expect(d.trend.at(-2)).toMatchObject({month:"2026-11",through:"2026-11-30",netWorthMinor:-5852});
        expect(d.trend.at(-1)).toMatchObject({month:"2026-12",through:"2026-12-15",netWorthMinor:-4852,incomeMinor:1000});
        expect(overviewAt(b,"2026-11-25").positions).toEqual([]);
    });
    it("keeps historical report month independent from today's positions",()=>{
        const b=makeFinanceFixture();
        const d=buildDashboard(b,{...options,month:"2026-10"});
        expect(d.total.netWorthMinor).toBe(-5852);
        expect(d.period).toEqual({incomeMinor:0,expenseMinor:0,netMinor:0});
        expect(d.trend.at(-1)?.netWorthMinor).toBe(0);
        expect(d.health.netIncomePercent).toBeNull();
        expect(d.budgets).toEqual([]);
    });
    it("isolates currency totals and ratios including planning-only currencies",()=>{
        const b=makeFinanceFixture();
        b.accounts.push({id:"usd",name:"Dollar",kind:"cash",currency:"USD",openingBalanceMinor:12345,openingBalanceDate:TEST_DATE});
        b.goals.push({id:"euro",name:"Trip",currency:"EUR",targetMinor:1000,manualMinor:100,sourceKind:"manual",note:""});
        expect(dashboardCurrencies(b)).toEqual(["EUR","JPY","USD"]);
        const usd=buildDashboard(b,{...options,currency:"USD"});
        expect(usd.total.netWorthMinor).toBe(12345);
        expect(usd.period.netMinor).toBe(0);
        expect(usd.due).toEqual([]);
        const eur=buildDashboard(b,{...options,currency:"EUR"});
        expect(eur.total.netWorthMinor).toBe(0);
        expect(eur.health.liabilityAssetPercent).toBeNull();
        expect(eur.goals[0].percent).toBe(10);
    });
    it("includes split allocations and negative expenses in the receipt month",()=>{
        const b=makeFinanceFixture();
        const t=b.transactions[0];
        t.categoryId=undefined;t.allocations=[{categoryId:"food",amountMinor:400},{categoryId:"shopping",amountMinor:252}];
        b.transactions.push({id:"refund",refundOfId:t.id,accountId:t.accountId,kind:"expense",amountMinor:200,categoryId:"food",date:"2026-12-01",note:""});
        const d=buildDashboard(b,{...options,asOf:"2026-12-15",month:"2026-12"});
        expect(d.total.netWorthMinor).toBe(-5652);
        expect(d.period).toEqual({incomeMinor:0,expenseMinor:-200,netMinor:200});
        expect(d.categories[0]).toMatchObject({categoryId:"food",amountMinor:-200});
        expect(d.trend.at(-2)).toMatchObject({expenseMinor:11152,netWorthMinor:-5852});
        const november=buildDashboard(b,{...options,asOf:"2026-12-15"});
        expect(november.budgets[0].spentMinor).toBe(400);
    });
    it("does not count internal transfers as income or expense",()=>{
        const b=makeFinanceFixture();
        b.accounts.push({id:"second",name:"Second",currency:"JPY",kind:"bank",openingBalanceMinor:0,openingBalanceDate:TEST_DATE});
        b.transfers.push({id:"t",fromAccountId:"wallet-jpy",toAccountId:"second",currency:"JPY",amountMinor:500,date:TEST_DATE,note:""});
        const data=buildDashboard(b,options);
        expect(data.total.netWorthMinor).toBe(-5852);
        expect(data.period.expenseMinor).toBe(11152);
        expect(data.health.liquidNetMinor).toBe(3598);
    });
    it("treats credit card debt as liability and excludes it from non-card balance",()=>{
        const b=makeFinanceFixture();
        b.accounts.push({id:"card",name:"Card",currency:"JPY",kind:"credit_card",openingBalanceMinor:1000,openingBalanceDate:TEST_DATE});
        const d=buildDashboard(b,options);
        expect(d.total.liabilitiesMinor).toBe(16000);
        expect(d.health.liquidNetMinor).toBe(3598);
    });
    it("lists unresolved deadlines without posting or counting them as assets",()=>{
        const b=makeFinanceFixture();
        b.goals.push({id:"g",name:"Goal",currency:"JPY",targetMinor:5000,manualMinor:1000,sourceKind:"manual",deadline:"2026-11-25",note:""});
        b.goals.push({id:"done",name:"Done",currency:"JPY",targetMinor:1000,manualMinor:1000,sourceKind:"manual",deadline:"2026-11-25",note:""});
        const r={id:"r",name:"Rent",accountId:"wallet-jpy",currency:"JPY" as const,kind:"expense" as const,amountMinor:1000,note:"",frequency:"daily" as const,startDate:TEST_DATE,cursor:0,paused:false};
        b.recurringRules.push(r,{...r,id:"pause",paused:true},{...r,id:"later",startDate:"2027-01-01"});
        b.savingsPlans.push({id:"fixed",name:"Fixed",accountId:"wallet-jpy",currency:"JPY",kind:"fixed",initialMinor:100,annualRateBps:0,interestMethod:"simple",startDate:TEST_DATE,maturityDate:"2026-12-01",note:""});
        const d=buildDashboard(b,options);
        expect(d.total.netWorthMinor).toBe(-5852);
        expect(d.due.map(x=>x.id)).toEqual(["g","r","fixed","loan-borrowed","loan-lent"]);
        expect(d.due.find(x=>x.id==="loan-borrowed")?.amountMinor).toBe(15000);
        expect(d.health.overdueItems).toBe(1);
    });
    it("does not mutate the snapshot and validates filters",()=>{
        const b=makeFinanceFixture(),before=JSON.stringify(b);
        buildDashboard(b,options);expect(JSON.stringify(b)).toBe(before);
        for(const bad of [{...options,month:"2026-12"},{...options,month:"2026-00"},{...options,asOf:"2026-02-30"},{...options,dueWithinDays:-1}])
            expect(()=>buildDashboard(b,bad)).toThrow();
    });
});