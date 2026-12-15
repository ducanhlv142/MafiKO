import type { Transaction, TransactionAllocation } from "../../domain/finance/transaction";
export type AdjustmentMutationCommand =
    | { type: "adjustment.split"; expected: Transaction; allocations: TransactionAllocation[]; categoryId?: string }
    | { type: "adjustment.refund"; expected: Transaction; refund: Transaction; maxDate: string };
