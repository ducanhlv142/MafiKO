import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {IDBFactory,IDBObjectStore} from "fake-indexeddb";
import ExcelJS from "exceljs";
import {makeFinanceFixture,TEST_DATE} from "../fixtures/finance.fixture";
import {openDatabase} from "../../src/storage/database.js";
import {createBackup,BACKUP_STORES} from "../../src/storage/backup.js";
import {parseBackup,restoreBackup} from "../../src/storage/restore.js";
import {FinanceService} from "../../src/application/services/finance-service.js";
import {IndexedDbFinanceRepository} from "../../src/infrastructure/indexeddb/finance-repository.js";
import {buildFinanceOverview} from "../../src/domain/finance/finance-overview.js";
import {occurrenceId,nextOccurrence} from "../../src/domain/finance/recurring.js";
import type {RecurringRule} from "../../src/domain/finance/recurring";
import {recoverDeletedRecord} from "../../src/storage/recover-record.js";
import {inspectFinanceIntegrity} from "../../src/storage/integrity.js";
let db:IDBDatabase,finance:FinanceService;
beforeEach(async()=>{
    vi.stubGlobal("indexedDB",new IDBFactory());vi.stubGlobal("ExcelJS",ExcelJS);
    db=await openDatabase();finance=new FinanceService(new IndexedDbFinanceRepository(db));await restoreBackup(db,makeFinanceFixture());
});
afterEach(()=>{db?.close();vi.restoreAllMocks();vi.unstubAllGlobals();});
function rule():RecurringRule{return {id:"rent",name:"Rent",accountId:"wallet-jpy",currency:"JPY",kind:"expense",amountMinor:1000,categoryId:"housing",note:"Rent",frequency:"monthly",startDate:TEST_DATE,cursor:0,paused:false};}
async function current(){return (await createBackup(db)).recurringRules[0];}
describe("Recurring schedules",()=>{
    it("creates a schedule without posting, then posts exactly once with audit",async()=>{
        const before=await createBackup(db);await finance.saveRecurring(rule());
        expect(buildFinanceOverview(await createBackup(db))).toEqual(buildFinanceOverview(before));
        const saved=await current();await finance.resolveRecurring(saved,TEST_DATE,"post",TEST_DATE);
        const after=await createBackup(db);const id=occurrenceId(saved.id,TEST_DATE);
        expect(after.transactions.find(t=>t.id===id)).toMatchObject({amountMinor:1000,date:TEST_DATE,revision:1});
        expect(after.recurringRules[0]).toMatchObject({cursor:1,revision:2});
        expect(after.recordHistory.slice(-2).map(e=>e.store)).toEqual(["transactions","recurringRules"]);
        expect(buildFinanceOverview(after).currencyTotals[0].netWorthMinor).toBe(-6852);
        expect(inspectFinanceIntegrity(after).ok).toBe(true);
        await expect(finance.resolveRecurring(saved,TEST_DATE,"post",TEST_DATE)).rejects.toMatchObject({code:"RECORD_CONFLICT"});
    });
    it("skips without touching balances, and preserves paused backlog",async()=>{
        await finance.saveRecurring(rule());let r=await current();
        await finance.saveRecurring({...r,paused:true},r);r=await current();
        await expect(finance.resolveRecurring(r,TEST_DATE,"post",TEST_DATE)).rejects.toThrow();
        await finance.saveRecurring({...r,paused:false},r);r=await current();
        await finance.resolveRecurring(r,TEST_DATE,"skip",TEST_DATE);
        expect((await createBackup(db)).transactions).toEqual(makeFinanceFixture().transactions);
        expect(nextOccurrence(await current())).toBe("2026-12-26");
    });
    it("rejects early posting, mismatched currencies, invalid dates and altered cursor",async()=>{
        await expect(finance.saveRecurring({...rule(),currency:"USD"})).rejects.toThrow();
        await expect(finance.saveRecurring({...rule(),startDate:"2025-01-01"})).rejects.toThrow();
        await finance.saveRecurring(rule());const r=await current();
        await expect(finance.resolveRecurring(r,TEST_DATE,"post","2026-11-25")).rejects.toThrow();
        await expect(finance.saveRecurring({...r,cursor:1},r)).rejects.toThrow();
        await expect(finance.saveRecurring({...r,frequency:"weekly"},r)).rejects.toThrow();
        expect((await current()).cursor).toBe(0);
    });
    it("serializes concurrent posting from separate connections",async()=>{
        await finance.saveRecurring(rule());const r=await current();const other=await openDatabase();
        try{
            const second=new FinanceService(new IndexedDbFinanceRepository(other));
            const results=await Promise.allSettled([finance.resolveRecurring(r,TEST_DATE,"post",TEST_DATE),second.resolveRecurring(r,TEST_DATE,"post",TEST_DATE)]);
            expect(results.filter(x=>x.status==="fulfilled")).toHaveLength(1);
            expect((await createBackup(db)).transactions.filter(t=>t.id===occurrenceId(r.id,TEST_DATE))).toHaveLength(1);
        }finally{other.close();}
    });
    it("rolls back posted transaction if advancing the schedule audit fails",async()=>{
        await finance.saveRecurring(rule());const r=await current();const original=IDBObjectStore.prototype.add;let n=0;
        vi.spyOn(IDBObjectStore.prototype,"add").mockImplementation(function(this:typeof IDBObjectStore.prototype,...args:Parameters<typeof IDBObjectStore.prototype.add>){
            if(this.name==="recordHistory"&&++n===2)throw new Error("audit failure");return original.apply(this,args);
        });
        await expect(finance.resolveRecurring(r,TEST_DATE,"post",TEST_DATE)).rejects.toThrow();
        vi.restoreAllMocks();const backup=await createBackup(db);
        expect(backup.transactions).toEqual(makeFinanceFixture().transactions);expect(backup.recurringRules[0].cursor).toBe(0);
    });
    it("blocks posting an archived category, while permitting skip",async()=>{
        await finance.saveRecurring(rule());const r=await current();
        const cat=(await finance.listCategories()).find(c=>c.id==="housing")!;
        await finance.archiveCategory(cat);
        await expect(finance.resolveRecurring(r,TEST_DATE,"post",TEST_DATE)).rejects.toThrow();
        await finance.resolveRecurring(r,TEST_DATE,"skip",TEST_DATE);expect((await current()).cursor).toBe(1);
    });
    it("deletes and recovers schedules without changing posted transactions",async()=>{
        await finance.saveRecurring(rule());await finance.resolveRecurring(await current(),TEST_DATE,"post",TEST_DATE);
        await finance.deleteRecurring(await current());
        const deleted=await createBackup(db);expect(deleted.recurringRules).toEqual([]);
        await recoverDeletedRecord(db,deleted.recordHistory.at(-1)!.id,deleted);
        const after=await createBackup(db);expect(after.transactions).toEqual(deleted.transactions);
        expect(after.recurringRules[0]).toMatchObject({cursor:1,revision:3});
    });
    it("blocks stable replay even if the generated transaction has been deleted",async()=>{
        await finance.saveRecurring(rule());await finance.resolveRecurring(await current(),TEST_DATE,"post",TEST_DATE);
        let backup=await createBackup(db);const posted=backup.transactions.find(t=>t.id===occurrenceId("rent",TEST_DATE))!;
        await finance.deleteTransaction(posted);backup=await createBackup(db);
        // Simulate restoring a lagging rule cursor from a backup.
        backup.recurringRules[0].cursor=0;await restoreBackup(db,backup);
        await expect(finance.resolveRecurring(await current(),TEST_DATE,"post",TEST_DATE)).rejects.toMatchObject({code:"RECORD_CONFLICT"});
        expect((await createBackup(db)).transactions.some(t=>t.id===posted.id)).toBe(false);
    });
    it("round-trips v8 backups and migrates v7",async()=>{
        await finance.saveRecurring(rule());const b=await createBackup(db);
        expect(parseBackup(JSON.stringify(b))).toEqual(b);
        const {recurringRules,...rest}=b;
        expect(parseBackup(JSON.stringify({...rest,formatVersion:7})).recurringRules).toEqual([]);
        expect(()=>parseBackup(JSON.stringify({...rest,formatVersion:7,recurringRules}))).toThrow();
    });
    it("upgrades v9 without rewriting existing stores",async()=>{
        db.close();vi.stubGlobal("indexedDB",new IDBFactory());
        const old=await new Promise<IDBDatabase>((resolve,reject)=>{
            const req=indexedDB.open("mafiko",9);
            req.onupgradeneeded=()=>{for(const name of BACKUP_STORES.filter(s=>s!=="recurringRules")){
                const store=req.result.createObjectStore(name,{keyPath:name==="recordHistory"?"sequence":"id"});
                for(const row of makeFinanceFixture()[name])store.add(row);
            }};
            req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
        });old.close();db=await openDatabase();
        expect(db.version).toBe(11);const b=await createBackup(db);expect(b.recurringRules).toEqual([]);expect(b.accounts).toEqual(makeFinanceFixture().accounts);
    });
    it("exports recurring amounts in the correct currency units",async()=>{
        await finance.createAccount({id:"usd",name:"USD",kind:"cash",currency:"USD",openingBalanceMinor:10000,openingBalanceDate:TEST_DATE},TEST_DATE);
        await finance.saveRecurring({...rule(),accountId:"usd",currency:"USD",amountMinor:1999});
        const {createExcelWorkbook}=await import("../../src/storage/export-excel.js");
        const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await (await createExcelWorkbook(await createBackup(db))).arrayBuffer());
        expect(workbook.getWorksheet("Recurring")!.getRow(2).getCell(6).value).toBe(19.99);
    });
});