import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import ExcelJS from "exceljs";
import { makeFinanceFixture,TEST_DATE } from "../fixtures/finance.fixture";
import { openDatabase } from "../../src/storage/database.js";
import { createBackup, BACKUP_STORES } from "../../src/storage/backup.js";
import { parseBackup,restoreBackup } from "../../src/storage/restore.js";
import { FinanceService } from "../../src/application/services/finance-service.js";
import { IndexedDbFinanceRepository } from "../../src/infrastructure/indexeddb/finance-repository.js";
import type { FinancialGoal } from "../../src/domain/finance/goal";
import { goalProgress } from "../../src/domain/finance/goal.js";
import { buildFinanceOverview } from "../../src/domain/finance/finance-overview.js";
import { inspectFinanceIntegrity } from "../../src/storage/integrity.js";
import { recoverDeletedRecord } from "../../src/storage/recover-record.js";

let db:IDBDatabase,finance:FinanceService;
beforeEach(async()=>{
    vi.stubGlobal("indexedDB",new IDBFactory());vi.stubGlobal("ExcelJS",ExcelJS);
    db=await openDatabase();finance=new FinanceService(new IndexedDbFinanceRepository(db));await restoreBackup(db,makeFinanceFixture());
});
afterEach(()=>{db?.close();vi.restoreAllMocks();vi.unstubAllGlobals();});
function goal(id="g"):FinancialGoal{return {id,name:"Emergency fund",currency:"JPY",targetMinor:10000,sourceKind:"manual",manualMinor:3000,note:""};}
async function current(){return (await createBackup(db)).goals[0];}
describe("Financial goals",()=>{
    it("creates a manual goal without changing assets, records or currency totals",async()=>{
        const before=await createBackup(db);
        await finance.saveGoal(goal());
        const after=await createBackup(db);
        expect(after.goals[0]).toMatchObject({revision:1,createdAt:expect.any(String)});
        expect(buildFinanceOverview(after)).toEqual(buildFinanceOverview(before));
        expect(goalProgress(after.goals[0],buildFinanceOverview(after),TEST_DATE)).toMatchObject({savedMinor:3000,remainingMinor:7000,percent:30,status:"active"});
        expect(inspectFinanceIntegrity(after).ok).toBe(true);
    });
    it("links savings live balances, and protects the source from deletion",async()=>{
        await finance.saveGoal({...goal(),sourceKind:"savings",sourceId:"saving-1",manualMinor:0});
        const snapshot=await createBackup(db),plan=snapshot.savingsPlans[0];
        expect(goalProgress(snapshot.goals[0],buildFinanceOverview(snapshot),TEST_DATE).savedMinor).toBe(3550);
        const ctx={plan,movements:snapshot.savingsMovements};
        await finance.mutateSavings(ctx,{kind:"addMovement",movement:{id:"extra",savingsId:plan.id,accountId:plan.accountId,kind:"deposit",date:TEST_DATE,amountMinor:100,note:""}},TEST_DATE);
        const next=await createBackup(db);
        expect(goalProgress(next.goals[0],buildFinanceOverview(next),TEST_DATE).savedMinor).toBe(3650);
        const empty={...plan,id:"empty-plan"};
        await finance.createSavings(empty,TEST_DATE);
        await finance.saveGoal({...goal("g2"),sourceKind:"savings",sourceId:empty.id,manualMinor:0});
        const persisted=(await createBackup(db)).savingsPlans.find(p=>p.id===empty.id)!;
        await expect(finance.mutateSavings({plan:persisted,movements:[]},{kind:"deletePlan"},TEST_DATE)).rejects.toThrow();
    });
    it("links account balances dynamically and reverts completion when spent",async()=>{
        await finance.saveGoal({...goal(),targetMinor:3000,sourceKind:"account",sourceId:"wallet-jpy",manualMinor:0});
        let backup=await createBackup(db);
        expect(goalProgress(backup.goals[0],buildFinanceOverview(backup),TEST_DATE).status).toBe("completed");
        await finance.createTransaction({id:"new-spend",accountId:"wallet-jpy",kind:"expense",categoryId:"food",amountMinor:1000,date:TEST_DATE,note:""},"JPY",TEST_DATE);
        backup=await createBackup(db);
        expect(goalProgress(backup.goals[0],buildFinanceOverview(backup),TEST_DATE)).toMatchObject({savedMinor:2598,status:"active"});
    });
    it("rejects duplicate source, different currency, missing source and credit card",async()=>{
        const g={...goal(),sourceKind:"account" as const,sourceId:"wallet-jpy",manualMinor:0};
        await finance.saveGoal(g);
        await expect(finance.saveGoal({...g,id:"duplicate"})).rejects.toThrow();
        await expect(finance.saveGoal({...g,id:"wrong",currency:"USD"})).rejects.toThrow();
        await expect(finance.saveGoal({...g,id:"missing",sourceId:"unknown"})).rejects.toThrow();
        await finance.createAccount({id:"card",name:"Card",kind:"credit_card",currency:"JPY",openingBalanceMinor:0,openingBalanceDate:TEST_DATE},TEST_DATE);
        await expect(finance.saveGoal({...g,id:"credit",sourceId:"card"})).rejects.toThrow();
    });
    it("serializes concurrent edits and recovers deleted goals",async()=>{
        await finance.saveGoal(goal());const before=await current();
        const results=await Promise.allSettled([finance.saveGoal({...before,manualMinor:5000},before),finance.saveGoal({...before,manualMinor:6000},before)]);
        expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
        const next=await current();expect(next.revision).toBe(2);
        await finance.deleteGoal(next);
        const deleted=await createBackup(db);expect(deleted.goals).toEqual([]);
        await recoverDeletedRecord(db,deleted.recordHistory.at(-1)!.id,deleted);
        expect(await current()).toMatchObject({manualMinor:next.manualMinor,revision:3});
    });
    it("rolls back goal creation if audit write fails",async()=>{
        const original=IDBObjectStore.prototype.add;
        vi.spyOn(IDBObjectStore.prototype,"add").mockImplementation(function(this:typeof IDBObjectStore.prototype,...args:Parameters<typeof IDBObjectStore.prototype.add>){
            if(this.name==="recordHistory")throw new Error("audit failure");return original.apply(this,args);
        });
        await expect(finance.saveGoal(goal())).rejects.toThrow();
        vi.restoreAllMocks();expect((await createBackup(db)).goals).toEqual([]);
    });
    it("round-trips backup v7 and migrates v6 without inventing goals",async()=>{
        await finance.saveGoal(goal());const backup=await createBackup(db);
        expect(parseBackup(JSON.stringify(backup))).toEqual(backup);
        const {goals,recordHistory,...rest}=backup;
        expect(parseBackup(JSON.stringify({...rest,formatVersion:6,recordHistory:[]})).goals).toEqual([]);
        expect(()=>parseBackup(JSON.stringify({...rest,formatVersion:6,recordHistory:[],goals}))).toThrow();
        expect(()=>parseBackup(JSON.stringify({...backup,goals:[{...goals[0],targetMinor:0}]}))).toThrow();
    });
    it("upgrades v8 in place without changing existing records",async()=>{
        db.close();vi.stubGlobal("indexedDB",new IDBFactory());
        const old=await new Promise<IDBDatabase>((resolve,reject)=>{
            const req=indexedDB.open("mafiko",8);
            req.onupgradeneeded=()=>{for(const name of BACKUP_STORES.filter(s=>s!=="goals" && s!=="recurringRules")){
                const store=req.result.createObjectStore(name,{keyPath:name==="recordHistory"?"sequence":"id"});
                for(const row of makeFinanceFixture()[name])store.add(row);
            }};
            req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
        });old.close();db=await openDatabase();
        expect(db.version).toBe(11);const backup=await createBackup(db);
        expect(backup.goals).toEqual([]);expect(backup.accounts).toEqual(makeFinanceFixture().accounts);
    });
    it("exports precision-safe USD goal amounts and percentage",async()=>{
        await finance.saveGoal({...goal(),currency:"USD",targetMinor:10000,manualMinor:2550});
        const {createExcelWorkbook}=await import("../../src/storage/export-excel.js");
        const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await (await createExcelWorkbook(await createBackup(db))).arrayBuffer());
        const sheet=workbook.getWorksheet("Goals")!;
        expect(sheet.getRow(2).getCell(4).value).toBe(100);
        expect(sheet.getRow(2).getCell(5).value).toBe(25.5);
        expect(sheet.getRow(2).getCell(6).value).toBe(74.5);
        expect(sheet.getRow(2).getCell(7).value).toBeCloseTo(.255);
    });
    it("reports overdue and overfunded targets without negative remaining amounts",()=>{
        const overview=buildFinanceOverview(makeFinanceFixture());
        expect(goalProgress({...goal(),deadline:"2026-11-25"},overview,TEST_DATE).status).toBe("overdue");
        expect(goalProgress({...goal(),manualMinor:12000},overview,TEST_DATE)).toMatchObject({remainingMinor:0,percent:100,status:"completed"});
    });
});
