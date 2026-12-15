import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {IDBFactory,IDBObjectStore} from "fake-indexeddb";
import {openDatabase,DATABASE_NAME,DATABASE_VERSION} from "../../src/storage/database.js";
import {readDatabaseHealth,readStorageHealth} from "../../src/storage/database-health.js";
import {createBackup,BACKUP_STORES} from "../../src/storage/backup.js";
import {restoreBackup} from "../../src/storage/restore.js";
import {inspectFinanceIntegrity} from "../../src/storage/integrity.js";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {localizedError} from "../../src/presentation/shared/localization.js";

// Independent fixture layout matching the shipped v1–v11 database.ts, not the new schema registry.
function historical(version:number,mutate?:(db:IDBDatabase,tx:IDBTransaction)=>void):Promise<IDBDatabase>{
    return new Promise((resolve,reject)=>{
        const req=indexedDB.open("mafiko",version);
        req.onupgradeneeded=()=>{
            const db=req.result,tx=req.transaction!,fixture=makeFinanceFixture();
            function add(name:typeof BACKUP_STORES[number],since:number,indexes:[string,string|string[],boolean?][]=[],keyPath="id",autoIncrement=false){
                if(version<since)return;
                const store=db.createObjectStore(name,{keyPath,autoIncrement});
                for(const [id,path,unique] of indexes)store.createIndex(id,path,{unique});
                for(const record of fixture[name])store.add(record);
            }
            add("accounts",1);
            add("transactions",2,[["byAccount","accountId"]]);
            add("transfers",3,[["bySource","fromAccountId"],["byDestination","toAccountId"]]);
            add("budgets",4,[["byMonthCurrency",["month","currency"]]]);
            add("loans",5,[["byAccount","accountId"],["byDirection","direction"],["byCurrency","currency"],["byDueDate","dueDate"]]);
            add("loanPayments",5,[["byLoan","loanId"],["byAccount","accountId"],["byDate","date"]]);
            add("savingsPlans",6,[["byAccount","accountId"],["byCurrency","currency"],["byKind","kind"],["byMaturityDate","maturityDate"]]);
            add("savingsMovements",6,[["bySavings","savingsId"],["byAccount","accountId"],["byDate","date"],["byKind","kind"]]);
            add("categories",7,[["byKind","kind"],["byParent","parentId"]]);
            add("recordHistory",8,[["byId","id",true],["byRecord",["store","recordId"]]],"sequence",true);
            add("goals",9,[["byCurrency","currency"]]);
            add("recurringRules",10);
            mutate?.(db,tx);
        };
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
}
function rawOpen(version:number):Promise<IDBDatabase>{
    return new Promise((resolve,reject)=>{
        const req=indexedDB.open(DATABASE_NAME,version);
        req.onupgradeneeded=()=>req.transaction!.abort();
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
}
function records(db:IDBDatabase,name:string):Promise<unknown[]>{
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(name,"readonly"),req=tx.objectStore(name).getAll();
        tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error);
    });
}
let db:IDBDatabase|undefined,legacy:IDBDatabase|undefined;
beforeEach(()=>{vi.stubGlobal("indexedDB",new IDBFactory());});
afterEach(()=>{db?.close();legacy?.close();db=legacy=undefined;vi.restoreAllMocks();vi.unstubAllGlobals();});
describe("Physical database lifecycle",()=>{
    it.each([1,2,3,4,5,6,7,8,9,10,11])("opens shipped v%i with every existing record preserved",async version=>{
        legacy=await historical(version);
        const before=Object.fromEntries(await Promise.all(Array.from(legacy.objectStoreNames).map(async name=>[name,await records(legacy!,name)])));
        legacy.close();legacy=undefined;
        db=await openDatabase();
        expect(db.version).toBe(11);expect(db.name).toBe("mafiko");
        const snapshot=await createBackup(db);
        expect(snapshot.formatVersion).toBe(9);
        for(const name of Object.keys(before))expect(snapshot[name as typeof BACKUP_STORES[number]]).toEqual(before[name]);
        expect(snapshot.categories).toHaveLength(11);
        expect(inspectFinanceIntegrity(snapshot).ok).toBe(true);
        const health=await readDatabaseHealth(db);
        expect(health.stores.map(s=>s.name).sort()).toEqual([...BACKUP_STORES].sort());
        expect(health.stores.every(s=>s.records===snapshot[s.name as typeof BACKUP_STORES[number]].length)).toBe(true);
    });
    it("creates an empty new ledger with only default categories and no writes on reopening",async()=>{
        db=await openDatabase();const before=await createBackup(db);
        expect(before.categories).toHaveLength(11);
        for(const name of BACKUP_STORES.filter(name=>name!=="categories"))expect(before[name]).toEqual([]);
        db.close();db=await openDatabase();
        const after=await createBackup(db);expect({...after,exportedAt:before.exportedAt}).toEqual(before);
    });
    it("fails closed when an older connection blocks upgrade and does not perform a late upgrade",async()=>{
        legacy=await historical(6);
        const before=await records(legacy,"accounts");
        await expect(openDatabase()).rejects.toMatchObject({code:"DATABASE_BLOCKED"});
        legacy.close();legacy=undefined;
        legacy=await rawOpen(6);
        expect(legacy.version).toBe(6);expect(await records(legacy,"accounts")).toEqual(before);
        legacy.close();legacy=undefined;
        db=await openDatabase();expect(db.version).toBe(11);
    });
    it("rolls back every schema change when category seeding fails",async()=>{
        legacy=await historical(6);const before=await records(legacy,"accounts");legacy.close();legacy=undefined;
        const spy=vi.spyOn(IDBObjectStore.prototype,"add").mockImplementationOnce(()=>{throw new Error("Injected seed failure");});
        await expect(openDatabase()).rejects.toThrow("Injected seed failure");spy.mockRestore();
        legacy=await rawOpen(6);expect(legacy.objectStoreNames.contains("categories")).toBe(false);
        expect(await records(legacy,"accounts")).toEqual(before);
        legacy.close();legacy=undefined;db=await openDatabase();expect(db.version).toBe(11);
    });
    it("rejects a newer database without downgrading",async()=>{
        legacy=await historical(12);legacy.close();legacy=undefined;
        await expect(openDatabase()).rejects.toMatchObject({code:"DATABASE_NEWER_VERSION"});
        legacy=await rawOpen(12);expect(legacy.version).toBe(12);expect(await records(legacy,"accounts")).toEqual(makeFinanceFixture().accounts);
    });
    it.each([6,11])("rejects mismatched index layout on v%i without deleting records",async version=>{
        legacy=await historical(version,(_db,tx)=>tx.objectStore("transactions").deleteIndex("byAccount"));
        legacy.close();legacy=undefined;
        await expect(openDatabase()).rejects.toMatchObject({code:"DATABASE_SCHEMA_MISMATCH"});
        legacy=await rawOpen(version);expect(await records(legacy,"transactions")).toHaveLength(2);
    });
    it("rejects unexpected stores rather than dropping them",async()=>{
        legacy=await historical(11,(db)=>db.createObjectStore("extra").add("keep",1));
        legacy.close();legacy=undefined;
        await expect(openDatabase()).rejects.toMatchObject({code:"DATABASE_SCHEMA_MISMATCH"});
        legacy=await rawOpen(11);expect(await records(legacy,"extra")).toEqual(["keep"]);
    });
    it("closes old connections on version change",async()=>{
        db=await openDatabase();
        const next=await new Promise<IDBDatabase>((resolve,reject)=>{const req=indexedDB.open(DATABASE_NAME,DATABASE_VERSION+1);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error("Connection did not close"));});
        next.close();expect(()=>db!.transaction("accounts")).toThrow();
    });
    it("reports database health in a read-only transaction, retaining complete ledger",async()=>{
        db=await openDatabase();await restoreBackup(db,makeFinanceFixture());
        const before=await createBackup(db),spy=vi.spyOn(db,"transaction");
        const health=await readDatabaseHealth(db);
        expect(spy).toHaveBeenCalledTimes(1);expect(spy.mock.calls[0][1]).toBe("readonly");spy.mockRestore();
        expect(health.stores.find(s=>s.name==="recordHistory")).toMatchObject({records:0,indexes:2});
        expect(health.stores.find(s=>s.name==="transactions")).toMatchObject({records:2,indexes:1});
        const after=await createBackup(db);expect({...after,exportedAt:before.exportedAt}).toEqual(before);
    });
    it("handles missing, rejected and invalid browser storage estimates",async()=>{
        expect(await readStorageHealth(undefined)).toEqual({});
        expect(await readStorageHealth({estimate:async()=>({usage:123,quota:456}),persisted:async()=>false} as StorageManager)).toEqual({usage:123,quota:456,persistent:false});
        expect(await readStorageHealth({estimate:async()=>{throw Error("denied");},persisted:async()=>true} as StorageManager)).toEqual({persistent:true});
        expect(await readStorageHealth({estimate:async()=>({usage:NaN,quota:-1}),persisted:async()=>{throw Error("denied");}} as StorageManager)).toEqual({});
    });
    it("localizes blocked database errors with a non-destructive instruction",async()=>{
        legacy=await historical(6);
        try{await openDatabase();throw Error("Expected blocked");}
        catch(error){expect(localizedError(error,"en")).toContain("do not clear data");expect(localizedError(error,"vi")).toContain("không xóa dữ liệu");}
        legacy.close();legacy=undefined;db=await openDatabase();
    });
});
