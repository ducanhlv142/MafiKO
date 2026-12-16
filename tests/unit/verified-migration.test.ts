import {describe,it,expect} from "vitest";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {assertMigrationMatch,assertMigrationSource} from "../../src/storage/verified-migration.js";
import {applySharedCommand} from "../../src/application/commands/shared-ledger-command.js";
import {createRestoreCheckpoint,verifyCheckpointFile} from "../../src/storage/data-portability.js";
import {unlockBackup} from "../../src/storage/protected-backup.js";
import {parseBackup} from "../../src/storage/restore.js";
describe("Verified account migration",()=>{
    it("accepts identical records in different row order and export timestamps",()=>{
        const a=makeFinanceFixture(),b=structuredClone(a);
        b.transactions.reverse();b.categories.reverse();b.exportedAt="2026-12-16T00:00:00.000Z";
        expect(()=>assertMigrationMatch(a,b)).not.toThrow();
    });
    it("rejects changed note even when financial totals are identical",()=>{
        const a=makeFinanceFixture(),b=structuredClone(a);b.transactions[0].note="Different note";
        expect(()=>assertMigrationMatch(a,b)).toThrow("MIGRATION_MISMATCH");
    });
    it("rejects missing budget and changed metadata",()=>{
        const a=makeFinanceFixture(),b=structuredClone(a);b.budgets=[];
        expect(()=>assertMigrationMatch(a,b)).toThrow("MIGRATION_MISMATCH");
        const c=structuredClone(a);c.accounts[0]={...c.accounts[0],updatedAt:"2026-12-16T00:00:00.000Z",revision:1};
        expect(()=>assertMigrationMatch(a,c)).toThrow("MIGRATION_MISMATCH");
    });
    it("rejects invalid references and a missing history record",()=>{
        const a=makeFinanceFixture(),bad=structuredClone(a);bad.transactions[0].accountId="missing";
        expect(()=>assertMigrationSource(bad)).toThrow("LEDGER_INVALID");
        let n=0;const b=applySharedCommand(a,{type:"account.rename",id:"wallet-jpy",name:"Renamed"},{at:"2026-12-16T00:00:00.000Z",maxDate:"2026-12-16",id:()=>String(++n)});
        const c=structuredClone(b);c.recordHistory=[];
        expect(()=>assertMigrationMatch(b,c)).toThrow();
    });
    it("verifies the exact encrypted safety copy and validates the decrypted source",async()=>{
        const a=makeFinanceFixture(),password="synthetic migration password";
        const checkpoint=await createRestoreCheckpoint(a,password);
        expect(await verifyCheckpointFile(checkpoint.file,checkpoint.digest)).toBe(true);
        expect(await verifyCheckpointFile(new Blob(["wrong file"]),checkpoint.digest)).toBe(false);
        const recovered=parseBackup(await unlockBackup(await checkpoint.file.text(),password));
        expect(()=>assertMigrationMatch(a,recovered)).not.toThrow();
    },20000);
});
