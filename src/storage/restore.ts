import { assertTransactionCategories, assertTransactionRelationships } from "../domain/finance/transaction-adjustments.js";
import { assertRecurringRules } from "../domain/finance/recurring.js";
import { assertGoals } from "../domain/finance/goal.js";
import type { FinanceSnapshot } from "../application/queries/finance-snapshot";
import { assertValidHistory } from "./record-history.js";
import { sameRecordSet } from "../domain/finance/record-metadata.js";
import type { FinanceBackup } from "./backup";
import { migrateBackup } from "./backup-migration.js";
import type { BackupVersion, CurrentBackupCandidate } from "./backup-migration";
import { isValidBudget } from "../domain/finance/budget.js";
import {
    BACKUP_STORES,
    BACKUP_FORMAT_VERSION,
} from "./backup.js";

import {
    createCategoryCatalog,
    assertCategoryReference,
} from "../domain/finance/category-catalog.js";

import type {
    SavingsPlan,
    SavingsMovement,
} from "../domain/finance/savings";

import {
    isValidSavingsPlan,
    isValidSavingsMovement,
    summarizeSavings,
} from "../domain/finance/savings.js";

import type {
    Loan,
    LoanPayment,
} from "../domain/finance/debt";

import {
    isValidLoan,
    isValidLoanPayment,
    summarizeLoan,
} from "../domain/finance/debt.js";
import { isValidAccount } from
    "../domain/finance/account.js";

import { isValidTransaction } from
    "../domain/finance/transaction.js";

import { isValidTransfer } from
    "../domain/finance/transfer.js";

import { DomainError } from
    "../domain/finance/errors.js";

function checkIds(rows: unknown[], label: string) {
    const seen = new Set<string>();

    for (const row of rows) {
        if (!row || typeof row !== "object" || !("id" in row) ||
            typeof row.id !== "string" || !row.id.trim() || seen.has(row.id)) {
            throw new Error(`${label}: thiếu ID hoặc trùng ID.`);
        }
        seen.add(row.id);
    }
}

// Validate every record and financial reference after envelope migration.
function validateCurrentBackup(data: CurrentBackupCandidate): FinanceBackup {
    const catalog = createCategoryCatalog(data.categories as FinanceBackup["categories"]);

    if (
        !Array.isArray(data.savingsPlans) ||
        !Array.isArray(data.savingsMovements)
    ) {
        throw new Error(
            "Danh sách tiết kiệm không hợp lệ."
        );
    }

    checkIds(
        data.savingsPlans,
        "Sổ tiết kiệm"
    );

    checkIds(
        data.savingsMovements,
        "Biến động tiết kiệm"
    );

    if (
        !Array.isArray(data.loans) ||
        !Array.isArray(data.loanPayments)
    ) {
        throw new Error(
            "Danh sách khoản vay hoặc thanh toán không hợp lệ."
        );
    }

    checkIds(data.loans, "Khoản vay");
    checkIds(data.loanPayments, "Thanh toán khoản vay");

    if (!Array.isArray(data.budgets)) {
        throw new Error("Danh sách ngân sách không hợp lệ.");
    }

    checkIds(data.budgets, "Ngân sách");

    for (const budget of data.budgets) {

        if (!isValidBudget(budget)) {

            throw new DomainError(
                "INVALID_BUDGET"
            );
        }

        assertCategoryReference(
            catalog,
            budget.categoryId,
            "expense",
            true
        );
    }

    checkIds(data.accounts, "Tài khoản");
    checkIds(data.transactions, "Thu/chi");
    checkIds(data.transfers, "Chuyển tiền");

    const accounts = new Map<
        string,
        {
            currency: string;
            start: string;
            kind: FinanceBackup["accounts"][number]["kind"];
        }
    >();

    for (const account of data.accounts) {

        if (!isValidAccount(account)) {
            throw new DomainError("INVALID_ACCOUNT");
        }

        accounts.set(account.id, {
            currency: account.currency,
            start: account.openingBalanceDate,
            kind: account.kind,
        });
    }

    for (const entry of data.transactions) {

        if (!isValidTransaction(entry)) {
            throw new DomainError(
                "INVALID_TRANSACTION"
            );
        }

        assertTransactionCategories(entry, catalog, true);

        const account = accounts.get(
            entry.accountId
        );

        if (!account) {
            throw new DomainError(
                "ACCOUNT_NOT_FOUND"
            );
        }

        if (entry.date < account.start) {
            throw new DomainError("INVALID_DATE");
        }
    }

    assertTransactionRelationships(data.transactions as FinanceBackup["transactions"]);
    for (const transfer of data.transfers) {

        if (!isValidTransfer(transfer)) {
            throw new DomainError(
                "INVALID_TRANSFER"
            );
        }

        const from = accounts.get(
            transfer.fromAccountId
        );

        const to = accounts.get(
            transfer.toAccountId
        );

        if (!from || !to) {
            throw new DomainError(
                "ACCOUNT_NOT_FOUND"
            );
        }

        if (
            from.currency !== transfer.currency ||
            to.currency !== transfer.currency
        ) {
            throw new DomainError(
                "CURRENCY_MISMATCH"
            );
        }

        if (
            transfer.date < from.start ||
            transfer.date < to.start
        ) {
            throw new DomainError("INVALID_DATE");
        }
    }

    const loans = new Map<string, Loan>();

    for (const loan of data.loans) {
        if (!isValidLoan(loan)) {
            throw new Error(
                "Bản sao chứa khoản vay không hợp lệ."
            );
        }

        const account = accounts.get(loan.accountId);

        if (
            !account ||
            account.currency !== loan.currency ||
            loan.startDate < account.start
        ) {
            throw new Error(
                `Khoản vay ${loan.id} có tài khoản không hợp lệ.`
            );
        }

        loans.set(loan.id, loan);
    }

    const paymentsByLoan =
        new Map<string, LoanPayment[]>();

    for (const payment of data.loanPayments) {
        if (!isValidLoanPayment(payment)) {
            throw new Error(
                "Bản sao chứa khoản thanh toán không hợp lệ."
            );
        }

        const loan = loans.get(payment.loanId);
        const account = accounts.get(payment.accountId);

        if (
            !loan ||
            !account ||
            account.currency !== loan.currency ||
            payment.date < loan.startDate ||
            payment.date < account.start
        ) {
            throw new Error(
                `Khoản thanh toán ${payment.id} không hợp lệ.`
            );
        }

        const payments =
            paymentsByLoan.get(loan.id) ?? [];

        payments.push(payment);

        paymentsByLoan.set(loan.id, payments);
    }

    for (const loan of loans.values()) {
        summarizeLoan(
            loan,
            paymentsByLoan.get(loan.id) ?? []
        );
    }

    const savingsPlans =
        new Map<string, SavingsPlan>();

    for (const plan of data.savingsPlans) {

        if (!isValidSavingsPlan(plan)) {
            throw new Error(
                "Bản sao chứa sổ tiết kiệm không hợp lệ."
            );
        }

        const account = accounts.get(
            plan.accountId
        );

        if (
            !account ||
            account.currency !== plan.currency ||
            account.kind === "credit_card" ||
            plan.startDate < account.start
        ) {
            throw new Error(
                `Sổ tiết kiệm ${plan.id} có tài khoản không hợp lệ.`
            );
        }

        savingsPlans.set(plan.id, plan);
    }

    const movementsBySavings =
        new Map<string, SavingsMovement[]>();

    for (const movement of data.savingsMovements) {

        if (!isValidSavingsMovement(movement)) {
            throw new Error(
                "Bản sao chứa biến động tiết kiệm không hợp lệ."
            );
        }

        const plan = savingsPlans.get(
            movement.savingsId
        );

        const account = accounts.get(
            movement.accountId
        );

        if (
            !plan ||
            !account ||
            account.currency !== plan.currency ||
            account.kind === "credit_card" ||
            movement.date < plan.startDate ||
            movement.date < account.start
        ) {
            throw new Error(
                `Biến động tiết kiệm ${movement.id} không hợp lệ.`
            );
        }

        const history =
            movementsBySavings.get(plan.id) ?? [];

        history.push(movement);

        movementsBySavings.set(
            plan.id,
            history
        );
    }

    for (const plan of savingsPlans.values()) {

        summarizeSavings(
            plan,
            movementsBySavings.get(plan.id) ?? []
        );
    }

    const renewed = new Set<string>();
    for (const plan of savingsPlans.values()) {
        if (plan.renewedFromId === undefined) continue;
        const previous = savingsPlans.get(plan.renewedFromId);
        if (!previous || previous.kind !== "fixed" || !previous.maturityDate ||
            previous.currency !== plan.currency || plan.startDate < previous.maturityDate ||
            plan.startDate <= previous.startDate || renewed.has(previous.id) ||
            summarizeSavings(previous, (movementsBySavings.get(previous.id) ?? []).filter(m => m.date <= plan.startDate)).status !== "closed") {
            throw new DomainError("INVALID_SAVINGS", "Liên kết tái tục không hợp lệ.");
        }
        renewed.add(previous.id);
    }
    assertGoals(data.goals, data.accounts as FinanceSnapshot["accounts"], data.savingsPlans as FinanceSnapshot["savingsPlans"]);
    assertRecurringRules(data.recurringRules, data.accounts as FinanceSnapshot["accounts"], data.categories as FinanceSnapshot["categories"]);
    assertValidHistory(data.recordHistory);
    return data as FinanceBackup;
}

export function parseBackupWithMetadata(text: string): {
    backup: FinanceBackup;
    sourceVersion: BackupVersion;
} {
    let raw: unknown;
    try {
        raw = JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch {
        throw new DomainError("INVALID_BACKUP", "File JSON không hợp lệ.");
    }
    const { data, sourceVersion } = migrateBackup(raw);
    return { backup: validateCurrentBackup(data), sourceVersion };
}

export function parseBackup(text: string): FinanceBackup {
    return parseBackupWithMetadata(text).backup;
}

export async function restoreBackup(
    db: IDBDatabase,
    backup: FinanceBackup,
    expected?: FinanceBackup
): Promise<void> {
    // Freeze and revalidate even if the caller bypassed parseBackup.
    const input = structuredClone(backup);
    if (input.formatVersion !== BACKUP_FORMAT_VERSION) {
        throw new DomainError("INVALID_BACKUP", "Hãy migrate bản sao trước khi khôi phục.");
    }
    const validated = validateCurrentBackup(migrateBackup(input).data);
    const expectedSnapshot = expected === undefined ? undefined : structuredClone(expected);

    return new Promise((resolve, reject) => {
        const tx = db.transaction([...BACKUP_STORES], "readwrite");
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Khôi phục đã bị hủy."));

        function replaceAll(): void {
            for (const name of BACKUP_STORES) {
                const store = tx.objectStore(name);
                store.clear();
                for (const record of validated[name]) store.add(record);
            }
        }

        function fail(error: unknown): void {
            failure = error;
            tx.abort();
        }

        try {
            if (expectedSnapshot === undefined) {
                replaceAll();
                return;
            }

            // Compare and replace in the same atomic transaction.
            const requests = BACKUP_STORES.map(name => tx.objectStore(name).getAll());
            requests[requests.length - 1].onsuccess = () => {
                try {
                    for (const [index, name] of BACKUP_STORES.entries()) {
                        if (!sameRecordSet(requests[index].result, expectedSnapshot[name])) {
                            throw new DomainError("RECORD_CONFLICT", "Sổ đã thay đổi sau khi xem trước. Hãy chọn lại file sao lưu.");
                        }
                    }
                    replaceAll();
                } catch (error) {
                    fail(error);
                }
            };
        } catch (error) {
            fail(error);
        }
    });
}
