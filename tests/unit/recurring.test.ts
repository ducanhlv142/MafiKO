import {describe,it,expect} from "vitest";
import {occurrenceDate,nextOccurrence,dueRules,occurrenceId,isValidRecurringRule} from "../../src/domain/finance/recurring.js";
import type {RecurringRule} from "../../src/domain/finance/recurring";
const rule:RecurringRule={id:"rent",name:"Rent",accountId:"wallet-jpy",currency:"JPY",kind:"expense",amountMinor:1000,note:"",frequency:"monthly",startDate:"2026-01-31",cursor:0,paused:false};
describe("Recurring calendar",()=>{
    it("clamps February without drifting from the original monthly anchor",()=>{
        expect([0,1,2,3].map(i=>occurrenceDate(rule,i))).toEqual(["2026-01-31","2026-02-28","2026-03-31","2026-04-30"]);
    });
    it("preserves leap day for yearly schedules",()=>{
        const r={...rule,startDate:"2024-02-29",frequency:"yearly" as const};
        expect(occurrenceDate(r,1)).toBe("2025-02-28");expect(occurrenceDate(r,4)).toBe("2028-02-29");
    });
    it("uses civil days across month and year boundaries",()=>{
        expect(occurrenceDate({...rule,startDate:"2026-12-31",frequency:"daily"},1)).toBe("2027-01-01");
        expect(occurrenceDate({...rule,frequency:"weekly"},1)).toBe("2026-02-07");
    });
    it("honors inclusive end dates and pause",()=>{
        const r={...rule,endDate:"2026-02-28",cursor:1};
        expect(nextOccurrence(r)).toBe("2026-02-28");
        expect(nextOccurrence({...r,cursor:2})).toBeUndefined();
        expect(dueRules([{...r,paused:true}],"2026-03-01")).toEqual([]);
    });
    it("returns earliest unresolved dates rather than skipping overdue periods",()=>{
        expect(dueRules([rule,{...rule,id:"earlier",startDate:"2026-01-01"}],"2026-04-01").map(x=>x.date)).toEqual(["2026-01-01","2026-01-31"]);
    });
    it("validates safe amounts, cursor and date bounds",()=>{
        for(const r of [{...rule,cursor:-1},{...rule,amountMinor:0},{...rule,startDate:"2026-02-30"},{...rule,endDate:"2026-01-01"},{...rule,frequency:"hourly"}])expect(isValidRecurringRule(r)).toBe(false);
        expect(occurrenceDate({...rule,startDate:"9999-12-31",frequency:"daily"},1)).toBeUndefined();
        expect(occurrenceId("a","2026-01-01")).not.toBe(occurrenceId("a","2026-01-02"));
    });
});