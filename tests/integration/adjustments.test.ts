import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {IDBFactory,IDBObjectStore} from "fake-indexeddb";
import ExcelJS from "exceljs";
import {makeFinanceFixture,TEST_DATE} from "../fixtures/finance.fixture";
import {openDatabase} from "../../src/storage/database.js";
import {createBackup} from "../../src/storage/backup.js";
import {parseBackup,restoreBackup} from "../../src/storage/restore.js";
import {FinanceService} from "../../src/application/services/finance-service.js";
import {IndexedDbFinanceRepository} from "../../src/infrastructure/indexeddb/finance-repository.js";
import {buildFinanceOverview} from "../../src/domain/finance/finance-overview.js";
import {summarizeMonth} from "../../src/domain/finance/monthly-summary.js";
import {summarizeBudget} from "../../src/domain/finance/budget.js";
import type {Transaction} from "../../src/domain/finance/transaction";
import {refundableAllocations} from "../../src/domain/finance/transaction-adjustments.js";
import {recoverDeletedRecord} from "../../src/storage/recover-record.js";
import {createLedgerCsv} from "../../src/storage/export-csv.js";
import {prepareCsvImport} from "../../src/storage/import-csv.js";
import {analyzeImportIdentity} from "../../src/storage/csv-identity.js";
import {commitCsvImport} from "../../src/storage/commit-csv.js";
import {commitExcelImport} from "../../src/storage/commit-excel.js";
import {inspectFinanceIntegrity} from "../../src/storage/integrity.js";
let db:IDBDatabase,finance:FinanceService;
beforeEach(async()=>{
    vi.stubGlobal("indexedDB",new IDBFactory());vi.stubGlobal("ExcelJS",ExcelJS);
    db=await openDatabase();finance=new FinanceService(new IndexedDbFinanceRepository(db));await restoreBackup(db,makeFinanceFixture());
});
afterEach(()=>{db?.close();vi.restoreAllMocks();vi.unstubAllGlobals();});
async function original(){return (await createBackup(db)).transactions.find(t=>t.id==="tx-food")!;}
function refund(t:Transaction,id="r1",amountMinor=200,date=TEST_DATE,categoryId=t.categoryId):Transaction {
    return {id,accountId:t.accountId,kind:"expense",refundOfId:t.id,amountMinor,date,categoryId,note:"Refund"};
}
const allocation=[{categoryId:"food",amountMinor:400},{categoryId:"shopping",amountMinor:252}];
describe("Refund and split transactions",()=>{
    it("splits one cash movement into report categories without changing net worth",async()=>{
        const before=buildFinanceOverview(await createBackup(db));
        await finance.splitTransaction(await original(),allocation);
        const backup=await createBackup(db),after=buildFinanceOverview(backup);
        expect(after.currencyTotals).toEqual(before.currencyTotals);
        const summary=summarizeMonth(after.reportTransactions,"wallet-jpy","2026-11");
        expect(summary.expense).toBe(11152);
        expect(summary.expenseByCategory.get("food")).toBe(400);
        expect(summary.expenseByCategory.get("shopping")).toBe(252);
        expect(summarizeBudget(backup.budgets[0],backup.accounts,after.reportTransactions).spentMinor).toBe(400);
        expect(backup.transactions).toHaveLength(2);expect(inspectFinanceIntegrity(backup).ok).toBe(true);
    });
    it("rejects duplicate categories, wrong totals and incorrect kind; supports unsplitting",async()=>{
        let t=await original();
        for(const parts of [[{categoryId:"food",amountMinor:1},{categoryId:"shopping",amountMinor:1}],[{categoryId:"food",amountMinor:400},{categoryId:"food",amountMinor:252}],[{categoryId:"salary",amountMinor:400},{categoryId:"shopping",amountMinor:252}]])
            await expect(finance.splitTransaction(t,parts)).rejects.toThrow();
        await finance.splitTransaction(t,allocation);t=await original();
        await finance.splitTransaction(t,[],"food");expect((await original()).allocations).toBeUndefined();
    });
    it("records refund as negative expense rather than income",async()=>{
        const t=await original();await finance.refundTransaction(t,refund(t),TEST_DATE);
        const backup=await createBackup(db),overview=buildFinanceOverview(backup);
        expect(overview.currencyTotals[0].netWorthMinor).toBe(-5652);
        expect(summarizeMonth(overview.reportTransactions,t.accountId,"2026-11")).toMatchObject({expense:10952,income:300});
        expect(summarizeBudget(backup.budgets[0],backup.accounts,overview.reportTransactions).spentMinor).toBe(452);
    });
    it("recognizes refunds in the actual receipt month",async()=>{
        const t=await original();await finance.refundTransaction(t,refund(t,"r1",200,"2026-12-01"),"2026-12-01");
        const overview=buildFinanceOverview(await createBackup(db));
        expect(summarizeMonth(overview.reportTransactions,t.accountId,"2026-12")).toMatchObject({expense:-200,income:0,net:200});
    });
    it("enforces cumulative refund caps per allocated category",async()=>{
        await finance.splitTransaction(await original(),allocation);const t=await original();
        await finance.refundTransaction(t,refund(t,"r1",300,TEST_DATE,"food"),TEST_DATE);
        await expect(finance.refundTransaction(t,refund(t,"r2",101,TEST_DATE,"food"),TEST_DATE)).rejects.toThrow();
        await finance.refundTransaction(t,refund(t,"r3",252,TEST_DATE,"shopping"),TEST_DATE);
        expect(refundableAllocations(t,(await createBackup(db)).transactions)).toEqual([{categoryId:"food",amountMinor:100}]);
    });
    it("rejects cross-account refunds, dates before purchase and future dates",async()=>{
        const t=await original();
        for(const r of [{...refund(t),accountId:"unknown"},refund(t,"early",100,"2026-11-25"),refund(t,"future",100,"2026-12-01"),refund(t,"wrong",100,TEST_DATE,"shopping")])
            await expect(finance.refundTransaction(t,r,TEST_DATE)).rejects.toThrow();
    });
    it("protects linked originals, and recovers deleted refunds without double counting",async()=>{
        const t=await original();await finance.refundTransaction(t,refund(t),TEST_DATE);
        await expect(finance.deleteTransaction(t)).rejects.toThrow();
        await expect(finance.updateTransaction(t,{...t,amountMinor:100},TEST_DATE)).rejects.toThrow();
        await expect(finance.splitTransaction(t,allocation)).rejects.toThrow();
        let backup=await createBackup(db);await finance.deleteTransaction(backup.transactions.find(t=>t.id==="r1")!);
        backup=await createBackup(db);expect(buildFinanceOverview(backup).currencyTotals[0].netWorthMinor).toBe(-5852);
        await recoverDeletedRecord(db,backup.recordHistory.at(-1)!.id,backup);
        expect(buildFinanceOverview(await createBackup(db)).currencyTotals[0].netWorthMinor).toBe(-5652);
    });
    it("serializes concurrent refunds to prevent over-refunding",async()=>{
        const t=await original();const other=await openDatabase();
        try{
            const second=new FinanceService(new IndexedDbFinanceRepository(other));
            const results=await Promise.allSettled([finance.refundTransaction(t,refund(t,"a",400),TEST_DATE),second.refundTransaction(t,refund(t,"b",400),TEST_DATE)]);
            expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
            expect((await createBackup(db)).transactions.filter(t=>t.refundOfId)).toHaveLength(1);
        }finally{other.close();}
    });
    it("rolls back if audit persistence fails",async()=>{
        const t=await original();const add=IDBObjectStore.prototype.add;
        vi.spyOn(IDBObjectStore.prototype,"add").mockImplementation(function(this:typeof IDBObjectStore.prototype,...args:Parameters<typeof IDBObjectStore.prototype.add>){
            if(this.name==="recordHistory")throw new Error("audit");return add.apply(this,args);
        });
        await expect(finance.refundTransaction(t,refund(t),TEST_DATE)).rejects.toThrow();vi.restoreAllMocks();
        expect((await createBackup(db)).transactions).toEqual(makeFinanceFixture().transactions);
    });
    it("round trips v9 and rejects orphan refunds or a downgraded advanced backup",async()=>{
        const t=await original();await finance.refundTransaction(t,refund(t),TEST_DATE);
        const b=await createBackup(db);expect(parseBackup(JSON.stringify(b))).toEqual(b);
        expect(()=>parseBackup(JSON.stringify({...b,formatVersion:8}))).toThrow();
        expect(()=>parseBackup(JSON.stringify({...b,transactions:b.transactions.filter(t=>t.id!=="tx-food")}))).toThrow();
    });
    it("round trips CSV v4 and detects duplicates with original links",async()=>{
        await finance.splitTransaction(await original(),allocation);
        const t=await original();await finance.refundTransaction(t,refund(t,"r1",100,TEST_DATE,"food"),TEST_DATE);
        const backup=await createBackup(db),csv=createLedgerCsv(backup);
        expect(csv).toContain("CSV v4");
        await restoreBackup(db,{...backup,transactions:[],recordHistory:[]});
        const empty=await createBackup(db),parsed=prepareCsvImport(csv,empty.accounts,empty.categories);
        expect(parsed.errors).toEqual([]);
        const analysis=analyzeImportIdentity(parsed.rows,empty);
        await commitCsvImport(db,csv,analysis.newRows,empty);
        const restored=await createBackup(db);
        expect(buildFinanceOverview(restored).currencyTotals).toEqual(buildFinanceOverview(backup).currencyTotals);
        expect(analyzeImportIdentity(parsed.rows,restored).duplicates.size).toBe(3);
        expect(restored.transactions.find(t=>t.id==="r1")?.refundOfId).toBe("tx-food");
    });
    it("round trips Excel v3 with adjustment columns and correct monthly report",async()=>{
        await finance.splitTransaction(await original(),allocation);
        const t=await original();await finance.refundTransaction(t,refund(t,"r1",100,TEST_DATE,"food"),TEST_DATE);
        const backup=await createBackup(db);
        const {createExcelWorkbook}=await import("../../src/storage/export-excel.js");
        const {prepareExcelImport}=await import("../../src/storage/import-excel.js");
        const bytes=await (await createExcelWorkbook(backup)).arrayBuffer();
        const wb=new ExcelJS.Workbook();await wb.xlsx.load(bytes);
        expect(wb.getWorksheet("Transactions")!.getRow(1).getCell(7).value).toBe("Số tiền (Excel v3)");
        expect(wb.getWorksheet("Monthly Report")!.getRow(2).getCell(4).value).toBe(11052);
        await restoreBackup(db,{...backup,transactions:[],recordHistory:[]});
        const empty=await createBackup(db),preview=await prepareExcelImport(bytes,empty);
        await commitExcelImport(db,empty,preview.newRows);
        const restored=await createBackup(db);
        expect(buildFinanceOverview(restored).currencyTotals).toEqual(buildFinanceOverview(backup).currencyTotals);
        expect((await prepareExcelImport(bytes,restored)).duplicates.size).toBe(3);
    });
});