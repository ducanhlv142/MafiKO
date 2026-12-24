import type { RecurringRule } from "../../domain/finance/recurring";
export type RecurringMutationCommand =
    | { type: "recurring.save"; rule: RecurringRule; expected?: RecurringRule }
    | { type: "recurring.delete"; expected: RecurringRule }
    | { type: "recurring.resolve"; expected: RecurringRule; date: string; action: "post" | "skip"; maxDate: string; /** This occurrence only, for bills that change every time. */ amountMinor?: number };
