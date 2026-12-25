import { mutateAccount } from "./account-mutation.js";
import { mutateAdjustment } from "../../storage/adjustment-storage.js";
import { mutateRecurring } from "../../storage/recurring-storage.js";
import { mutateGoal } from "../../storage/goal-storage.js";
import { mutateSavings } from "../../storage/savings-storage.js";
import { HISTORY_STORE, addWithHistory, updateWithHistory, deleteWithHistory } from "../../storage/record-history.js";
import { stampCreatedRecord } from "../../domain/finance/record-metadata.js";
import type { Account } from
    "../../domain/finance/account";

import type { FinanceRepository } from
    "../../application/ports/finance-repository";

import type { FinanceCommand } from
    "../../application/commands/finance-command";

import {
    validateFinanceCommand,
} from "../../application/commands/finance-command.js";

import { DomainError } from
    "../../domain/finance/errors.js";

import type {
    FinanceMutationCommand,
} from "../../application/commands/finance-mutation";

import { updateTransaction } from
    "../../storage/update-transaction.js";

import { deleteTransaction, deleteTransactions } from
    "../../storage/delete-transaction.js";

import { changeCategory } from
    "../../storage/change-category.js";

import { updateTransfer } from
    "../../storage/update-transfer.js";

import { deleteTransfer } from
    "../../storage/delete-transfer.js";

import {
    saveBudget,
    deleteBudget,
} from "../../storage/budget-storage.js";

import { saveLoan } from
    "../../storage/loan-storage.js";

import { saveLoanPayment } from
    "../../storage/loan-payment-storage.js";

import { mutateDebt } from
    "../../storage/debt-mutation.js";
import type {
    FinanceSnapshot,
    DebtSnapshot,
} from "../../application/queries/finance-snapshot";

import {
    readFinanceSnapshot,
    readDebtSnapshot,
} from "./finance-query.js";

import type { CategoryRecord } from
    "../../domain/finance/category-catalog";

import { readCategories } from
    "./finance-query.js";

import { mutateCategory } from
    "./category-mutation.js";

export class IndexedDbFinanceRepository
    implements FinanceRepository {

    constructor(
        private readonly db: IDBDatabase
    ) { }

    listAccounts(): Promise<Account[]> {

        return new Promise((resolve, reject) => {

            const tx = this.db.transaction(
                ["accounts"],
                "readonly"
            );

            const request = tx
                .objectStore("accounts")
                .getAll();

            tx.oncomplete = () => {
                resolve(request.result as Account[]);
            };

            tx.onabort = () => {
                reject(
                    tx.error ??
                    new Error(
                        "Không đọc được tài khoản."
                    )
                );
            };
        });
    }

    execute(
        command: FinanceCommand
    ): Promise<void> {
        command = structuredClone(command);

        return new Promise((resolve, reject) => {

            const stores = ["accounts", HISTORY_STORE];

            switch (command.type) {

                case "transaction.create":
                case "transaction.createMany":
                    stores.push(
                        "transactions",
                        "categories"
                    );
                    break;

                case "transfer.create":
                    stores.push("transfers");
                    break;
            }

            const tx = this.db.transaction(
                stores,
                "readwrite"
            );

            let failure: unknown;

            tx.oncomplete = () => resolve();

            tx.onabort = () => {

                if (
                    tx.error?.name ===
                    "ConstraintError"
                ) {
                    reject(
                        new DomainError(
                            "RECORD_CONFLICT"
                        )
                    );

                    return;
                }

                reject(
                    failure ??
                    tx.error ??
                    new Error(
                        "Ghi dữ liệu thất bại."
                    )
                );
            };

            const accountStore =
                tx.objectStore("accounts");

            const categoryRequest =
                command.type === "transaction.create" || command.type === "transaction.createMany"

                    ? tx.objectStore("categories").getAll()

                    : undefined;

            const accountRequest =
                accountStore.getAll();

            accountRequest.onsuccess = () => {

                try {

                    const accounts: Account[] = accountRequest.result;

                    validateFinanceCommand(
                        command,
                        accounts,
                        categoryRequest?.result ?? []
                    );

                    switch (command.type) {

                        case "account.create":

                            addWithHistory(tx, "accounts", stampCreatedRecord(command.account, new Date().toISOString()));

                            break;

                        case "transaction.create":

                            addWithHistory(tx, "transactions", stampCreatedRecord(command.entry, new Date().toISOString()));

                            break;

                        case "transaction.createMany": {

                            const at = new Date().toISOString();

                            for (const entry of command.entries) addWithHistory(tx, "transactions", stampCreatedRecord(entry, at));

                            break;
                        }

                        case "transfer.create":

                            addWithHistory(tx, "transfers", stampCreatedRecord(command.transfer, new Date().toISOString()));

                            break;
                    }

                } catch (error) {

                    failure = error;

                    tx.abort();
                }
            };
        });
    }
    mutate(
        command: FinanceMutationCommand
    ): Promise<void> {
        command = structuredClone(command);

        switch (command.type) {
            case "adjustment.split":
            case "adjustment.refund":
                return mutateAdjustment(this.db, command);

            case "recurring.save":
            case "recurring.delete":
            case "recurring.resolve":
                return mutateRecurring(this.db, command);

            case "account.rename":
            case "account.setStatus":
            case "account.writeOff":
            case "account.delete":
                return mutateAccount(this.db, command);

            case "goal.save":
            case "goal.delete":
                return mutateGoal(this.db, command);

            case "savings.create":
            case "savings.mutate":
                return mutateSavings(this.db, command);

            case "category.applyPreset":
            case "category.create":

            case "category.update":

            case "category.setArchived":

                return mutateCategory(
                    this.db,
                    command
                );

            case "transaction.update":
                return updateTransaction(
                    this.db,
                    command.expected,
                    command.changes,
                    command.maxDate
                );

            case "transaction.delete":
                return deleteTransaction(
                    this.db,
                    command.expected
                );

            case "transaction.deleteMany":
                return deleteTransactions(
                    this.db,
                    command.expected
                );

            case "transaction.changeCategory":
                return changeCategory(
                    this.db,
                    command.expected,
                    command.categoryId
                );

            case "transfer.update":
                return updateTransfer(
                    this.db,
                    command.expected,
                    command.changes,
                    command.maxDate
                );

            case "transfer.delete":
                return deleteTransfer(
                    this.db,
                    command.expected
                );

            case "budget.save":
                return saveBudget(
                    this.db,
                    command.budget,
                    command.expected
                );

            case "budget.delete":
                return deleteBudget(
                    this.db,
                    command.expected
                );

            case "loan.create":
                return saveLoan(
                    this.db,
                    command.loan,
                    command.maxDate
                );

            case "loan.payment.create":
                return saveLoanPayment(
                    this.db,
                    command.payment,
                    command.expectedLoan,
                    command.maxDate
                );

            case "loan.mutate":
                return mutateDebt(
                    this.db,
                    command.expectedLoan,
                    command.change,
                    command.maxDate
                );

            default:
                return Promise.reject(
                    new Error(
                        "Unsupported mutation command."
                    )
                );
        }
    }
    getFinanceSnapshot(): Promise<FinanceSnapshot> {

        return readFinanceSnapshot(
            this.db
        );
    }

    getDebtSnapshot(): Promise<DebtSnapshot> {

        return readDebtSnapshot(
            this.db
        );
    }
    listCategories(): Promise<CategoryRecord[]> {

        return readCategories(
            this.db
        );
    }
}