// UTC persistence timestamps are independent of business dates (date/startDate).
// Missing fields mean unknown history, not midnight on the transaction date.
export interface RecordMetadata {
    readonly createdAt?: string;
    readonly updatedAt?: string;
    readonly revision?: number;
}

export function isUtcTimestamp(value: unknown): value is string {
    if (typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
        return false;
    }
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

export function isValidRecordMetadata(value: unknown): value is RecordMetadata {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
    const record = value as RecordMetadata;
    const { createdAt, updatedAt, revision } = record;
    if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1 || updatedAt === undefined)) return false;
    if (createdAt !== undefined && !isUtcTimestamp(createdAt)) return false;
    if (updatedAt !== undefined && !isUtcTimestamp(updatedAt)) return false;
    if (createdAt !== undefined && (updatedAt === undefined || updatedAt < createdAt)) return false;
    return true;
}

type IdentifiedRecord = RecordMetadata & { id: string };
type WithMetadata<T> = Omit<T, keyof RecordMetadata> & RecordMetadata;

export function preserveRecordMetadata<T extends IdentifiedRecord>(current: IdentifiedRecord, next: T): WithMetadata<T> {
    if (current.id !== next.id || !isValidRecordMetadata(current)) {
        throw new Error("Invalid record metadata or identity.");
    }
    const { createdAt: _createdAt, updatedAt: _updatedAt, revision: _revision, ...data } = next;
    return {
        ...data,
        ...(current.createdAt === undefined ? {} : { createdAt: current.createdAt }),
        ...(current.updatedAt === undefined ? {} : { updatedAt: current.updatedAt }),
        ...(current.revision === undefined ? {} : { revision: current.revision }),
    };
}

export function stampCreatedRecord<T extends IdentifiedRecord>(record: T, now: string): Omit<T, keyof RecordMetadata> & Required<RecordMetadata> {
    if (!isUtcTimestamp(now)) throw new Error("Invalid UTC timestamp.");
    return { ...record, createdAt: now, updatedAt: now, revision: 1 };
}

export function stampUpdatedRecord<T extends IdentifiedRecord>(current: IdentifiedRecord, next: T, now: string): WithMetadata<T> {
    if (!isUtcTimestamp(now)) throw new Error("Invalid UTC timestamp.");
    const preserved = preserveRecordMetadata(current, next);
    const updatedAt = current.updatedAt && current.updatedAt > now ? current.updatedAt : now;
    const revision = (current.revision ?? 0) + 1;
    if (!Number.isSafeInteger(revision)) throw new Error("Record revision overflow.");
    return { ...preserved, updatedAt, revision };
}

// Compare JSON-compatible record values without relying on object key order.
// Undefined object fields are omitted exactly as in a JSON backup.
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical);
    if (value !== null && typeof value === "object") {
        return Object.fromEntries(Object.entries(value)
            .filter(([, item]) => item !== undefined)
            .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
            .map(([key, item]) => [key, canonical(item)]));
    }
    return value;
}

export function sameRecordState(a: unknown, b: unknown): boolean {
    return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export function sameRecordSet(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
    if (a.length !== b.length) return false;
    const byId = new Map(b.map(record => [record.id, record]));
    if (byId.size !== b.length || new Set(a.map(record => record.id)).size !== a.length) return false;
    return a.every(record => byId.has(record.id) && sameRecordState(record, byId.get(record.id)));
}
