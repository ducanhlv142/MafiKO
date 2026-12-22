import {describe,expect,it,vi} from "vitest";
import {IDBFactory,IDBObjectStore} from "fake-indexeddb";
import {MobileAccountLedger} from "../../src/infrastructure/indexeddb/mobile-account-ledger.js";
import {MobileVaultSession} from "../../src/infrastructure/indexeddb/mobile-vault.js";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {protectBackup,unlockBackup} from "../../src/storage/protected-backup.js";
import {parseBackup} from "../../src/storage/restore.js";

const identity={issuer:"https://abcdefghijklmnopqrst.supabase.co/auth/v1",subject:"12345678-1234-1234-1234-123456789abc",expiresAt:5000};
const password="synthetic mobile vault password";
const first={revision:0,digest:""};
type Raw={issuer:string;subject:string;revision:number;digest:string;updatedAt:string;payload:string;vault?:{version:number;salt:string;iv:string}};
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
function setup(){
    const factory=new IDBFactory(),controller=new AbortController(),vault=new MobileVaultSession();
    const repo=new MobileAccountLedger(identity,controller.signal,factory,()=>1000,vault);
    const fresh=(who=identity,session=new MobileVaultSession())=>new MobileAccountLedger(who,controller.signal,factory,()=>1000,session);
    const raw=async(store:string,replacement?:Raw,who=identity)=>new Promise<Raw|undefined>((resolve,reject)=>{
        const open=factory.open("mafiko-mobile-accounts",2);
        open.onerror=()=>reject(open.error);
        open.onsuccess=()=>{
            const db=open.result,tx=db.transaction(store,replacement?"readwrite":"readonly"),object=tx.objectStore(store);
            const get=replacement?object.put(replacement):object.get([who.issuer,who.subject]);
            tx.oncomplete=()=>{db.close();resolve(replacement??get.result);};
            tx.onabort=()=>{db.close();reject(tx.error);};
        };
    });
    return {repo,raw,fresh,vault,controller};
}
async function seed(s:ReturnType<typeof setup>){
    const old=makeFinanceFixture();old.accounts[0].name="Private previous wallet";
    const firstRow=await s.repo.write(old,first,true);
    const current=makeFinanceFixture();current.accounts[0].name="Private current wallet";
    const latest=await s.repo.write(current,firstRow,true);
    return {old,current,latest};
}
describe("signed-in browser ledger vault",()=>{
    it("migrates current and checkpoint atomically, writes only ciphertext and opens with the original password",async()=>{
        const s=setup(),{old,current,latest}=await seed(s);
        const backup=parseBackup(await unlockBackup(await protectBackup(JSON.stringify(current),"separate backup password"),"separate backup password"));
        const enabled=await s.repo.enableVault(password,backup,true);
        expect(enabled.revision).toBe(latest.revision+1);
        expect(enabled.backup).toEqual(latest.backup);
        expect((await s.repo.readCheckpoint())?.backup.accounts[0].name).toBe(old.accounts[0].name);
        const ledger=(await s.raw("ledgers"))!,checkpoint=(await s.raw("checkpoints"))!;
        expect(ledger.vault?.salt).toBe(checkpoint.vault?.salt);
        expect(ledger.vault?.iv).not.toBe(checkpoint.vault?.iv);
        expect(JSON.stringify([ledger,checkpoint])).not.toMatch(/Private|wallet-jpy|synthetic mobile vault password/);
        expect(ledger.digest).toBe(await sha(ledger.payload));
        const otherTab=s.fresh();
        await expect(otherTab.read()).rejects.toThrow("VAULT_LOCKED");
        await expect(otherTab.readCheckpoint()).rejects.toThrow("VAULT_LOCKED");
        await expect(otherTab.write(current,enabled,true)).rejects.toThrow("VAULT_LOCKED");
        await expect(otherTab.unlockVault("wrong but long password")).rejects.toThrow();
        await expect(otherTab.read()).rejects.toThrow("VAULT_LOCKED");
        expect(await s.raw("ledgers")).toEqual(ledger);
        expect((await otherTab.unlockVault(password)).backup).toEqual(enabled.backup);
        const edit=makeFinanceFixture();edit.accounts[0].name="Private new edit";
        const changed=await otherTab.write(edit,enabled,true);
        expect((await s.repo.read())?.backup).toEqual(changed.backup);
        expect((await s.raw("ledgers"))?.vault?.iv).not.toBe(ledger.vault?.iv);
        expect(await s.raw("checkpoints")).toEqual(ledger);
        await expect(s.repo.write(current,enabled,true)).rejects.toMatchObject({code:"CONFLICT"});
        s.vault.lock();
        await expect(s.repo.read()).rejects.toThrow("VAULT_LOCKED");
        expect((await s.repo.unlockVault(password)).backup).toEqual(changed.backup);
    });
    it("does not migrate without consent, matching backup, or existing ledger",async()=>{
        const s=setup();
        await expect(s.repo.enableVault(password,makeFinanceFixture(),true)).rejects.toThrow();
        const {old,current}=await seed(s);
        const initial=await s.raw("ledgers"),checkpoint=await s.raw("checkpoints");
        await expect(s.repo.enableVault(password,current,false)).rejects.toThrow();
        await expect(s.repo.enableVault(password,old,true)).rejects.toThrow("MIGRATION_MISMATCH");
        await expect(s.repo.enableVault("short",current,true)).rejects.toThrow();
        expect(await s.raw("ledgers")).toEqual(initial);
        expect(await s.raw("checkpoints")).toEqual(checkpoint);
        await s.repo.enableVault(password,current,true);
        await expect(s.repo.enableVault(password,current,true)).rejects.toThrow();
    });
    it("aborts the entire migration if checkpoint storage fails",async()=>{
        const s=setup(),{current}=await seed(s);
        const initial=await s.raw("ledgers"),checkpoint=await s.raw("checkpoints");
        const put=IDBObjectStore.prototype.put;
        const spy=vi.spyOn(IDBObjectStore.prototype,"put").mockImplementation(function(this:IDBObjectStore,value:unknown,key?:IDBValidKey){
            if(this.name==="checkpoints")throw new DOMException("synthetic quota failure","QuotaExceededError");
            return put.call(this,value,key);
        });
        try{await expect(s.repo.enableVault(password,current,true)).rejects.toThrow();}
        finally{spy.mockRestore();}
        expect(await s.raw("ledgers")).toEqual(initial);
        expect(await s.raw("checkpoints")).toEqual(checkpoint);
        expect((await s.repo.read())?.backup.accounts[0].name).toBe(current.accounts[0].name);
    });
    it("rejects cross-owner substitution, changed metadata and ciphertext even with a recomputed digest",async()=>{
        const s=setup(),{current}=await seed(s);
        await s.repo.enableVault(password,current,true);
        const row=(await s.raw("ledgers"))!;
        const other={...identity,subject:"22345678-1234-1234-1234-123456789abc"};
        await s.raw("ledgers",{...row,subject:other.subject});
        await expect(s.fresh(other).unlockVault(password)).rejects.toThrow();
        for(const replacement of [
            {...row,revision:row.revision+1},
            {...row,updatedAt:"2026-12-22T00:00:00.000Z"},
            {...row,vault:{...row.vault!,iv:"AAAAAAAAAAAAAAAA"}},
            {...row,vault:undefined},
            {...row,payload:(row.payload[0]==="A"?"B":"A")+row.payload.slice(1)},
        ]){
            replacement.digest=await sha(replacement.payload);
            await s.raw("ledgers",replacement);
            await expect(s.repo.read()).rejects.toThrow();
        }
        await s.raw("ledgers",row);
        expect((await s.repo.read())?.backup.accounts[0].name).toBe(current.accounts[0].name);
    });
    it("allows only one migration and never overwrites newer content with a stale plaintext writer",async()=>{
        const s=setup(),{current,latest}=await seed(s);
        const outcomes=await Promise.allSettled([s.repo.enableVault(password,current,true),s.fresh().enableVault(password,current,true)]);
        expect(outcomes.filter(r=>r.status==="fulfilled")).toHaveLength(1);
        const unlocked=await s.repo.unlockVault(password);
        await expect(s.fresh().write(current,latest,true)).rejects.toThrow();
        expect((await s.repo.read())?.revision).toBe(unlocked.revision);
        expect((await s.raw("checkpoints"))?.vault).toBeDefined();
    });
    it("does not commit after authorization is revoked during key derivation",async()=>{
        const s=setup(),{current}=await seed(s);
        const initial=await s.raw("ledgers"),checkpoint=await s.raw("checkpoints");
        const derive=crypto.subtle.deriveKey.bind(crypto.subtle);
        const spy=vi.spyOn(crypto.subtle,"deriveKey").mockImplementation((...args)=>{
            const pending=derive(...args);s.controller.abort();return pending;
        });
        try{await expect(s.repo.enableVault(password,current,true)).rejects.toThrow();expect(spy).toHaveBeenCalledOnce();}
        finally{spy.mockRestore();}
        expect(await s.raw("ledgers")).toEqual(initial);
        expect(await s.raw("checkpoints")).toEqual(checkpoint);
    });
});
