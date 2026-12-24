import {createDefaultCategories} from "../domain/finance/category-catalog.js";
import {ledgerName} from "./active-account.js";
import {DATABASE_VERSION,DATABASE_STORES,DatabaseError,assertDatabaseSchema,upgradeDatabase} from "./database-schema.js";
export {DATABASE_NAME,DATABASE_VERSION,DatabaseError} from "./database-schema.js";

// Reject blocked opens rather than leaving the UI waiting indefinitely. IndexedDB
// has no cancel-open API, so abort a late upgrade and close a late connection.
// The default is the ledger of the account this page was opened with.
export function openDatabase(name=ledgerName()):Promise<IDBDatabase>{
    return new Promise((resolve,reject)=>{
        let request:IDBOpenDBRequest;
        let settled=false,upgradeFailure:unknown;
        function fail(error:unknown){if(!settled){settled=true;reject(error);}}
        try{request=indexedDB.open(name,DATABASE_VERSION);}
        catch{fail(new DatabaseError("DATABASE_OPEN_FAILED"));return;}
        request.onblocked=()=>fail(new DatabaseError("DATABASE_BLOCKED"));
        request.onupgradeneeded=event=>{
            const tx=request.transaction!;
            if(settled){tx.abort();return;}
            try{upgradeDatabase(request.result,tx,event.oldVersion,createDefaultCategories);}
            catch(error){upgradeFailure=error;tx.abort();}
        };
        request.onerror=()=>fail(upgradeFailure??new DatabaseError(request.error?.name==="VersionError"?"DATABASE_NEWER_VERSION":request.error?.name==="AbortError"?"DATABASE_UPGRADE_FAILED":"DATABASE_OPEN_FAILED"));
        request.onsuccess=()=>{
            const db=request.result;
            if(settled){db.close();return;}
            db.onversionchange=()=>db.close();
            try{
                // An existing database already at v11 does not run onupgradeneeded.
                // Validate its schema read-only before handing a connection to callers.
                if(Array.from(db.objectStoreNames).length!==DATABASE_STORES.length)throw new DatabaseError("DATABASE_SCHEMA_MISMATCH","store-list");
                const tx=db.transaction(Array.from(db.objectStoreNames),"readonly");
                assertDatabaseSchema(db,tx);
                tx.oncomplete=()=>{if(settled){db.close();return;}settled=true;resolve(db);};
                tx.onabort=()=>{db.close();fail(new DatabaseError("DATABASE_OPEN_FAILED"));};
            }catch(error){db.close();fail(error instanceof DatabaseError?error:new DatabaseError("DATABASE_SCHEMA_MISMATCH"));}
        };
    });
}
