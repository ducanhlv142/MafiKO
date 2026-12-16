import {describe,it,expect,vi} from "vitest";
import {createEncryptedLedgerTransport} from "../../src/infrastructure/cloud/encrypted-ledger.js";
import {makeFinanceFixture} from "../fixtures/finance.fixture.js";
import {unlockBackup} from "../../src/storage/protected-backup.js";
const config={url:"https://abcdefghijklmnopqrst.supabase.co",publishableKey:"sb_publishable_synthetic_mock"};
const password="synthetic cloud encryption password",token="synthetic.user.token";
const updated_at="2026-12-16T08:00:00.000Z";
async function hash(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");}
describe("Encrypted cloud transport",()=>{
    it("round-trips a valid ledger with only ciphertext and CAS metadata crossing the network",async()=>{
        const b=makeFinanceFixture();let row:{revision:number;digest:string;updated_at:string;envelope:string}|undefined;
        const fetcher:typeof fetch=async(url,init)=>{
            expect(String(url).startsWith(config.url+"/rest/v1/")).toBe(true);
            expect(init?.headers).toMatchObject({apikey:config.publishableKey,Authorization:"Bearer "+token});
            expect(init?.redirect).toBe("error");
            if(init?.method==="GET")return Response.json(row?[row]:[]);
            const body=JSON.parse(String(init?.body));
            expect(Object.keys(body).sort()).toEqual(["encrypted_envelope","expected_digest","expected_revision"]);
            expect(String(init?.body)).not.toContain(password);expect(String(init?.body)).not.toContain("wallet-jpy");
            expect(JSON.parse(body.encrypted_envelope).app).toBe("MafiKO-ProtectedBackup");
            expect(JSON.parse(await unlockBackup(body.encrypted_envelope,password))).toEqual(b);
            if(body.expected_revision!==(row?.revision??0)||body.expected_digest!==(row?.digest??""))return Response.json({}, {status:409});
            row={revision:body.expected_revision+1,digest:await hash(body.encrypted_envelope),updated_at,envelope:body.encrypted_envelope};
            return Response.json([{revision:row.revision,digest:row.digest,updated_at}]);
        };
        const cloud=createEncryptedLedgerTransport(config,fetcher);
        expect(await cloud.read(token,password)).toBeNull();
        const m=await cloud.write(token,password,b,{revision:0,digest:""},true);
        expect(m.revision).toBe(1);
        expect((await cloud.read(token,password))?.backup).toEqual(b);
        await expect(cloud.read(token,"wrong synthetic password")).rejects.toThrow();
        await expect(cloud.write(token,password,b,{revision:0,digest:""},true)).rejects.toMatchObject({code:"CONFLICT"});
        expect((await cloud.write(token,password,b,m,true)).revision).toBe(2);
        row!.digest="0".repeat(64);
        await expect(cloud.read(token,password)).rejects.toMatchObject({code:"INVALID"});
    },20000);
    it("requires explicit consent and validates source and configuration before networking",async()=>{
        const fetcher=vi.fn<typeof fetch>();
        const cloud=createEncryptedLedgerTransport(config,fetcher);
        const b=makeFinanceFixture();
        await expect(cloud.write(token,password,b,{revision:0,digest:""},false)).rejects.toMatchObject({code:"INVALID"});
        b.transactions[0].accountId="missing";
        await expect(cloud.write(token,password,b,{revision:0,digest:""},true)).rejects.toMatchObject({code:"INVALID"});
        await expect(cloud.read("",password)).rejects.toMatchObject({code:"AUTH"});
        expect(fetcher).not.toHaveBeenCalled();
        expect(()=>createEncryptedLedgerTransport({...config,url:"https://evil.example"},fetcher)).toThrow();
        expect(()=>createEncryptedLedgerTransport({...config,publishableKey:"sb_secret_mock"},fetcher)).toThrow();
    });
    it("fails closed on bad response, expired identity and network failure",async()=>{
        const fetcher=vi.fn<typeof fetch>();
        const cloud=createEncryptedLedgerTransport(config,fetcher);
        fetcher.mockResolvedValueOnce(Response.json({}, {status:401}));
        await expect(cloud.read(token,password)).rejects.toMatchObject({code:"AUTH"});
        fetcher.mockResolvedValueOnce(Response.json([{},{}]));
        await expect(cloud.read(token,password)).rejects.toMatchObject({code:"INVALID"});
        fetcher.mockRejectedValueOnce(Error("network"));
        await expect(cloud.read(token,password)).rejects.toMatchObject({code:"UNAVAILABLE"});
    });
});
