import { DomainError } from "../../domain/finance/errors.js";
export function parseAnnualRate(value: string): number {
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
    if (!match) throw new DomainError("INVALID_RATIO", "Nhập lãi suất năm với tối đa 2 chữ số thập phân.");
    const bps = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
    if (bps > BigInt(Number.MAX_SAFE_INTEGER)) throw new DomainError("INVALID_RATIO");
    return Number(bps);
}
export function rateInputValue(bps: number): string {
    return String(BigInt(bps) / 100n) + "." + String(BigInt(bps) % 100n).padStart(2, "0");
}
