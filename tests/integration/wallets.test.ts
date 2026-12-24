import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { makeFinanceFixture, TEST_DATE } from "../fixtures/finance.fixture";
import { FinanceService } from "../../src/application/services/finance-service.js";
import type { Account } from "../../src/domain/finance/account";
import { isValidAccount } from "../../src/domain/finance/account.js";
import { balanceCorrection, walletUse } from "../../src/domain/finance/account-lifecycle.js";
import { buildFinanceOverview } from "../../src/domain/finance/finance-overview.js";
import { IndexedDbFinanceRepository } from "../../src/infrastructure/indexeddb/finance-repository.js";
import { createBackup } from "../../src/storage/backup.js";
import { openDatabase } from "../../src/storage/database.js";
import { recoverDeletedRecord } from "../../src/storage/recover-record.js";
import { parseBackup, restoreBackup } from "../../src/storage/restore.js";

let db: IDBDatabase, finance: FinanceService;
beforeEach(async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    db = await openDatabase(); finance = new FinanceService(new IndexedDbFinanceRepository(db));
    await restoreBackup(db, makeFinanceFixture());
    await finance.createAccount({ id: "blocked", name: "Blocked wallet", kind: "e_wallet", currency: "JPY", openingBalanceMinor: 5000, openingBalanceDate: "2026-11-01" }, TEST_DATE);
    await finance.createAccount({ id: "mistake", name: "Created by mistake", kind: "cash", currency: "JPY", openingBalanceMinor: 700, openingBalanceDate: "2026-11-01" }, TEST_DATE);
});
afterEach(() => { db?.close(); vi.unstubAllGlobals(); });
const wallet = async (id: string): Promise<Account> => (await createBackup(db)).accounts.find(account => account.id === id)!;
const assets = async () => buildFinanceOverview(await createBackup(db)).currencyTotals.find(total => total.currency === "JPY")!.assetsMinor;
const spend = (accountId: string) => finance.createTransaction({ id: "new-" + accountId, accountId, kind: "expense", amountMinor: 10, date: TEST_DATE, note: "New" }, "JPY", TEST_DATE);

describe("Wallet management", () => {
    it("renames with history and refuses an empty name or a stale view", async () => {
        const before = await wallet("blocked");
        await finance.changeAccount({ type: "account.rename", expected: before, name: "  Travel wallet " });
        expect((await wallet("blocked")).name).toBe("Travel wallet");
        await expect(finance.changeAccount({ type: "account.rename", expected: before, name: "Other" })).rejects.toMatchObject({ code: "RECORD_CONFLICT" });
        await expect(finance.changeAccount({ type: "account.rename", expected: await wallet("blocked"), name: "   " })).rejects.toMatchObject({ code: "INVALID_ACCOUNT" });
        expect((await createBackup(db)).recordHistory.filter(entry => entry.recordId === "blocked").map(entry => entry.operation)).toEqual(["create", "update"]);
    });
    it("freezes a wallet: the money still counts, nothing new can be recorded, reopening restores it", async () => {
        const total = await assets();
        await finance.changeAccount({ type: "account.setStatus", expected: await wallet("blocked"), status: "frozen" });
        expect(await assets()).toBe(total);
        await expect(spend("blocked")).rejects.toMatchObject({ code: "ACCOUNT_LOCKED" });
        await expect(finance.createTransfer({ id: "move", fromAccountId: "blocked", toAccountId: "mistake", currency: "JPY", amountMinor: 10, date: TEST_DATE, note: "" }, TEST_DATE)).rejects.toMatchObject({ code: "ACCOUNT_LOCKED" });
        await finance.changeAccount({ type: "account.setStatus", expected: await wallet("blocked"), status: undefined });
        expect("status" in await wallet("blocked")).toBe(false);
        await spend("blocked");
    });
    it("closes only an empty wallet and keeps its records", async () => {
        await expect(finance.changeAccount({ type: "account.setStatus", expected: await wallet("blocked"), status: "closed" })).rejects.toMatchObject({ code: "ACCOUNT_NOT_EMPTY" });
        await finance.createTransfer({ id: "empty", fromAccountId: "blocked", toAccountId: "mistake", currency: "JPY", amountMinor: 5000, date: TEST_DATE, note: "" }, TEST_DATE);
        await finance.changeAccount({ type: "account.setStatus", expected: await wallet("blocked"), status: "closed" });
        const backup = await createBackup(db);
        expect(backup.transfers.some(transfer => transfer.id === "empty")).toBe(true);
        expect(parseBackup(JSON.stringify(backup)).accounts.find(account => account.id === "blocked")!.status).toBe("closed");
    });
    it("will not close a wallet that a running schedule still uses", async () => {
        await finance.changeAccount({ type: "account.writeOff", expected: await wallet("mistake"), entryId: "x", date: TEST_DATE, note: "Lost" });
        const rule = { id: "rule", name: "Fee", accountId: "blocked", currency: "JPY" as const, kind: "expense" as const, amountMinor: 1, note: "", frequency: "monthly" as const, startDate: "2026-12-01", cursor: 0, paused: false };
        await finance.saveRecurring(rule);
        await expect(finance.changeAccount({ type: "account.writeOff", expected: await wallet("blocked"), entryId: "loss", date: TEST_DATE, note: "Lost" })).rejects.toMatchObject({ code: "ACCOUNT_SCHEDULED" });
        expect((await createBackup(db)).transactions.some(entry => entry.id === "loss")).toBe(false);
        await expect(finance.saveRecurring({ ...rule, id: "rule-2", accountId: "mistake" })).rejects.toMatchObject({ code: "ACCOUNT_LOCKED" });
    });
    it("records lost money and closes together, lowering net worth by exactly the balance", async () => {
        const total = await assets();
        await finance.changeAccount({ type: "account.setStatus", expected: await wallet("blocked"), status: "frozen" });
        await finance.changeAccount({ type: "account.writeOff", expected: await wallet("blocked"), entryId: "loss", date: TEST_DATE, note: "Lost" });
        const backup = await createBackup(db);
        expect(walletUse(backup, "blocked")).toEqual({ balanceMinor: 0, records: 1, activeSchedules: 0 });
        expect(await assets()).toBe(total - 5000);
        expect((await wallet("blocked")).status).toBe("closed");
    });
    it("deletes only a wallet without records, and History can bring it back", async () => {
        await expect(finance.changeAccount({ type: "account.delete", expected: await wallet("wallet-jpy") })).rejects.toMatchObject({ code: "ACCOUNT_IN_USE" });
        const total = await assets();
        await finance.changeAccount({ type: "account.delete", expected: await wallet("mistake") });
        expect(await assets()).toBe(total - 700);
        const backup = await createBackup(db), entry = backup.recordHistory.find(item => item.recordId === "mistake" && item.operation === "delete")!;
        await recoverDeletedRecord(db, entry.id, backup);
        expect(await assets()).toBe(total);
    });
    it("matches the real balance with one ordinary record, for wallets and for cards", async () => {
        const recorded = async (id: string) => walletUse(await createBackup(db), id).balanceMinor;
        await finance.createAccount({ id: "card", name: "Card", kind: "credit_card", currency: "JPY", openingBalanceMinor: 300, openingBalanceDate: "2026-11-01" }, TEST_DATE);
        for (const [id, actual, kind] of [["blocked", 4200, "expense"], ["blocked", 4950, "income"], ["blocked", -30, "expense"], ["card", 450, "expense"], ["card", 100, "income"]] as const) {
            const account = await wallet(id), correction = balanceCorrection(account, await recorded(id), actual)!;
            expect(correction.kind).toBe(kind);
            await finance.createTransaction({ id: id + actual, accountId: id, ...correction, date: TEST_DATE, note: "Balance match" }, "JPY", TEST_DATE);
            expect(await recorded(id)).toBe(actual);
        }
        expect(balanceCorrection(await wallet("blocked"), 100, 100)).toBeUndefined();
    });
    it("accepts only known states, so older data stays valid", () => {
        const account = makeFinanceFixture().accounts[0];
        expect(isValidAccount(account)).toBe(true);
        expect(isValidAccount({ ...account, status: "frozen" })).toBe(true);
        expect(isValidAccount({ ...account, status: "blocked" })).toBe(false);
    });
});
