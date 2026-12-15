import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import ExcelJS from "exceljs";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";
import { openDatabase } from "../../src/storage/database.js";
import { createBackup } from "../../src/storage/backup.js";
import { parseBackup, restoreBackup } from "../../src/storage/restore.js";
import { FinanceService } from "../../src/application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../../src/infrastructure/indexeddb/finance-repository.js";
import { buildFinanceOverview } from "../../src/domain/finance/finance-overview.js";
import { summarizeSavings } from "../../src/domain/finance/savings.js";
import type { SavingsPlan, SavingsMovement } from "../../src/domain/finance/savings";
import { recoverDeletedRecord } from "../../src/storage/recover-record.js";
import { inspectFinanceIntegrity } from "../../src/storage/integrity.js";

let db: IDBDatabase;
let finance: FinanceService;
const later = "2026-12-26";
beforeEach(async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("ExcelJS", ExcelJS);
    db = await openDatabase();
    finance = new FinanceService(new IndexedDbFinanceRepository(db));
    await restoreBackup(db, makeFinanceFixture());
});
afterEach(() => { db?.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function plan(id = "new-saving", kind: SavingsPlan["kind"] = "flexible"): SavingsPlan {
    return { id, name: "New savings", kind, accountId: "wallet-jpy", currency: "JPY",
        initialMinor: 1000, startDate: TEST_DATE, maturityDate: kind === "fixed" ? later : undefined,
        annualRateBps: 500, interestMethod: "simple", note: "" };
}
function move(p: SavingsPlan, id: string, kind: SavingsMovement["kind"], amountMinor: number, date = TEST_DATE): SavingsMovement {
    return { id, savingsId: p.id, accountId: p.accountId, kind, amountMinor, date, note: "" };
}
async function ctx(id = "new-saving") {
    const s = await finance.getFinanceSnapshot();
    return { plan: s.savingsPlans.find(p => p.id === id)!, movements: s.savingsMovements.filter(m => m.savingsId === id) };
}
describe("Savings management with atomic ledger and history", () => {
    it("creates a savings position without changing net worth", async () => {
        const before = buildFinanceOverview(await createBackup(db));
        await finance.createSavings(plan(), TEST_DATE);
        const after = await createBackup(db);
        expect(after.savingsPlans.find(p => p.id === "new-saving")).toMatchObject({ revision: 1, createdAt: expect.any(String) });
        expect(buildFinanceOverview(after).currencyTotals[0].netWorthMinor).toBe(before.currencyTotals[0].netWorthMinor);
        expect(buildFinanceOverview(after).positions.find(p => p.kind === "account")?.balanceMinor).toBe(2598);
        expect(after.recordHistory.at(-1)?.store).toBe("savingsPlans");
    });
    it("records all four movement kinds with only actual interest increasing net worth", async () => {
        await finance.createSavings(plan(), TEST_DATE);
        for (const [i, kind, amount] of [[1,"deposit",500],[2,"withdrawal",200],[3,"interestCash",50],[4,"interestCapitalized",25]] as const) {
            const c = await ctx();
            await finance.mutateSavings(c, { kind: "addMovement", movement: move(c.plan, "new-"+i, kind, amount) }, TEST_DATE);
        }
        const c = await ctx();
        expect(summarizeSavings(c.plan,c.movements)).toMatchObject({ balanceMinor: 1325, totalInterestMinor: 75 });
        const backup = await createBackup(db);
        expect(buildFinanceOverview(backup).currencyTotals[0].netWorthMinor).toBe(-5777);
        expect(inspectFinanceIntegrity(backup).ok).toBe(true);
        expect(parseBackup(JSON.stringify(backup))).toEqual(JSON.parse(JSON.stringify(backup)));
    });
    it("rejects credit-card funding and future effective dates", async () => {
        await finance.createAccount({ id:"card", name:"Card", kind:"credit_card", currency:"JPY", openingBalanceMinor:0, openingBalanceDate:TEST_DATE }, TEST_DATE);
        await expect(finance.createSavings({ ...plan(), accountId:"card" }, TEST_DATE)).rejects.toThrow();
        await expect(finance.createSavings({ ...plan(), startDate:later }, TEST_DATE)).rejects.toThrow();
    });
    it("rejects fixed-term deposits and partial withdrawals; permits actual early settlement", async () => {
        await finance.createSavings(plan("new-saving","fixed"), TEST_DATE);
        const c = await ctx();
        for (const kind of ["deposit","withdrawal"] as const) {
            await expect(finance.mutateSavings(c,{kind:"addMovement",movement:move(c.plan,"bad-"+kind,kind,500)},TEST_DATE)).rejects.toThrow();
        }
        await finance.mutateSavings(c,{kind:"addMovement",movement:move(c.plan,"close","withdrawal",1000)},TEST_DATE);
        const closed = await ctx();
        expect(summarizeSavings(closed.plan,closed.movements).status).toBe("closed");
    });
    it("rejects deletion of a deposit required by a later withdrawal", async () => {
        await finance.createSavings(plan(),TEST_DATE);
        let c = await ctx();
        await finance.mutateSavings(c,{kind:"addMovement",movement:move(c.plan,"deposit","deposit",500)},TEST_DATE);
        c=await ctx();
        await finance.mutateSavings(c,{kind:"addMovement",movement:move(c.plan,"withdraw","withdrawal",1400)},TEST_DATE);
        c=await ctx();
        await expect(finance.mutateSavings(c,{kind:"deleteMovement",expected:c.movements.find(m=>m.id==="deposit")!},TEST_DATE)).rejects.toThrow();
        expect((await ctx()).movements).toHaveLength(2);
    });
    it("rejects stale movement lists and serializes concurrent withdrawals", async () => {
        await finance.createSavings(plan(),TEST_DATE);
        const c=await ctx();
        const other=await openDatabase();
        try {
            const second=new FinanceService(new IndexedDbFinanceRepository(other));
            const result=await Promise.allSettled([
                finance.mutateSavings(c,{kind:"addMovement",movement:move(c.plan,"w1","withdrawal",700)},TEST_DATE),
                second.mutateSavings(c,{kind:"addMovement",movement:move(c.plan,"w2","withdrawal",700)},TEST_DATE),
            ]);
            expect(result.filter(r=>r.status==="fulfilled")).toHaveLength(1);
            expect(result.find(r=>r.status==="rejected")).toMatchObject({reason:{code:"RECORD_CONFLICT"}});
            expect(summarizeSavings((await ctx()).plan,(await ctx()).movements).balanceMinor).toBe(300);
        } finally {other.close();}
    });
    it("edits descriptive fields but locks terms once movements exist", async () => {
        await finance.createSavings(plan(),TEST_DATE);
        let c=await ctx();
        await finance.mutateSavings(c,{kind:"addMovement",movement:move(c.plan,"deposit","deposit",100)},TEST_DATE);
        c=await ctx();
        await expect(finance.mutateSavings(c,{kind:"updatePlan",next:{...c.plan,initialMinor:999}},TEST_DATE)).rejects.toThrow();
        await finance.mutateSavings(c,{kind:"updatePlan",next:{...c.plan,name:"Renamed"}},TEST_DATE);
        expect((await ctx()).plan).toMatchObject({name:"Renamed",revision:2});
    });
    it("edits, deletes and recovers a movement without losing audit metadata", async () => {
        await finance.createSavings(plan(),TEST_DATE);
        let c=await ctx();
        await finance.mutateSavings(c,{kind:"addMovement",movement:move(c.plan,"i","interestCash",10)},TEST_DATE);
        c=await ctx();
        await finance.mutateSavings(c,{kind:"updateMovement",expected:c.movements[0],next:{...c.movements[0],amountMinor:20}},TEST_DATE);
        c=await ctx();
        expect(c.movements[0].revision).toBe(2);
        await finance.mutateSavings(c,{kind:"deleteMovement",expected:c.movements[0]},TEST_DATE);
        const backup=await createBackup(db);
        await recoverDeletedRecord(db,backup.recordHistory.at(-1)!.id,backup);
        expect((await ctx()).movements[0]).toMatchObject({amountMinor:20,revision:3});
    });
    it("renews atomically, preserving balances and linking the new plan", async () => {
        await finance.createSavings(plan("new-saving","fixed"),TEST_DATE);
        const c=await ctx();
        const next={...plan("renewed","fixed"), startDate:later, maturityDate:"2027-01-26", renewedFromId:c.plan.id};
        const withdrawal=move(c.plan,"settlement","withdrawal",1000,later);
        const before=buildFinanceOverview(await createBackup(db)).currencyTotals;
        await finance.mutateSavings(c,{kind:"renew",withdrawal,next},later);
        const backup=await createBackup(db);
        expect(buildFinanceOverview(backup).currencyTotals).toEqual(before);
        expect(summarizeSavings((await ctx()).plan,(await ctx()).movements).status).toBe("closed");
        expect((await ctx("renewed")).plan.renewedFromId).toBe(c.plan.id);
        expect(backup.recordHistory.slice(-2).map(e=>e.store)).toEqual(["savingsMovements","savingsPlans"]);
        const closed=await ctx();
        await expect(finance.mutateSavings(closed,{kind:"deleteMovement",expected:closed.movements[0]},later)).rejects.toThrow();
    });
    it("rolls back renewal if the second history write fails", async () => {
        await finance.createSavings(plan("new-saving","fixed"),TEST_DATE);
        const c=await ctx();
        const next={...plan("renewed","fixed"),startDate:later,maturityDate:"2027-01-26",renewedFromId:c.plan.id};
        const original=IDBObjectStore.prototype.add;
        let writes=0;
        vi.spyOn(IDBObjectStore.prototype,"add").mockImplementation(function(this:typeof IDBObjectStore.prototype,...args:Parameters<typeof IDBObjectStore.prototype.add>){
            if(this.name==="recordHistory" && ++writes===2) throw new Error("History failure");
            return original.apply(this,args);
        });
        await expect(finance.mutateSavings(c,{kind:"renew",withdrawal:move(c.plan,"settle","withdrawal",1000,later),next},later)).rejects.toThrow();
        vi.restoreAllMocks();
        expect((await ctx()).movements).toEqual([]);
        expect((await createBackup(db)).savingsPlans.some(p=>p.id==="renewed")).toBe(false);
    });
    it("deletes and recovers a plan without movements", async () => {
        await finance.createSavings(plan(),TEST_DATE);
        await finance.mutateSavings(await ctx(),{kind:"deletePlan"},TEST_DATE);
        const backup=await createBackup(db);
        expect(backup.savingsPlans.some(p=>p.id==="new-saving")).toBe(false);
        await recoverDeletedRecord(db,backup.recordHistory.at(-1)!.id,backup);
        expect((await ctx()).plan.revision).toBe(2);
    });
    it("exports savings and movements in correct currency units", async () => {
        const fixture=makeFinanceFixture();
        fixture.accounts[0].currency="USD";
        fixture.budgets=[]; fixture.loans=[]; fixture.loanPayments=[];
        fixture.savingsPlans[0].currency="USD";
        const {createExcelWorkbook}=await import("../../src/storage/export-excel.js");
        const workbook=new ExcelJS.Workbook();
        await workbook.xlsx.load(await (await createExcelWorkbook(fixture)).arrayBuffer());
        const savings=workbook.getWorksheet("Savings")!;
        const movements=workbook.getWorksheet("Savings Movements")!;
        expect(savings.getRow(2).getCell(11).value).toBe(35.5);
        expect(movements.rowCount).toBe(5);
        expect(movements.getRow(2).getCell(8).value).toBe(10);
    });
});
