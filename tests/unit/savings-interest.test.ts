import { describe, expect, it } from "vitest";
import { forecastSavings, getSavingsMaturity } from "../../src/domain/finance/savings-interest.js";
import { parseAnnualRate, rateInputValue } from "../../src/presentation/shared/rate-input.js";
import { makeFinanceFixture } from "../fixtures/finance.fixture";

describe("Savings forward forecast", () => {
    const start="2026-01-01", end="2027-01-01";
    const plan={...makeFinanceFixture().savingsPlans[0],startDate:start,initialMinor:100000,annualRateBps:500};
    it("uses Actual/365 with exact minor units",()=>{
        expect(forecastSavings(plan,[],start,end)).toMatchObject({days:365,projectedInterestMinor:5000,projectedBalanceMinor:105000});
    });
    it("compounds monthly rather than posting any entries",()=>{
        const compound={...plan,interestMethod:"monthlyCompound" as const};
        const result=forecastSavings(compound,[],start,end);
        expect(result.projectedInterestMinor).toBeGreaterThan(5000);
        expect(result.projectedInterestMinor).toBeLessThan(5200);
    });
    it("stops fixed-term projections at maturity",()=>{
        const fixed={...plan,kind:"fixed" as const,maturityDate:"2026-02-01"};
        expect(forecastSavings(fixed,[],start,end)).toMatchObject({through:"2026-02-01",days:31,projectedInterestMinor:425});
        expect(forecastSavings(fixed,[],"2026-03-01",end).projectedInterestMinor).toBe(0);
        expect(getSavingsMaturity(fixed,[],"2026-02-01").status).toBe("dueToday");
    });
    it("starts from actual posted principal without counting earlier interest twice",()=>{
        const movement={id:"i",savingsId:plan.id,accountId:plan.accountId,kind:"interestCapitalized" as const,date:start,amountMinor:5000,note:""};
        expect(forecastSavings(plan,[movement],start,end)).toMatchObject({balanceMinor:105000,recordedInterestMinor:5000,projectedInterestMinor:5250});
    });
    it("rejects invalid dates and handles month-end boundaries",()=>{
        expect(()=>forecastSavings(plan,[],end,start)).toThrow();
        const compound={...plan,startDate:"2026-01-31",interestMethod:"monthlyCompound" as const};
        expect(forecastSavings(compound,[],"2026-01-31","2026-03-31").days).toBe(59);
    });
    it("parses annual percentage as integer basis points",()=>{
        expect(parseAnnualRate("5.25")).toBe(525);
        expect(rateInputValue(525)).toBe("5.25");
        expect(()=>parseAnnualRate("5.255")).toThrow();
        expect(()=>parseAnnualRate("1e3")).toThrow();
    });
});
