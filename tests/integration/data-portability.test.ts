import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {IDBFactory} from "fake-indexeddb";
import {compareLedgers,createRestoreCheckpoint,verifyCheckpointFile} from "../../src/storage/data-portability.js";
import {createBackup,BACKUP_STORES} from "../../src/storage/backup.js";
import {openDatabase} from "../../src/storage/database.js";
import {parseBackup,restoreBackup} from "../../src/storage/restore.js";
import {unlockBackup} from "../../src/storage/protected-backup.js";
import {buildFinanceOverview} from "../../src/domain/finance/finance-overview.js";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
const password="unique safety passphrase 123";
let db:IDBDatabase;
beforeEach(async()=>{vi.stubGlobal("indexedDB",new IDBFactory());db=await openDatabase();});
afterEach(()=>{db?.close();vi.unstubAllGlobals();});
describe("Data portability and pre-restore safety",()=>{
    it("permits a clean device to import without a redundant safety copy",async()=>{
        const current=await createBackup(db),incoming=makeFinanceFixture();
        const report=compareLedgers(current,incoming);
        expect(report.stores).toHaveLength(12);
        expect(report.requiresCheckpoint).toBe(false);
        expect(report.currentHealthy).toBe(true);
        expect(report.currentTotals).toEqual([]);
        expect(report.incomingTotals[0].netWorthMinor).toBe(-5852);
        expect(report.stores.find(s=>s.store==="transactions")).toMatchObject({added:2,removed:0,changed:0});
        expect(report.stores.find(s=>s.store==="categories")).toMatchObject({unchanged:11});
    });
    it("compares every record by ID without treating order or export time as changes",()=>{
        const current=makeFinanceFixture(),incoming=structuredClone(current);
        incoming.categories.reverse();incoming.transactions.reverse();incoming.exportedAt="2026-12-15T08:00:00.000Z";
        expect(compareLedgers(current,incoming)).toMatchObject({identical:true,requiresCheckpoint:false});
    });
    it("counts additions, changes and losses and preserves per-currency totals",()=>{
        const current=makeFinanceFixture(),incoming=structuredClone(current);
        incoming.transactions[0].note="Changed note";
        incoming.transactions.splice(1,1);
        incoming.transactions.push({...incoming.transactions[0],id:"new-entry",amountMinor:100});
        incoming.accounts.push({...incoming.accounts[0],id:"usd-wallet",currency:"USD",openingBalanceMinor:12345});
        const before=JSON.stringify({current,incoming});
        const report=compareLedgers(current,incoming);
        expect(report.requiresCheckpoint).toBe(true);
        expect(report.stores.find(s=>s.store==="transactions")).toMatchObject({added:1,changed:1,removed:1,unchanged:0});
        expect(report.incomingTotals.find(t=>t.currency==="USD")?.netWorthMinor).toBe(12345);
        expect(report.incomingTotals.find(t=>t.currency==="JPY")?.netWorthMinor).toBe(4048);
        expect(JSON.stringify({current,incoming})).toBe(before);
    });
    it("protects a ledger containing only customized categories",async()=>{
        const current=await createBackup(db),incoming=structuredClone(current);
        current.categories.find(c=>c.id==="food")!.name="My meals";
        expect(compareLedgers(current,incoming).requiresCheckpoint).toBe(true);
    });
    it("rejects an incoming ledger with invalid references or unsafe aggregate amounts",()=>{
        const current=makeFinanceFixture(),bad=structuredClone(current);
        bad.transactions[0].accountId="missing";
        expect(()=>compareLedgers(current,bad)).toThrow();
        const overflow=makeFinanceFixture();
        overflow.accounts[0].openingBalanceMinor=Number.MAX_SAFE_INTEGER;
        overflow.transactions=[{...overflow.transactions[0],kind:"income",categoryId:"salary",amountMinor:1}];
        overflow.loans=[];overflow.loanPayments=[];overflow.savingsPlans=[];overflow.savingsMovements=[];
        expect(()=>compareLedgers(current,overflow)).toThrow();
    });
    it("warns when the current ledger fails integrity but still permits a valid replacement preview",()=>{
        const current=makeFinanceFixture();current.transactions[0].accountId="missing";
        expect(compareLedgers(current,makeFinanceFixture())).toMatchObject({currentHealthy:false,currentTotals:null,requiresCheckpoint:true});
    });
    it("creates an authenticated exact safety copy and rejects altered or unrelated files",async()=>{
        await restoreBackup(db,makeFinanceFixture());
        const current=await createBackup(db);
        const {file,digest}=await createRestoreCheckpoint(current,password);
        expect(digest).toMatch(/^[a-f0-9]{64}$/);
        expect(await verifyCheckpointFile(file,digest)).toBe(true);
        expect(await verifyCheckpointFile(new Blob([await file.text()+" "]),digest)).toBe(false);
        expect(await verifyCheckpointFile(file,"invalid")).toBe(false);
        expect(await file.text()).not.toContain("Test Wallet");
        const decoded=parseBackup(await unlockBackup(await file.text(),password));
        expect(decoded).toEqual(current);
        await expect(createRestoreCheckpoint(current,"short")).rejects.toMatchObject({code:"PASSWORD"});
    });
    it("recovers the exact original ledger after a replacement from its encrypted safety copy",async()=>{
        await restoreBackup(db,makeFinanceFixture());
        const current=await createBackup(db),incoming=structuredClone(current);incoming.accounts[0].name="Replacement";
        const checkpoint=await createRestoreCheckpoint(current,password);
        await restoreBackup(db,incoming,current);
        const replaced=await createBackup(db);expect(replaced.accounts[0].name).toBe("Replacement");
        await restoreBackup(db,parseBackup(await unlockBackup(await checkpoint.file.text(),password)),replaced);
        const restored=await createBackup(db);
        for(const store of BACKUP_STORES)expect(restored[store]).toEqual(current[store]);
        expect(buildFinanceOverview(restored).currencyTotals).toEqual(buildFinanceOverview(current).currencyTotals);
    });
    it("does not permit a verified old safety copy to bypass the atomic stale-preview guard",async()=>{
        await restoreBackup(db,makeFinanceFixture());
        const expected=await createBackup(db),incoming=structuredClone(expected);incoming.accounts[0].name="Incoming";
        const checkpoint=await createRestoreCheckpoint(expected,password);
        const edited=structuredClone(expected);edited.accounts[0].name="Newer edit";
        await restoreBackup(db,edited,expected);
        expect(await verifyCheckpointFile(checkpoint.file,checkpoint.digest)).toBe(true);
        await expect(restoreBackup(db,incoming,expected)).rejects.toMatchObject({code:"RECORD_CONFLICT"});
        expect((await createBackup(db)).accounts[0].name).toBe("Newer edit");
    });
});
