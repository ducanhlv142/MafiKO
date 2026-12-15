import { describe, expect, it } from "vitest";
import { planThreeWayMerge } from "../../src/application/sync/merge-planner.js";
import { makeFinanceFixture } from "../fixtures/finance.fixture";

describe("Sync planning against a common ancestor", () => {
    it("accepts unilateral remote updates and keeps unilateral local changes", () => {
        const base = makeFinanceFixture(), local = structuredClone(base), remote = structuredClone(base);
        local.accounts[0].name = "Local";
        remote.transactions[0].note = "Remote";
        expect(planThreeWayMerge(base, local, remote).map(x => [x.store, x.action])).toEqual([
            ["accounts", "keepLocal"], ["transactions", "acceptRemote"],
        ]);
    });
    it("flags competing edits and delete-vs-update instead of picking a timestamp", () => {
        const base = makeFinanceFixture(), local = structuredClone(base), remote = structuredClone(base);
        local.transactions.shift();
        remote.transactions[0].note = "changed";
        expect(planThreeWayMerge(base, local, remote)[0].action).toBe("conflict");
    });
    it("recognizes identical changes and does not mutate input", () => {
        const base = makeFinanceFixture(), local = structuredClone(base), remote = structuredClone(base);
        local.accounts[0].name = remote.accounts[0].name = "Both";
        expect(planThreeWayMerge(base, local, remote)).toEqual([]);
        expect(base.accounts[0].name).toBe("Test Wallet");
    });
});
