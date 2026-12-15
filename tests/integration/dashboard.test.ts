import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {IDBFactory} from "fake-indexeddb";
import {openDatabase} from "../../src/storage/database.js";
import {createBackup} from "../../src/storage/backup.js";
import {restoreBackup} from "../../src/storage/restore.js";
import {buildDashboard} from "../../src/application/queries/dashboard.js";
import {FinanceService} from "../../src/application/services/finance-service.js";
import {IndexedDbFinanceRepository} from "../../src/infrastructure/indexeddb/finance-repository.js";
import {makeFinanceFixture,TEST_DATE} from "../fixtures/finance.fixture";
let db:IDBDatabase;
beforeEach(async()=>{vi.stubGlobal("indexedDB",new IDBFactory());db=await openDatabase();await restoreBackup(db,makeFinanceFixture());});
afterEach(()=>{db?.close();vi.unstubAllGlobals();});
describe("Read-only dashboard snapshot",()=>{
    it("refreshes goals, posted refunds and budget usage without writing any record",async()=>{
        const finance=new FinanceService(new IndexedDbFinanceRepository(db));
        await finance.saveGoal({id:"g",name:"Emergency",currency:"JPY",targetMinor:5000,sourceKind:"account",sourceId:"wallet-jpy",manualMinor:0,note:""});
        const before=await createBackup(db);
        const opts={currency:"JPY" as const,asOf:TEST_DATE,month:"2026-11",trendMonths:6 as const};
        expect(buildDashboard(before,opts).goals[0].savedMinor).toBe(3598);
        const original=before.transactions.find(t=>t.id==="tx-food")!;
        await finance.refundTransaction(original,{id:"refund",refundOfId:original.id,accountId:original.accountId,kind:"expense",categoryId:"food",amountMinor:200,date:TEST_DATE,note:""},TEST_DATE);
        const updated=await createBackup(db),d=buildDashboard(updated,opts);
        expect(d.goals[0].savedMinor).toBe(3798);
        expect(d.budgets[0].spentMinor).toBe(452);
        expect(d.total.netWorthMinor).toBe(-5652);
        const after=await createBackup(db);
        expect({...after,exportedAt:updated.exportedAt}).toEqual(updated);
    });
});