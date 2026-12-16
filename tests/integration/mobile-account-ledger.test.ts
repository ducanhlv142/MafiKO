import {describe,expect,it} from "vitest";
import {IDBFactory} from "fake-indexeddb";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {MobileAccountLedger} from "../../src/infrastructure/indexeddb/mobile-account-ledger.js";
const identity={issuer:"https://abcdefghijklmnopqrst.supabase.co/auth/v1",subject:"12345678-1234-1234-1234-123456789abc",expiresAt:5000};
const first={revision:0,digest:""};
function setup(){
    const factory=new IDBFactory();
    const controller=new AbortController();
    let now=1000;
    const repo=new MobileAccountLedger(identity,controller.signal,factory,()=>now);
    return {factory,controller,repo,expire:()=>{now=5000}};
}
describe("owner scoped mobile IndexedDB ledger",()=>{
    it("initializes explicitly and isolates different subjects and issuers",async()=>{
        const {repo,factory,controller}=setup();
        expect(await repo.read()).toBeNull();
        const saved=await repo.write(makeFinanceFixture(),first,true);
        expect(saved.revision).toBe(1);
        expect((await repo.read())?.digest).toBe(saved.digest);
        expect(await repo.readCheckpoint()).toBeNull();
        for(const other of [{...identity,subject:"22345678-1234-1234-1234-123456789abc"},{...identity,issuer:"https://bcdefghijklmnopqrstu.supabase.co/auth/v1"}]){
            const isolated=new MobileAccountLedger(other,controller.signal,factory,()=>1000);
            expect(await isolated.read()).toBeNull();
            await isolated.write(makeFinanceFixture(),first,true);
        }
        expect((await repo.read())?.digest).toBe(saved.digest);
    });
    it("keeps the previous checkpoint and rejects stale replacement",async()=>{
        const {repo}=setup();
        const saved=await repo.write(makeFinanceFixture(),first,true);
        const next=makeFinanceFixture();
        next.accounts[0].name="Renamed wallet";
        const updated=await repo.write(next,saved,true);
        expect(updated.revision).toBe(2);
        expect(updated.backup.accounts[0].name).toBe("Renamed wallet");
        expect((await repo.readCheckpoint())?.digest).toBe(saved.digest);
        await expect(repo.write(next,saved,true)).rejects.toMatchObject({code:"CONFLICT"});
    });
    it("allows only one concurrent initialization",async()=>{
        const {repo}=setup();
        const outcomes=await Promise.allSettled([repo.write(makeFinanceFixture(),first,true),repo.write(makeFinanceFixture(),first,true)]);
        expect(outcomes.filter(r=>r.status==="fulfilled")).toHaveLength(1);
        expect((await repo.read())?.revision).toBe(1);
    });
    it("requires consent and rejects invalid finance data",async()=>{
        const {repo}=setup();
        await expect(repo.write(makeFinanceFixture(),first,false)).rejects.toMatchObject({code:"INVALID"});
        const bad=makeFinanceFixture();
        bad.transactions[0].accountId="missing-account";
        await expect(repo.write(bad,first,true)).rejects.toMatchObject({code:"INVALID"});
        expect(await repo.read()).toBeNull();
    });
    it("blocks expired and revoked access without deleting the ledger",async()=>{
        const {repo,factory,controller,expire}=setup();
        await repo.write(makeFinanceFixture(),first,true);
        expire();
        await expect(repo.read()).rejects.toMatchObject({code:"AUTH"});
        const next=new MobileAccountLedger(identity,controller.signal,factory,()=>1000);
        expect((await next.read())?.revision).toBe(1);
        controller.abort();
        await expect(next.read()).rejects.toMatchObject({code:"AUTH"});
    });
});
