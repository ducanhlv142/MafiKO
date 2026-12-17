import {describe,it,expect} from "vitest";
import {IDBFactory} from "fake-indexeddb";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {MobileAccountLedger} from "../../src/infrastructure/indexeddb/mobile-account-ledger.js";
import {createEncryptedLedgerTransport} from "../../src/infrastructure/cloud/encrypted-ledger.js";
import {compareMobileSync,applyMobileSync} from "../../src/application/mobile-sync.js";
import {applySharedCommand} from "../../src/application/commands/shared-ledger-command.js";
const config={url:"https://abcdefghijklmnopqrst.supabase.co",publishableKey:"sb_publishable_synthetic_mock"};
const subject="12345678-1234-1234-1234-123456789abc",password="synthetic sync password",token="synthetic.user.token";
const date="2026-12-16T08:00:00.000Z";
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
function setup(){
    const signal=new AbortController();
    const local=new MobileAccountLedger({issuer:config.url+"/auth/v1",subject,expiresAt:5000},signal.signal,new IDBFactory(),()=>1000);
    let row:{owner_id:string;revision:number;digest:string;updated_at:string;envelope:string}|undefined;
    let writes=0,lose=false,wrong=false;
    const fetcher:typeof fetch=async(input,init)=>{
        if(init?.signal?.aborted)throw Error("Aborted");
        const url=new URL(String(input));
        if(init?.method==="GET"){
            expect(url.searchParams.get("owner_id")).toBe("eq."+subject);
            return Response.json(row?[{...row,owner_id:wrong?"wrong":subject}]:[]);
        }
        const body=JSON.parse(String(init?.body));writes++;
        expect(String(init?.body)).not.toContain(password);expect(String(init?.body)).not.toContain("wallet-jpy");
        if(body.expected_revision!==(row?.revision??0)||body.expected_digest!==(row?.digest??""))return Response.json({}, {status:409});
        row={owner_id:subject,revision:body.expected_revision+1,digest:await sha(body.encrypted_envelope),updated_at:date,envelope:body.encrypted_envelope};
        if(lose)throw Error("Lost response");
        return Response.json([{revision:row.revision,digest:row.digest,updated_at:date}]);
    };
    const cloud=createEncryptedLedgerTransport(config,fetcher);
    const remote={read:()=>cloud.read(token,password,subject,signal.signal),write:(b:ReturnType<typeof makeFinanceFixture>,v:{revision:number;digest:string})=>cloud.write(token,password,b,v,true,signal.signal)};
    return {local,remote,signal,cloud,writes:()=>writes,lose:()=>{lose=true},wrong:()=>{wrong=true}};
}
describe("mobile cross device snapshot sync",()=>{
    it("pushes then pulls onto a separate device; preserves edits",async()=>{
        const s=setup(),b=makeFinanceFixture();
        const edit=applySharedCommand(b,{type:"account.rename",id:"wallet-jpy",name:"Mobile wallet"},{at:date,maxDate:"2026-12-16",id:()=>crypto.randomUUID()});
        await s.local.write(edit,{revision:0,digest:""},true);
        const plan=await compareMobileSync(s.local,s.remote,s.signal.signal);
        expect(plan.state).toBe("push");
        await applyMobileSync(s.local,s.remote,plan,"push",undefined,true,s.signal.signal);
        const other=new MobileAccountLedger({issuer:config.url+"/auth/v1",subject,expiresAt:5000},s.signal.signal,new IDBFactory(),()=>1000);
        const pull=await compareMobileSync(other,s.remote,s.signal.signal);
        expect(pull.state).toBe("pull");
        await applyMobileSync(other,s.remote,pull,"pull",undefined,true,s.signal.signal);
        expect((await other.read())?.backup.accounts[0].name).toBe("Mobile wallet");
        expect((await compareMobileSync(other,s.remote,s.signal.signal)).state).toBe("equal");
    },30000);
    it("refuses divergent replacement without matching backup and refuses stale plan",async()=>{
        const s=setup(),b=makeFinanceFixture();
        await s.local.write(b,{revision:0,digest:""},true);
        const changed=makeFinanceFixture();changed.accounts[0].name="Cloud wallet";
        await s.remote.write(changed,{revision:0,digest:""});
        const plan=await compareMobileSync(s.local,s.remote,s.signal.signal);
        expect(plan.state).toBe("conflict");
        await expect(applyMobileSync(s.local,s.remote,plan,"pull",undefined,true,s.signal.signal)).rejects.toThrow("BACKUP_REQUIRED");
        await expect(applyMobileSync(s.local,s.remote,plan,"pull",changed,true,s.signal.signal)).rejects.toThrow();
        const third=makeFinanceFixture();third.accounts[0].name="New local";
        await s.local.write(third,plan.local!,true);
        await expect(applyMobileSync(s.local,s.remote,plan,"pull",b,true,s.signal.signal)).rejects.toThrow("SYNC_CONFLICT");
        const fresh=await compareMobileSync(s.local,s.remote,s.signal.signal);
        await applyMobileSync(s.local,s.remote,fresh,"pull",third,true,s.signal.signal);
        expect((await s.local.readCheckpoint())?.backup.accounts[0].name).toBe("New local");
    },30000);
    it("does not replace cloud data without consent and a matching destination backup",async()=>{
        const s=setup(),local=makeFinanceFixture(),remote=makeFinanceFixture();
        local.accounts[0].name="Mobile edit";remote.accounts[0].name="Existing cloud";
        await s.local.write(local,{revision:0,digest:""},true);
        await s.remote.write(remote,{revision:0,digest:""});
        const plan=await compareMobileSync(s.local,s.remote,s.signal.signal);
        expect(plan.state).toBe("conflict");
        await expect(applyMobileSync(s.local,s.remote,plan,"push",remote,false,s.signal.signal)).rejects.toThrow("SYNC_NOT_ALLOWED");
        await expect(applyMobileSync(s.local,s.remote,plan,"push",undefined,true,s.signal.signal)).rejects.toThrow("BACKUP_REQUIRED");
        await expect(applyMobileSync(s.local,s.remote,plan,"push",local,true,s.signal.signal)).rejects.toThrow();
        expect(s.writes()).toBe(1);
        expect((await s.remote.read())?.backup.accounts[0].name).toBe("Existing cloud");
        await applyMobileSync(s.local,s.remote,plan,"push",remote,true,s.signal.signal);
        expect(s.writes()).toBe(2);
        expect((await s.remote.read())?.backup.accounts[0].name).toBe("Mobile edit");
        const equal=await compareMobileSync(s.local,s.remote,s.signal.signal);
        await expect(applyMobileSync(s.local,s.remote,equal,"push",local,true,s.signal.signal)).rejects.toThrow("SYNC_NOT_ALLOWED");
        expect(s.writes()).toBe(2);
    },30000);
    it("does not retry ambiguous remote commit and rejects wrong owner",async()=>{
        const s=setup();await s.local.write(makeFinanceFixture(),{revision:0,digest:""},true);
        const plan=await compareMobileSync(s.local,s.remote,s.signal.signal);s.lose();
        await expect(applyMobileSync(s.local,s.remote,plan,"push",undefined,true,s.signal.signal)).rejects.toThrow();
        expect(s.writes()).toBe(1);
        expect((await compareMobileSync(s.local,s.remote,s.signal.signal)).state).toBe("equal");
        s.wrong();await expect(s.remote.read()).rejects.toMatchObject({code:"AUTH"});
        s.signal.abort();await expect(compareMobileSync(s.local,s.remote,s.signal.signal)).rejects.toThrow();
    },30000);
});
