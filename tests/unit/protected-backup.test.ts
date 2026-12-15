import { describe,it,expect } from "vitest";
import { protectBackup,unlockBackup,isProtectedBackup,assertFileSize,MAX_BACKUP_BYTES } from "../../src/storage/protected-backup.js";
import { makeFinanceFixture } from "../fixtures/finance.fixture";
import { parseBackup } from "../../src/storage/restore.js";
const password="a long unique password 123";
describe("Authenticated backup protection",()=>{
    it("round-trips complete finance data and never emits plaintext or password",async()=>{
        const fixture=makeFinanceFixture(),text=JSON.stringify(fixture);
        const encrypted=await protectBackup(text,password);
        expect(isProtectedBackup(encrypted)).toBe(true);
        expect(encrypted).not.toContain(fixture.accounts[0].name);
        expect(encrypted).not.toContain(password);
        expect(parseBackup(await unlockBackup(encrypted,password))).toEqual(parseBackup(text));
        expect(isProtectedBackup(text)).toBe(false);
    });
    it("uses a fresh salt and nonce per encryption",async()=>{
        const a=JSON.parse(await protectBackup("hello",password)),b=JSON.parse(await protectBackup("hello",password));
        expect(a.salt).not.toBe(b.salt);expect(a.iv).not.toBe(b.iv);
        expect(a.ciphertext).not.toBe(b.ciphertext);
    });
    it("rejects wrong passwords and ciphertext tampering",async()=>{
        const text=await protectBackup("sensitive",password);
        await expect(unlockBackup(text,"another valid password")).rejects.toMatchObject({code:"AUTH"});
        const envelope=JSON.parse(text);
        envelope.ciphertext=(envelope.ciphertext[0]==="A"?"B":"A")+envelope.ciphertext.slice(1);
        await expect(unlockBackup(JSON.stringify(envelope),password)).rejects.toMatchObject({code:"AUTH"});
    });
    it("rejects unsupported parameters, invalid envelopes and weak passwords",async()=>{
        await expect(protectBackup("hello","short")).rejects.toMatchObject({code:"PASSWORD"});
        await expect(unlockBackup("{}",password)).rejects.toMatchObject({code:"FORMAT"});
        const envelope=JSON.parse(await protectBackup("hello",password));
        await expect(unlockBackup(JSON.stringify({...envelope,iterations:1}),password)).rejects.toMatchObject({code:"FORMAT"});
        await expect(unlockBackup(JSON.stringify({...envelope,iv:"AA=="}),password)).rejects.toMatchObject({code:"FORMAT"});
        expect(()=>assertFileSize(MAX_BACKUP_BYTES+1,MAX_BACKUP_BYTES)).toThrow();
        expect(()=>assertFileSize(0,MAX_BACKUP_BYTES)).toThrow();
    });
});
