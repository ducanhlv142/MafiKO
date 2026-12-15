import { describe, expect, it } from "vitest";
import { makeFinanceFixture } from "../fixtures/finance.fixture";
import { inspectFinanceIntegrity } from "../../src/storage/integrity.js";

describe("Read-only ledger integrity", () => {
    it("checks all stores and reports legacy metadata without mutating data", () => {
        const fixture = makeFinanceFixture();
        const before = JSON.stringify(fixture);
        const result = inspectFinanceIntegrity(fixture);
        expect(result.ok).toBe(true);
        expect(result.counts).toHaveLength(11);
        expect(result.missingMetadata).toBeGreaterThan(0);
        expect(JSON.stringify(fixture)).toBe(before);
    });
    it("detects broken references", () => {
        const fixture = makeFinanceFixture();
        fixture.transactions[0].accountId = "missing";
        const result = inspectFinanceIntegrity(fixture);
        expect(result.ok).toBe(false);
        expect(result.issues[0]).toMatchObject({ stage: "records", code: "ACCOUNT_NOT_FOUND" });
    });
    it("detects unsafe aggregate positions", () => {
        const fixture = makeFinanceFixture();
        fixture.accounts[0].openingBalanceMinor = Number.MAX_SAFE_INTEGER;
        fixture.transactions = [{ ...fixture.transactions[0], kind: "income", categoryId: "salary", amountMinor: 1 }];
        fixture.loans = []; fixture.loanPayments = []; fixture.savingsPlans = []; fixture.savingsMovements = [];
        const result = inspectFinanceIntegrity(fixture);
        expect(result.ok).toBe(false);
        expect(result.issues[0]).toMatchObject({ stage: "ledger", code: "MONEY_OVERFLOW" });
    });
});
