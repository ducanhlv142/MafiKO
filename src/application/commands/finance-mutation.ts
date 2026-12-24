import type { AdjustmentMutationCommand } from "./adjustment-mutation";
import type { RecurringMutationCommand } from "./recurring-mutation";
import type { AccountMutationCommand } from "./account-mutation";
import type { GoalMutationCommand } from "./goal-mutation";
import type { SavingsMutationCommand } from "./savings-mutation";
import type { Transaction } from
    "../../domain/finance/transaction";

import type { Transfer } from
    "../../domain/finance/transfer";

import type { Budget } from
    "../../domain/finance/budget";

import type {
    Loan,
    LoanPayment,
} from "../../domain/finance/debt";

import type { CategoryMutationCommand } from
    "./category-mutation";

export type TransactionChanges = Pick<
    Transaction,
    "kind" |
    "amountMinor" |
    "date" |
    "note" |
    "categoryId"
> & {
    /** Moves the record to another wallet of the same currency. */
    accountId?: string;
};

export type TransferChanges = Pick<
    Transfer,
    "amountMinor" |
    "date" |
    "note"
>;

export type DebtChange =
    | {
        kind: "updateLoan";
        next: Loan;
    }
    | {
        kind: "deleteLoan";
    }
    | {
        kind: "updatePayment";
        expected: LoanPayment;
        next: LoanPayment;
    }
    | {
        kind: "deletePayment";
        expected: LoanPayment;
    };

export type FinanceMutationCommand =
    | CategoryMutationCommand
    | AccountMutationCommand
    | GoalMutationCommand
    | RecurringMutationCommand
    | AdjustmentMutationCommand
    | SavingsMutationCommand

    | {
        type: "transaction.update";
        expected: Transaction;
        changes: TransactionChanges;
        maxDate: string;
    }
    | {
        type: "transaction.delete";
        expected: Transaction;
    }
    | {
        /** Takes back one import. Stops without deleting anything if a record changed since. */
        type: "transaction.deleteMany";
        expected: readonly Transaction[];
    }
    | {
        type: "transaction.changeCategory";
        expected: Transaction;
        categoryId: NonNullable<
            Transaction["categoryId"]
        >;
    }
    | {
        type: "transfer.update";
        expected: Transfer;
        changes: TransferChanges;
        maxDate: string;
    }
    | {
        type: "transfer.delete";
        expected: Transfer;
    }
    | {
        type: "budget.save";
        budget: Budget;
        expected?: Budget;
    }
    | {
        type: "budget.delete";
        expected: Budget;
    }
    | {
        type: "loan.create";
        loan: Loan;
        maxDate: string;
    }
    | {
        type: "loan.payment.create";
        payment: LoanPayment;
        expectedLoan: Loan;
        maxDate: string;
    }
    | {
        type: "loan.mutate";
        expectedLoan: Loan;
        change: DebtChange;
        maxDate: string;
    };