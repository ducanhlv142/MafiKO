import {DATABASE_NAME,DATABASE_VERSION,DATABASE_STORES,assertDatabaseSchema} from "./database-schema.js";
export interface DatabaseHealth{
    name:string;version:number;expectedVersion:number;
    stores:{name:string;records:number;indexes:number}[];
}
export function readDatabaseHealth(db:IDBDatabase):Promise<DatabaseHealth>{
    return new Promise((resolve,reject)=>{
        const tx=db.transaction([...DATABASE_STORES],"readonly");
        assertDatabaseSchema(db,tx);
        const entries=DATABASE_STORES.map(name=>{
            const store=tx.objectStore(name);
            return {name,indexes:store.indexNames.length,request:store.count()};
        });
        tx.oncomplete=()=>resolve({name:DATABASE_NAME,version:db.version,expectedVersion:DATABASE_VERSION,stores:entries.map(e=>({name:e.name,indexes:e.indexes,records:e.request.result}))});
        tx.onabort=()=>reject(tx.error??new Error("Database diagnostics failed."));
    });
}
export async function readStorageHealth(storage:Pick<StorageManager,"estimate"|"persisted">|undefined):Promise<{usage?:number;quota?:number;persistent?:boolean}>{
    if(!storage)return {};
    // These are origin-wide browser estimates, not the exact ledger size.
    const [estimate,persistence]=await Promise.allSettled([
        Promise.resolve().then(()=>storage.estimate()),Promise.resolve().then(()=>storage.persisted())
    ]);
    const result:{usage?:number;quota?:number;persistent?:boolean}={};
    if(estimate.status==="fulfilled"){
        for(const field of ["usage","quota"] as const){
            const value=estimate.value[field];
            if(typeof value==="number"&&Number.isFinite(value)&&value>=0)result[field]=value;
        }
    }
    if(persistence.status==="fulfilled"&&typeof persistence.value==="boolean")result.persistent=persistence.value;
    return result;
}
