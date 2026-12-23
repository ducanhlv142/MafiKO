import { describe, it, expect } from "vitest";
import { addCheckIn, addDecision, addReflection, assertJournal, emptyJournal, LIMITS, mergeJournals, parseJournal, removeEntry, reviewDecision, serializeJournal, setIndependence, setValues, settleDecision, updateDecision } from "../../src/domain/mind/journal.js";
import type { DecisionDraft } from "../../src/domain/mind/journal";
import { allocateToValues, needsReview, pauseState, reviewMonth, summarizeEmotions } from "../../src/domain/mind/insights.js";
import type { Transaction } from "../../src/domain/finance/transaction";
import type { Account } from "../../src/domain/finance/account";

const at = "2026-12-10T05:00:00.000Z", later = "2026-12-12T05:00:00.000Z", when = (id: string, time = at) => ({ id, at: time });
const draft: DecisionDraft = { title: " Đổi máy tính ", reason: "Máy cũ chậm", emotion: "excited", options: "", risks: "", values: ["knowledge"], important: true, answers: { need: "Cần" }, pauseUntil: "2026-12-20T00:00:00.000Z", reviewOn: "2027-01-10" };
const account = (id: string, currency: "VND" | "JPY") => ({ id, name: id, kind: "cash", currency, openingBalanceMinor: 0, openingBalanceDate: "2026-01-01" }) as Account;
const expense = (id: string, amountMinor: number, extra: Partial<Transaction> = {}) => ({ id, accountId: "a", kind: "expense", amountMinor, date: "2026-12-10", note: "", ...extra }) as Transaction;

describe("Mind journal", () => {
    it("keeps every change pure and validated", () => {
        const empty = emptyJournal(), next = addCheckIn(empty, { phase: "before", emotion: "fomo", note: " x " }, when("c1"));
        expect(empty.checkIns).toEqual([]); expect(next.checkIns[0]).toEqual({ id: "c1", at, phase: "before", emotion: "fomo", note: "x" });
        expect(() => addCheckIn(next, { phase: "before", emotion: "calm", note: "" }, when("c1"))).toThrow();
        expect(() => addCheckIn(next, { phase: "before", emotion: "sad" as never, note: "" }, when("c2"))).toThrow();
        expect(() => addReflection(next, { text: "   " }, when("r"))).toThrow();
        expect(() => addReflection(next, { text: "x".repeat(LIMITS.reflection + 1) }, when("r"))).toThrow();
    });
    it("never blocks a choice while a pause is running", () => {
        const journal = addDecision(emptyJournal(), draft, when("d1")), waiting = journal.decisions[0];
        expect(waiting.title).toBe("Đổi máy tính");
        expect(pauseState(waiting, new Date("2026-12-11T00:00:00Z"))).toBe("waiting"); expect(pauseState(waiting, new Date("2026-12-21T00:00:00Z"))).toBe("elapsed");
        const done = settleDecision(journal, "d1", "done", later);
        expect(done.decisions[0]).toMatchObject({ status: "done", decidedAt: later }); expect(pauseState(done.decisions[0], new Date("2026-12-11T00:00:00Z"))).toBe("none");
        const reopened = settleDecision(done, "d1", "considering", later);
        expect(reopened.decisions[0]).not.toHaveProperty("decidedAt");
    });
    it("compares the original decision with its later result", () => {
        const journal = addDecision(emptyJournal(), draft, when("d1"));
        expect(() => reviewDecision(journal, "d1", "x", "y", later)).toThrow();
        const done = settleDecision(journal, "d1", "done", later);
        expect(needsReview(done.decisions[0], "2027-01-09")).toBe(false); expect(needsReview(done.decisions[0], "2027-01-10")).toBe(true);
        const reviewed = reviewDecision(done, "d1", " Tốt ", " Chờ thêm là đúng ", "2027-01-11T00:00:00.000Z");
        expect(reviewed.decisions[0]).toMatchObject({ reason: "Máy cũ chậm", outcome: "Tốt", lesson: "Chờ thêm là đúng" }); expect(needsReview(reviewed.decisions[0], "2027-02-01")).toBe(false);
        expect(updateDecision(journal, "d1", { reason: "khác" }, later).decisions[0].updatedAt).toBe(later);
    });
    it("round-trips an export and rejects foreign, damaged or newer files", () => {
        const journal = addReflection(addDecision(emptyJournal(), draft, when("d1")), { text: "Đủ là gì?", promptId: "enough" }, when("r1"));
        expect(parseJournal("\uFEFF" + serializeJournal(journal, at))).toEqual(journal);
        for (const text of ["{", "null", JSON.stringify({ app: "MafiKO", journal }), JSON.stringify({ app: "MafiKO-Mind", journal: { ...journal, formatVersion: 2 } }), JSON.stringify({ app: "MafiKO-Mind", journal: { ...journal, removed: ["d1"] } })]) expect(() => parseJournal(text)).toThrow();
    });
    it("merges without losing newer edits or reviving deleted entries", () => {
        const base = addCheckIn(addDecision(emptyJournal(), draft, when("d1")), { phase: "general", emotion: "calm", note: "" }, when("c1"));
        const mine = removeEntry(updateDecision(base, "d1", { reason: "mới hơn" }, later), "c1"), theirs = addReflection(base, { text: "trang khác" }, when("r9"));
        const merged = mergeJournals(mine, theirs);
        expect(merged.decisions[0].reason).toBe("mới hơn"); expect(merged.checkIns).toEqual([]); expect(merged.reflections.map(entry => entry.id)).toEqual(["r9"]);
        expect(mergeJournals(merged, theirs)).toEqual(merged);
        expect(() => removeEntry(mine, "c1")).toThrow();
    });
    it("assigns a category to one value only", () => {
        expect(() => setValues(emptyJournal(), [{ value: "family", categoryIds: ["food"] }, { value: "health", categoryIds: ["food"] }])).toThrow();
        expect(() => setIndependence(emptyJournal(), { targetMonths: 0, meaning: "" })).toThrow();
        expect(setIndependence(setIndependence(emptyJournal(), { targetMonths: 6, meaning: "" }), undefined)).not.toHaveProperty("independence");
    });
    it("contains no score, diagnosis or copied financial data", () => {
        const journal = addCheckIn(addDecision(emptyJournal(), draft, when("d1")), { phase: "after", emotion: "calm", note: "", transactionId: "t1" }, when("c1"));
        expect(JSON.stringify(journal)).not.toMatch(/score|diagnos|amount|balance|currency/i);
        const hostile = structuredClone(journal) as unknown as Record<string, unknown>; hostile.decisions = [{ ...journal.decisions[0], answers: { __proto__x: "a" } }];
        expect(() => assertJournal(hostile)).toThrow();
    });
});
describe("Mind insights", () => {
    it("sums linked spending once, by currency, with the latest feeling", () => {
        let journal = emptyJournal();
        journal = addCheckIn(journal, { phase: "before", emotion: "fomo", note: "", transactionId: "t1" }, when("c1"));
        journal = addCheckIn(journal, { phase: "after", emotion: "calm", note: "", transactionId: "t1" }, when("c2", later));
        journal = addCheckIn(journal, { phase: "after", emotion: "calm", note: "", transactionId: "t2" }, when("c3", later));
        journal = addCheckIn(journal, { phase: "after", emotion: "calm", note: "", transactionId: "gone" }, when("c4", later));
        journal = addCheckIn(journal, { phase: "after", emotion: "calm", note: "", transactionId: "income" }, when("c5", later));
        const result = summarizeEmotions(journal, [expense("t1", 100), expense("t2", 7, { accountId: "b" }), expense("income", 999, { kind: "income" })], [account("a", "VND"), account("b", "JPY")]);
        expect(result).toEqual([{ emotion: "calm", count: 4, spending: [{ currency: "JPY", amountMinor: 7, transactions: 1 }, { currency: "VND", amountMinor: 100, transactions: 1 }] }, { emotion: "fomo", count: 1, spending: [] }]);
        expect(summarizeEmotions(journal, [], [], "2026-11")).toEqual([]);
    });
    it("splits expenses across values and leaves the rest visible", () => {
        const journal = setValues(emptyJournal(), [{ value: "family", categoryIds: ["food"] }, { value: "freedom", categoryIds: [] }]);
        const result = allocateToValues(journal, [{ categoryId: "food", amountMinor: 75 }, { categoryId: "housing", amountMinor: 20 }, { amountMinor: 5 }, { categoryId: "refund", amountMinor: -40 }]);
        expect(result).toEqual({ totalMinor: 100, unassignedMinor: 25, shares: [{ value: "family", amountMinor: 75, percent: 75 }, { value: "freedom", amountMinor: 0, percent: 0 }] });
        expect(allocateToValues(journal, []).shares[0].percent).toBe(0);
    });
    it("reviews a month from the person's own entries", () => {
        const journal = reviewDecision(settleDecision(addDecision(emptyJournal(), draft, when("d1")), "d1", "declined", later), "d1", "", "Không vội", later);
        expect(reviewMonth(journal, "2026-12")).toMatchObject({ decisions: { opened: 1, done: 0, declined: 1, paused: 1, reviewed: 1 }, lessons: [{ title: "Đổi máy tính", lesson: "Không vội" }] });
        expect(reviewMonth(journal, "2026-11").decisions.opened).toBe(0);
    });
});
