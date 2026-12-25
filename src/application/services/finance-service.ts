import type { AccountMutationCommand } from "../commands/account-mutation";
import type { TransactionAllocation } from "../../domain/finance/transaction";
import type { RecurringRule } from "../../domain/finance/recurring";
import type { FinancialGoal } from "../../domain/finance/goal";
import type { SavingsPlan } from "../../domain/finance/savings";
import type { SavingsChange, SavingsContext } from "../commands/savings-mutation";
import type { Account } from
    "../../domain/finance/account";

import type { Transaction } from
    "../../domain/finance/transaction";

import type { Transfer } from
    "../../domain/finance/transfer";

import type { SupportedCurrencyCode } from
    "../../domain/finance/currency";

import type { FinanceRepository } from
    "../ports/finance-repository";

import type { Budget } from
    "../../domain/finance/budget";

import type {
    Loan,
    LoanPayment,
} from "../../domain/finance/debt";

import type {
    TransactionChanges,
    TransferChanges,
    DebtChange,
} from "../commands/finance-mutation";

import type {
    FinanceSnapshot,
    DebtSnapshot,
} from "../queries/finance-snapshot";

import type {
    CategoryRecord,
    CategoryKind,
} from "../../domain/finance/category-catalog";

import type { CategoryDefinitionChanges } from
    "../commands/category-mutation";

export class FinanceService {

    constructor(
        private readonly repository:
            FinanceRepository
    ) { }

    listAccounts(): Promise<Account[]> {

        return this.repository.listAccounts();
    }

    createAccount(
        account: Account,
        maxDate: string
    ): Promise<void> {

        return this.repository.execute({
            type: "account.create",
            account,
            maxDate,
        });
    }

    createTransaction(
        entry: Transaction,
        expectedCurrency: SupportedCurrencyCode,
        maxDate: string
    ): Promise<void> {

        return this.repository.execute({
            type: "transaction.create",
            entry,
            expectedCurrency,
            maxDate,
        });
    }

    /** Saves all records of one import, or none. */
    createTransactions(
        entries: readonly Transaction[],
        expectedCurrency: SupportedCurrencyCode,
        maxDate: string
    ): Promise<void> {

        return this.repository.execute({
            type: "transaction.createMany",
            entries,
            expectedCurrency,
            maxDate,
        });
    }

    createTransfer(
        transfer: Transfer,
        maxDate: string
    ): Promise<void> {

        return this.repository.execute({
            type: "transfer.create",
            transfer,
            maxDate,
        });
    }
    // ========================================
    // TRANSACTION MUTATIONS
    // ========================================

    updateTransaction(
        expected: Transaction,
        changes: TransactionChanges,
        maxDate: string
    ): Promise<void> {

        return this.repository.mutate({
            type: "transaction.update",
            expected,
            changes,
            maxDate,
        });
    }

    deleteTransaction(
        expected: Transaction
    ): Promise<void> {

        return this.repository.mutate({
            type: "transaction.delete",
            expected,
        });
    }

    /** Deletes all of the given records, or none. */
    deleteTransactions(
        expected: readonly Transaction[]
    ): Promise<void> {

        return this.repository.mutate({
            type: "transaction.deleteMany",
            expected,
        });
    }

    changeCategory(
        expected: Transaction,
        categoryId: NonNullable<
            Transaction["categoryId"]
        >
    ): Promise<void> {

        return this.repository.mutate({
            type: "transaction.changeCategory",
            expected,
            categoryId,
        });
    }

    // ========================================
    // TRANSFER MUTATIONS
    // ========================================

    updateTransfer(
        expected: Transfer,
        changes: TransferChanges,
        maxDate: string
    ): Promise<void> {

        return this.repository.mutate({
            type: "transfer.update",
            expected,
            changes,
            maxDate,
        });
    }

    deleteTransfer(
        expected: Transfer
    ): Promise<void> {

        return this.repository.mutate({
            type: "transfer.delete",
            expected,
        });
    }

    // ========================================
    // BUDGET MUTATIONS
    // ========================================

    saveBudget(
        budget: Budget,
        expected?: Budget
    ): Promise<void> {

        return this.repository.mutate({
            type: "budget.save",
            budget,
            expected,
        });
    }

    deleteBudget(
        expected: Budget
    ): Promise<void> {

        return this.repository.mutate({
            type: "budget.delete",
            expected,
        });
    }

    // ========================================
    // DEBT & LOAN MUTATIONS
    // ========================================

    saveLoan(
        loan: Loan,
        maxDate: string
    ): Promise<void> {

        return this.repository.mutate({
            type: "loan.create",
            loan,
            maxDate,
        });
    }

    saveLoanPayment(
        payment: LoanPayment,
        expectedLoan: Loan,
        maxDate: string
    ): Promise<void> {

        return this.repository.mutate({
            type: "loan.payment.create",
            payment,
            expectedLoan,
            maxDate,
        });
    }

    mutateDebt(
        expectedLoan: Loan,
        change: DebtChange,
        maxDate: string
    ): Promise<void> {

        return this.repository.mutate({
            type: "loan.mutate",
            expectedLoan,
            change,
            maxDate,
        });
    }

    createSavings(plan: SavingsPlan, maxDate: string): Promise<void> {
        return this.repository.mutate({ type: "savings.create", plan, maxDate });
    }

    mutateSavings(expected: SavingsContext, change: SavingsChange, maxDate: string): Promise<void> {
        return this.repository.mutate({ type: "savings.mutate", expected, change, maxDate });
    }

    changeAccount(command: AccountMutationCommand): Promise<void> {
        return this.repository.mutate(command);
    }
    saveGoal(goal: FinancialGoal, expected?: FinancialGoal): Promise<void> {
        return this.repository.mutate({ type: "goal.save", goal, expected });
    }
    deleteGoal(expected: FinancialGoal): Promise<void> {
        return this.repository.mutate({ type: "goal.delete", expected });
    }

    saveRecurring(rule: RecurringRule, expected?: RecurringRule): Promise<void> {
        return this.repository.mutate({ type: "recurring.save", rule, expected });
    }
    deleteRecurring(expected: RecurringRule): Promise<void> {
        return this.repository.mutate({ type: "recurring.delete", expected });
    }
    resolveRecurring(expected: RecurringRule, date: string, action: "post" | "skip", maxDate: string, amountMinor?: number): Promise<void> {
        return this.repository.mutate({ type: "recurring.resolve", expected, date, action, maxDate, ...(amountMinor === undefined ? {} : { amountMinor }) });
    }

    splitTransaction(expected: Transaction, allocations: TransactionAllocation[], categoryId?: string): Promise<void> {
        return this.repository.mutate({ type: "adjustment.split", expected, allocations, categoryId });
    }
    refundTransaction(expected: Transaction, refund: Transaction, maxDate: string): Promise<void> {
        return this.repository.mutate({ type: "adjustment.refund", expected, refund, maxDate });
    }

    getFinanceSnapshot(): Promise<FinanceSnapshot> {

        return this.repository.getFinanceSnapshot();
    }

    getDebtSnapshot(): Promise<DebtSnapshot> {

        return this.repository.getDebtSnapshot();
    }

    listCategories(): Promise<CategoryRecord[]> {

        return this.repository.listCategories();
    }

    // ========================================
    // CATEGORY MUTATIONS
    // ========================================

    applyCategoryPreset(expected: readonly CategoryRecord[]): Promise<void> {
        return this.repository.mutate({ type: "category.applyPreset", expected });
    }

    createCategory(
        kind: CategoryKind,
        name: string,
        parentId?: string
    ): Promise<void> {

        return this.repository.mutate({

            type: "category.create",

            kind,

            name,

            parentId,
        });
    }

    updateCategory(
        expected: CategoryRecord,
        changes: CategoryDefinitionChanges
    ): Promise<void> {

        return this.repository.mutate({

            type: "category.update",

            expected,

            changes,
        });
    }

    archiveCategory(
        expected: CategoryRecord
    ): Promise<void> {

        return this.repository.mutate({

            type: "category.setArchived",

            expected,

            archived: true,
        });
    }

    restoreCategory(
        expected: CategoryRecord
    ): Promise<void> {

        return this.repository.mutate({

            type: "category.setArchived",

            expected,

            archived: false,
        });
    }
}