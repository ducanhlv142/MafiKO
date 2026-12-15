import type { DashboardSnapshot } from "../../application/queries/dashboard";
import type {
    FinanceSnapshot,
    DebtSnapshot,
} from "../../application/queries/finance-snapshot";

import type { CategoryRecord } from
    "../../domain/finance/category-catalog";

export const FINANCE_STORES = [
    "accounts",
    "transactions",
    "transfers",
    "budgets",
    "loans",
    "loanPayments",
    "savingsPlans",
    "savingsMovements",
    "categories",
] as const;

export function readFinanceSnapshot(
    db: IDBDatabase
): Promise<FinanceSnapshot> {

    return new Promise((resolve, reject) => {

        const tx = db.transaction(
            [...FINANCE_STORES],
            "readonly"
        );

        const accounts =
            tx.objectStore("accounts").getAll();

        const transactions =
            tx.objectStore("transactions").getAll();

        const transfers =
            tx.objectStore("transfers").getAll();

        const budgets =
            tx.objectStore("budgets").getAll();

        const loans =
            tx.objectStore("loans").getAll();

        const loanPayments =
            tx.objectStore("loanPayments").getAll();

        const savingsPlans =
            tx.objectStore("savingsPlans").getAll();

        const savingsMovements =
            tx.objectStore("savingsMovements").getAll();

        const categories =
            tx.objectStore("categories").getAll();

        tx.oncomplete = () => {

            resolve({
                accounts: accounts.result,
                transactions: transactions.result,
                transfers: transfers.result,
                budgets: budgets.result,

                loans: loans.result,
                loanPayments: loanPayments.result,

                savingsPlans: savingsPlans.result,
                savingsMovements: savingsMovements.result,

                categories: categories.result,
            });
        };

        tx.onabort = () => {

            reject(
                tx.error ??
                new Error(
                    "Không đọc được dữ liệu tài chính."
                )
            );
        };
    });
}

export function readDebtSnapshot(
    db: IDBDatabase
): Promise<DebtSnapshot> {

    return new Promise((resolve, reject) => {

        const tx = db.transaction(
            [
                "accounts",
                "loans",
                "loanPayments",
            ],
            "readonly"
        );

        const accounts =
            tx.objectStore("accounts").getAll();

        const loans =
            tx.objectStore("loans").getAll();

        const loanPayments =
            tx.objectStore("loanPayments").getAll();

        tx.oncomplete = () => {

            resolve({
                accounts: accounts.result,
                loans: loans.result,
                loanPayments: loanPayments.result,
            });
        };

        tx.onabort = () => {

            reject(
                tx.error ??
                new Error(
                    "Không đọc được dữ liệu khoản vay."
                )
            );
        };
    });
}

export function readCategories(
    db: IDBDatabase
): Promise<CategoryRecord[]> {

    return new Promise((resolve, reject) => {

        const tx = db.transaction(
            "categories",
            "readonly"
        );

        const request = tx
            .objectStore("categories")
            .getAll();

        tx.oncomplete = () => {

            resolve(
                request.result as CategoryRecord[]
            );
        };

        tx.onabort = () => {

            reject(
                tx.error ??
                new Error(
                    "Không đọc được danh mục."
                )
            );
        };
    });
}

// Dashboard projections never consume audit history or backup metadata.
// Read all required stores in one readonly transaction for consistency.
export const DASHBOARD_STORES = [...FINANCE_STORES, "goals", "recurringRules"] as const;
export function readDashboardSnapshot(db: IDBDatabase): Promise<DashboardSnapshot> {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([...DASHBOARD_STORES], "readonly");
        const requests = DASHBOARD_STORES.map(name => tx.objectStore(name).getAll());
        tx.oncomplete = () => resolve(Object.fromEntries(DASHBOARD_STORES.map((name, i) => [name, requests[i].result])) as unknown as DashboardSnapshot);
        tx.onabort = () => reject(tx.error ?? new Error("Dashboard snapshot read failed."));
    });
}
