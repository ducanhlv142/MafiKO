import { describe, expect, it } from "vitest";
import {
    isUtcTimestamp, isValidRecordMetadata, preserveRecordMetadata,
    stampCreatedRecord, stampUpdatedRecord, sameRecordState, sameRecordSet,
} from "../../src/domain/finance/record-metadata.js";

const FIRST = "2026-11-26T08:00:00.000Z";
const LATER = "2026-12-15T03:53:00.123Z";

describe("Record metadata contract", () => {
    it("accepts legacy records without synthesizing history", () => {
        expect(isValidRecordMetadata({ id: "legacy" })).toBe(true);
        expect(isValidRecordMetadata({ id: "legacy", updatedAt: LATER })).toBe(true);
    });

    it("accepts only canonical UTC timestamps", () => {
        expect(isUtcTimestamp(FIRST)).toBe(true);
        expect(isUtcTimestamp(LATER)).toBe(true);
        for (const invalid of [null, 123, "", "2026-11-26", "2026-02-30T00:00:00.000Z",
            "2026-11-26T24:00:00.000Z", "2026-11-26T08:00:00Z",
            "2026-11-26T08:00:00.000+07:00"]) {
            expect(isUtcTimestamp(invalid)).toBe(false);
        }
    });

    it("rejects malformed timestamps and reversed chronology", () => {
        for (const invalid of [null, [], "record", { createdAt: FIRST }, { updatedAt: null },
            { createdAt: LATER, updatedAt: FIRST }, { createdAt: "unknown", updatedAt: LATER }]) {
            expect(isValidRecordMetadata(invalid)).toBe(false);
        }
        expect(isValidRecordMetadata({ createdAt: FIRST, updatedAt: FIRST })).toBe(true);
    });

    it("stamps newly created records independently of their business date", () => {
        const record = { id: "tx", date: "2025-01-01", amountMinor: 123 };
        expect(stampCreatedRecord(record, FIRST)).toEqual({ ...record, createdAt: FIRST, updatedAt: FIRST, revision: 1 });
        expect(record).not.toHaveProperty("createdAt");
    });

    it("uses the persisted creation time and ignores replacement metadata", () => {
        const original = { id: "tx", createdAt: FIRST, updatedAt: FIRST, amountMinor: 123 };
        const replacement = { ...original, createdAt: LATER, amountMinor: 456 };
        expect(stampUpdatedRecord(original, replacement, LATER)).toEqual({
            id: "tx", amountMinor: 456, createdAt: FIRST, updatedAt: LATER, revision: 1,
        });
        expect(original.amountMinor).toBe(123);
    });

    it("never invents a creation time on first update of legacy data", () => {
        const original = { id: "legacy", amountMinor: 100 };
        const next = stampUpdatedRecord(original, { ...original, amountMinor: 200 }, LATER);
        expect(next).not.toHaveProperty("createdAt");
        expect(next).toMatchObject({ updatedAt: LATER, amountMinor: 200 });
    });

    it("does not regress update time when the clock moves backward", () => {
        const record = { id: "tx", createdAt: FIRST, updatedAt: LATER };
        expect(stampUpdatedRecord(record, record, FIRST)).toEqual({ ...record, revision: 1 });
    });

    it("preserves persisted metadata when replacing a record before automatic stamping is enabled", () => {
        const original = { id: "budget", createdAt: FIRST, updatedAt: FIRST, limitMinor: 100 };
        expect(preserveRecordMetadata(original, { id: "budget", limitMinor: 200 })).toEqual({
            id: "budget", limitMinor: 200, createdAt: FIRST, updatedAt: FIRST,
        });
        expect(preserveRecordMetadata({ id: "legacy" }, { id: "legacy", createdAt: FIRST })).toEqual({ id: "legacy" });
    });

    it("rejects invalid write timestamps and mismatched record IDs", () => {
        expect(() => stampCreatedRecord({ id: "x" }, "bad")).toThrow();
        expect(() => stampUpdatedRecord({ id: "x" }, { id: "y" }, LATER)).toThrow();
        expect(() => stampUpdatedRecord({ id: "x", createdAt: LATER }, { id: "x" }, LATER)).toThrow();
    });
});

describe("Revision and snapshot equality", () => {
    it("increments revision even when timestamps are identical", () => {
        const initial = stampCreatedRecord({ id: "x", note: "a" }, FIRST);
        const next = stampUpdatedRecord(initial, { ...initial, note: "b", revision: 999 }, FIRST);
        const reverted = stampUpdatedRecord(next, { ...next, note: "a" }, FIRST);
        expect(reverted.revision).toBe(3);
        expect(sameRecordState(initial, reverted)).toBe(false);
    });
    it("rejects invalid and overflowing revisions", () => {
        for (const revision of [0, -1, 1.1, NaN, Infinity, "1", null]) {
            expect(isValidRecordMetadata({ updatedAt: FIRST, revision })).toBe(false);
        }
        expect(isValidRecordMetadata({ revision: 1 })).toBe(false);
        const max = { id: "x", updatedAt: FIRST, revision: Number.MAX_SAFE_INTEGER };
        expect(() => stampUpdatedRecord(max, max, FIRST)).toThrow();
    });
    it("compares records independent of property order and optional undefined fields", () => {
        expect(sameRecordState({ id: "a", note: "x" }, { note: "x", id: "a", categoryId: undefined })).toBe(true);
        expect(sameRecordState({ id: "a", revision: 1 }, { id: "a", revision: 2 })).toBe(false);
        expect(sameRecordSet([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "a" }])).toBe(true);
        expect(sameRecordSet([{ id: "a" }, { id: "a" }], [{ id: "a" }, { id: "b" }])).toBe(false);
    });
});
