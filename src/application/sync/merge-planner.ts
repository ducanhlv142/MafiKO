import type { FinanceSnapshot } from "../queries/finance-snapshot";
import { sameRecordState } from "../../domain/finance/record-metadata.js";

const stores = ["accounts", "transactions", "transfers", "budgets", "loans", "loanPayments", "savingsPlans", "savingsMovements", "categories"] as const satisfies readonly (keyof FinanceSnapshot)[];
type StoreName = typeof stores[number];
type RecordValue = FinanceSnapshot[StoreName][number];
export interface MergeDecision {
    store: StoreName;
    id: string;
    action: "acceptRemote" | "keepLocal" | "conflict";
    base: RecordValue | undefined;
    local: RecordValue | undefined;
    remote: RecordValue | undefined;
}

// Requires a verified common ancestor. This is a pure planning boundary only;
// no cloud I/O, implicit deletion or last-writer-wins based on wall clocks.
export function planThreeWayMerge(base: FinanceSnapshot, local: FinanceSnapshot, remote: FinanceSnapshot): MergeDecision[] {
    const decisions: MergeDecision[] = [];
    for (const store of stores) {
        const toMap = (rows: readonly RecordValue[]) => {
            const map = new Map(rows.map(row => [row.id, row]));
            if (map.size !== rows.length) throw new Error("Duplicate ID in sync snapshot: " + store);
            return map;
        };
        const b = toMap(base[store]);
        const l = toMap(local[store]);
        const r = toMap(remote[store]);
        for (const id of new Set([...b.keys(), ...l.keys(), ...r.keys()])) {
            const original = b.get(id), left = l.get(id), right = r.get(id);
            if (sameRecordState(left, right)) continue;
            const action = sameRecordState(left, original) ? "acceptRemote"
                : sameRecordState(right, original) ? "keepLocal" : "conflict";
            decisions.push({ store, id, action, base: original, local: left, remote: right });
        }
    }
    return structuredClone(decisions);
}
