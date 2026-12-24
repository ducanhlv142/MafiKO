import type { LocalLedger } from "../application/account/ledger-sync";
import { createBackup } from "./backup.js";
import { openDatabase } from "./database.js";
import { restoreBackup } from "./restore.js";
/** One ledger database as a whole. Replacing it is a single transaction that checks the expected content. */
export function ledgerFile(name: string): LocalLedger {
    async function using<T>(task: (db: IDBDatabase) => Promise<T>): Promise<T> {
        const db = await openDatabase(name);
        try { return await task(db); } finally { db.close(); }
    }
    return { read: () => using(createBackup), replace: (next, expected) => using(db => restoreBackup(db, next, expected)) };
}
