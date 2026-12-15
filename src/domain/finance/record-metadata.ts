// UTC persistence timestamps are independent of business dates (date/startDate).
// Missing fields mean unknown history, not midnight on the transaction date.
export interface RecordMetadata {
    readonly createdAt?: string;
    readonly updatedAt?: string;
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
    const { createdAt, updatedAt } = record;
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
    const { createdAt: _createdAt, updatedAt: _updatedAt, ...data } = next;
    return {
        ...data,
        ...(current.createdAt === undefined ? {} : { createdAt: current.createdAt }),
        ...(current.updatedAt === undefined ? {} : { updatedAt: current.updatedAt }),
    };
}

export function stampCreatedRecord<T extends IdentifiedRecord>(record: T, now: string): Omit<T, keyof RecordMetadata> & Required<RecordMetadata> {
    if (!isUtcTimestamp(now)) throw new Error("Invalid UTC timestamp.");
    return { ...record, createdAt: now, updatedAt: now };
}

export function stampUpdatedRecord<T extends IdentifiedRecord>(current: IdentifiedRecord, next: T, now: string): WithMetadata<T> {
    if (!isUtcTimestamp(now)) throw new Error("Invalid UTC timestamp.");
    const preserved = preserveRecordMetadata(current, next);
    const updatedAt = current.updatedAt && current.updatedAt > now ? current.updatedAt : now;
    return { ...preserved, updatedAt };
}
