import { nextOccurrence } from "../domain/finance/recurring.js";
import { goalProgress } from "../domain/finance/goal.js";
import { summarizeSavings } from "../domain/finance/savings.js";
import { getSavingsMaturity } from "../domain/finance/savings-interest.js";
import { isKnownCurrency } from "../domain/finance/currency.js";
import type { CurrencyCode } from "../domain/finance/currency";
import { safeAddMinor, safeSubtractMinor } from "../domain/finance/money.js";
import { excelMoneyCell, EXCEL_V2_AMOUNT_HEADER, EXCEL_V3_AMOUNT_HEADER } from "./excel-money.js";
import type { FinanceBackup } from "./backup";
import { calculateBalance } from "../domain/finance/balance.js";
import { toMovement } from "../domain/finance/transaction.js";
import { transferMovement } from "../domain/finance/transfer.js";
import { summarizeBudget } from "../domain/finance/budget.js";
import { buildFinanceOverview } from
    "../domain/finance/finance-overview.js";
import {
    summarizeLoan,
    paymentTotal,
} from "../domain/finance/debt.js";
import { getCategoryExportLabel } from
    "../domain/finance/category-exchange.js";
import {
    estimateLoanInterest,
    getLoanMaturity,
} from "../domain/finance/loan-interest.js";

import { createCategoryCatalog } from
    "../domain/finance/category-catalog.js";

const ExcelJS = (
    globalThis as typeof globalThis & {
        ExcelJS: typeof import("exceljs");
    }
).ExcelJS;

export async function createExcelWorkbook(
    backup: FinanceBackup
): Promise<Blob> {

    const workbook = new ExcelJS.Workbook();

    workbook.creator = "MafiKO";
    workbook.created = new Date();

    const sheet = workbook.addWorksheet("Accounts");

    sheet.columns = [
        { header: "ID", key: "id", width: 40 },
        { header: "Tên tài khoản", key: "name", width: 25 },
        { header: "Loại tài khoản", key: "kind", width: 20 },
        { header: "Tiền tệ", key: "currency", width: 12 },
        { header: "Số dư đầu kỳ", key: "balance", width: 26 },
        { header: "Ngày bắt đầu", key: "date", width: 18 },
    ];

    const accountKinds = {
        cash: "Tiền mặt",
        bank: "Ngân hàng",
        e_wallet: "Ví điện tử",
        credit_card: "Thẻ tín dụng",
    };

    for (const account of backup.accounts) {
        sheet.addRow({
            id: account.id,
            name: account.name,
            kind: accountKinds[account.kind],
            currency: account.currency,
            balance: account.openingBalanceMinor,
            date: account.openingBalanceDate,
        });
    }

    sheet.getRow(1).font = {
        bold: true,
        color: { argb: "FFFFFFFF" },
    };

    sheet.getRow(1).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF1E293B" },
    };

    sheet.getColumn("balance").numFmt = "#,##0";

    sheet.views = [
        { state: "frozen", ySplit: 1 },
    ];

    sheet.autoFilter = "A1:F1";

    const accountMap = new Map(
        backup.accounts.map(a => [a.id, a])
    );

    const catalog = createCategoryCatalog(
        backup.categories
    );

    const overview =
        buildFinanceOverview(backup);

    const reportTransactions =
        overview.reportTransactions;

    const advanced = backup.transactions.some(t => t.refundOfId !== undefined || t.allocations !== undefined);
    const amountHeader = advanced ? EXCEL_V3_AMOUNT_HEADER : EXCEL_V2_AMOUNT_HEADER;
    const transactionsSheet = workbook.addWorksheet("Transactions");

    transactionsSheet.columns = [
        { header: "ID", key: "id", width: 40 },
        { header: "Ngày", key: "date", width: 16 },
        { header: "Loại", key: "kind", width: 12 },
        { header: "ID tài khoản", key: "accountId", width: 40 },
        { header: "Tài khoản", key: "account", width: 25 },
        { header: "Danh mục", key: "category", width: 22 },
        { header: amountHeader, key: "amount", width: 26 },
        { header: "Tiền tệ", key: "currency", width: 12 },
        { header: "Nội dung", key: "note", width: 40 },
        {
            header: "ID danh mục",
            key: "categoryId",
            width: 48,
        },
        ...(advanced ? [
            { header: "ID khoản chi gốc", key: "refundOfId", width: 40 },
            { header: "Phân bổ (minor units JSON)", key: "allocations", width: 45 },
        ] : []),
    ];

    for (const t of backup.transactions) {

        const account = accountMap.get(t.accountId);

        if (!account) {

            throw new Error(
                `Không tìm thấy tài khoản ${t.accountId}.`
            );
        }

        transactionsSheet.addRow({

            id: t.id,

            date: t.date,

            kind: t.kind === "income" ? "Thu" : "Chi",

            accountId: t.accountId,

            account: account.name,

            category: getCategoryExportLabel(
                catalog,
                t.kind,
                t.categoryId
            ),

            amount: t.amountMinor,

            currency: account.currency,

            note: t.note,

            categoryId: t.categoryId ?? "",
            ...(advanced ? {refundOfId:t.refundOfId ?? "", allocations:t.allocations ? JSON.stringify(t.allocations) : ""} : {}),
        });
    }

    const transfersSheet = workbook.addWorksheet("Transfers");

    transfersSheet.columns = [
        { header: "ID", key: "id", width: 40 },
        { header: "Ngày", key: "date", width: 16 },
        { header: "ID nguồn", key: "fromId", width: 40 },
        { header: "Tài khoản nguồn", key: "from", width: 25 },
        { header: "ID đích", key: "toId", width: 40 },
        { header: "Tài khoản đích", key: "to", width: 25 },
        { header: amountHeader, key: "amount", width: 26 },
        { header: "Tiền tệ", key: "currency", width: 12 },
        { header: "Nội dung", key: "note", width: 40 },
    ];

    for (const t of backup.transfers) {
        const from = accountMap.get(t.fromAccountId);
        const to = accountMap.get(t.toAccountId);

        if (!from || !to) {
            throw new Error(`Khoản chuyển ${t.id} thiếu tài khoản.`);
        }

        transfersSheet.addRow({
            id: t.id,
            date: t.date,
            fromId: t.fromAccountId,
            from: from.name,
            toId: t.toAccountId,
            to: to.name,
            amount: t.amountMinor,
            currency: t.currency,
            note: t.note,
        });
    }

    for (const ws of [transactionsSheet, transfersSheet]) {
        ws.getRow(1).font = {
            bold: true,
            color: { argb: "FFFFFFFF" },
        };

        ws.getRow(1).fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FF1E293B" },
        };

        ws.getColumn("amount").numFmt = "#,##0";

        ws.views = [
            { state: "frozen", ySplit: 1 },
        ];

        ws.autoFilter =
            ws === transactionsSheet
                ? "A1:J1"
                : "A1:I1";
    }

    const overviewSheet = workbook.addWorksheet("Overview");

    overviewSheet.columns = [
        { header: "Tài khoản", key: "account", width: 28 },
        { header: "Loại tài khoản", key: "kind", width: 22 },
        { header: "Tiền tệ", key: "currency", width: 12 },
        { header: "Số dư / Dư nợ", key: "balance", width: 24 },
        { header: "Giá trị ròng", key: "net", width: 24 },
    ];

    for (const position of overview.positions) {

        const name =
            position.kind === "loan"
                ? position.record.counterparty
                : position.record.name;

        const label =
            position.kind === "account"
                ? accountKinds[position.record.kind]
                : position.kind === "loan"
                    ? position.record.direction === "borrowed"
                        ? "Nợ phải trả"
                        : "Khoản phải thu"
                    : position.record.kind === "fixed"
                        ? "Tiền gửi có kỳ hạn"
                        : "Tiết kiệm linh hoạt";

        overviewSheet.addRow({

            account: name,

            kind: label,

            currency: position.currency,

            balance: position.balanceMinor,

            net: position.netMinor,
        });
    }

    overviewSheet.addRow([]);

    for (const total of overview.currencyTotals) {

        const row = overviewSheet.addRow({

            account: "TỔNG GIÁ TRỊ RÒNG",

            currency: total.currency,

            net: total.netWorthMinor,
        });

        row.font = {
            bold: true,
        };
    }

    overviewSheet.getColumn("balance").numFmt = "#,##0";
    overviewSheet.getColumn("net").numFmt = "#,##0";

    const monthlySheet = workbook.addWorksheet("Monthly Report");

    monthlySheet.columns = [
        { header: "Tháng", key: "month", width: 16 },
        { header: "Tiền tệ", key: "currency", width: 14 },
        { header: "Tổng thu", key: "income", width: 22 },
        { header: "Tổng chi", key: "expense", width: 22 },
        { header: "Chênh lệch", key: "net", width: 22 },
    ];

    interface MonthlyTotal {
        month: string;
        currency: CurrencyCode;
        income: number;
        expense: number;
    }

    const monthlyTotals = new Map<string, MonthlyTotal>();

    for (const t of reportTransactions) {
        const account = accountMap.get(t.accountId)!;
        const month = t.date.slice(0, 7);
        const key = `${month}-${account.currency}`;

        let summary = monthlyTotals.get(key);

        if (!summary) {
            summary = {
                month,
                currency: account.currency,
                income: 0,
                expense: 0,
            };

            monthlyTotals.set(key, summary);
        }

        if (t.kind === "income") {
            summary.income = safeAddMinor(summary.income, t.amountMinor);
        } else {
            summary.expense = safeAddMinor(summary.expense, t.amountMinor);
        }
    }

    const sortedMonths = [...monthlyTotals.values()].sort(
        (a, b) =>
            a.month.localeCompare(b.month) ||
            a.currency.localeCompare(b.currency)
    );

    for (const summary of sortedMonths) {
        monthlySheet.addRow({
            ...summary,
            net: safeSubtractMinor(summary.income, summary.expense),
        });
    }

    for (const key of ["income", "expense", "net"]) {
        monthlySheet.getColumn(key).numFmt = "#,##0";
    }

    monthlySheet.autoFilter = "A1:E1";

    for (const ws of [overviewSheet, monthlySheet]) {
        ws.getRow(1).font = {
            bold: true,
            color: { argb: "FFFFFFFF" },
        };

        ws.getRow(1).fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FF1E293B" },
        };

        ws.views = [
            { state: "frozen", ySplit: 1 },
        ];
    }

    const categoriesSheet = workbook.addWorksheet("Categories");

    categoriesSheet.columns = [
        { header: "Tháng", key: "month", width: 16 },
        { header: "Loại", key: "kind", width: 12 },
        { header: "Danh mục", key: "category", width: 25 },
        { header: "Tiền tệ", key: "currency", width: 14 },
        { header: "Số giao dịch", key: "count", width: 18 },
        { header: "Tổng số tiền", key: "amount", width: 24 },
        {
            header: "ID danh mục",
            key: "categoryId",
            width: 48,
        },
    ];

    interface CategoryTotal {
        month: string;
        kind: string;
        category: string;
        categoryId: string;
        currency: CurrencyCode;
        count: number;
        amount: number;
    }

    const categoryTotals = new Map<string, CategoryTotal>();

    for (const t of reportTransactions) {
        const account = accountMap.get(t.accountId)!;

        const month = t.date.slice(0, 7);

        const category =
            getCategoryExportLabel(
                catalog,
                t.kind,
                t.categoryId
            );

        const key = JSON.stringify([
            month,
            t.kind,
            t.categoryId ?? "",
            account.currency,
        ]);

        let summary = categoryTotals.get(key);

        if (!summary) {
            summary = {
                month,
                kind: t.kind === "income" ? "Thu" : "Chi",
                category,
                categoryId: t.categoryId ?? "",
                currency: account.currency,
                count: 0,
                amount: 0,
            };

            categoryTotals.set(key, summary);
        }

        summary.count++;
        summary.amount = safeAddMinor(summary.amount, t.amountMinor);
    }

    const sortedCategories = [...categoryTotals.values()].sort(
        (a, b) =>
            a.month.localeCompare(b.month) ||
            a.currency.localeCompare(b.currency) ||
            a.kind.localeCompare(b.kind) ||
            b.amount - a.amount
    );

    for (const summary of sortedCategories) {
        categoriesSheet.addRow(summary);
    }

    categoriesSheet.getColumn("amount").numFmt = "#,##0";
    categoriesSheet.autoFilter = "A1:G1";

    const budgetsSheet = workbook.addWorksheet("Budgets");

    budgetsSheet.columns = [
        { header: "ID", key: "id", width: 38 },
        { header: "Tháng", key: "month", width: 16 },
        { header: "Tiền tệ", key: "currency", width: 14 },
        { header: "Danh mục", key: "category", width: 25 },
        { header: "Hạn mức", key: "limit", width: 22 },
        { header: "Đã sử dụng", key: "spent", width: 22 },
        { header: "Còn lại", key: "remaining", width: 22 },
        { header: "Sử dụng (%)", key: "usage", width: 18 },
        { header: "Trạng thái", key: "status", width: 25 },
        {
            header: "ID danh mục",
            key: "categoryId",
            width: 48,
        },
    ];

    const budgetStatusLabels = {
        normal: "Trong hạn mức",
        warning: "Sắp vượt",
        reached: "Hết ngân sách",
        exceeded: "Vượt ngân sách",
    };

    const budgetStatusColors = {
        normal: "FF15803D",
        warning: "FFB45309",
        reached: "FFDC2626",
        exceeded: "FFDC2626",
    };

    const sortedBudgets = [...backup.budgets].sort(
        (a, b) =>
            a.month.localeCompare(b.month) ||
            a.currency.localeCompare(b.currency) ||
            a.categoryId.localeCompare(b.categoryId)
    );

    for (const budget of sortedBudgets) {
        const summary = summarizeBudget(
            budget,
            backup.accounts,
            reportTransactions,
            backup.categories
        );

        const row = budgetsSheet.addRow({
            id: budget.id,
            month: budget.month,
            currency: budget.currency,
            category: catalog.get(
                budget.categoryId,
                "expense"
            ).name,
            categoryId: budget.categoryId,
            limit: budget.limitMinor,
            spent: summary.spentMinor,
            remaining: summary.remainingMinor,
            usage: summary.usagePercent / 100,
            status: budgetStatusLabels[summary.status],
        });

        row.getCell("status").font = {
            bold: true,
            color: {
                argb: budgetStatusColors[summary.status],
            },
        };
    }

    budgetsSheet.getColumn("usage").numFmt = "0.0%";

    budgetsSheet.autoFilter = "A1:J1";

    const reportDate = new Date(backup.exportedAt);

    const reportDay =
        `${reportDate.getFullYear()}-` +
        `${String(reportDate.getMonth() + 1).padStart(2, "0")}-` +
        `${String(reportDate.getDate()).padStart(2, "0")}`;

    const loansSheet = workbook.addWorksheet("Loans");

    loansSheet.columns = [
        { header: "ID", key: "id", width: 40 },
        { header: "Loại", key: "direction", width: 18 },
        { header: "Đối tác", key: "counterparty", width: 28 },
        { header: "ID tài khoản", key: "accountId", width: 40 },
        { header: "Tài khoản", key: "account", width: 25 },
        { header: "Tiền tệ", key: "currency", width: 12 },
        { header: "Ngày bắt đầu", key: "startDate", width: 18 },
        { header: "Ngày đáo hạn", key: "dueDate", width: 18 },
        { header: "Tiền gốc", key: "principal", width: 20 },
        { header: "Gốc đã thanh toán", key: "principalPaid", width: 22 },
        { header: "Gốc còn lại", key: "remaining", width: 22 },
        { header: "Lãi suất năm", key: "rate", width: 18 },
        { header: "Tiến độ trả gốc", key: "progress", width: 22 },
        { header: "Lãi đã thanh toán", key: "interestPaid", width: 24 },
        { header: "Phí đã thanh toán", key: "feePaid", width: 24 },
        { header: "Tổng thanh toán", key: "totalPaid", width: 22 },
        { header: "Ngày ước tính", key: "asOf", width: 18 },
        { header: "Lãi ước tính", key: "estimatedInterest", width: 22 },
        { header: "Lãi còn lại ước tính", key: "unpaidInterest", width: 26 },
        { header: "Trạng thái", key: "status", width: 30 },
        { header: "Ghi chú", key: "note", width: 40 },
    ];

    const maturityColors = {
        notStarted: "FF64748B",
        settled: "FF15803D",
        noDueDate: "FF64748B",
        active: "FF15803D",
        dueSoon: "FFB45309",
        dueToday: "FFDC2626",
        overdue: "FFDC2626",
    };

    const sortedLoans = [...backup.loans].sort(
        (a, b) =>
            a.currency.localeCompare(b.currency) ||
            a.direction.localeCompare(b.direction) ||
            b.startDate.localeCompare(a.startDate)
    );

    for (const loan of sortedLoans) {
        const account = accountMap.get(loan.accountId);

        if (!account) {
            throw new Error(
                `Khoản vay ${loan.id} thiếu tài khoản.`
            );
        }

        const summary = summarizeLoan(
            loan,
            backup.loanPayments
        );

        const interest = estimateLoanInterest(
            loan,
            backup.loanPayments,
            reportDay
        );

        const maturity = getLoanMaturity(
            loan,
            backup.loanPayments,
            reportDay
        );

        const row = loansSheet.addRow({
            id: loan.id,

            direction:
                loan.direction === "borrowed"
                    ? "Vay"
                    : "Cho vay",

            counterparty: loan.counterparty,

            accountId: loan.accountId,
            account: account.name,
            currency: loan.currency,

            startDate: loan.startDate,
            dueDate: loan.dueDate ?? "",

            principal: loan.principalMinor,
            principalPaid: summary.principalPaidMinor,
            remaining: summary.remainingPrincipalMinor,

            rate: loan.annualRateBps / 10000,

            progress:
                summary.principalPaidMinor /
                loan.principalMinor,

            interestPaid: summary.interestPaidMinor,
            feePaid: summary.feePaidMinor,
            totalPaid: summary.totalPaidMinor,

            asOf: reportDay,

            estimatedInterest:
                interest.estimatedInterestMinor,

            unpaidInterest:
                interest.estimatedUnpaidInterestMinor,

            status: maturity.label,

            note: loan.note,
        });

        row.getCell("status").font = {
            bold: true,
            color: {
                argb: maturityColors[maturity.status],
            },
        };

        row.getCell("direction").font = {
            bold: true,
            color: {
                argb: loan.direction === "borrowed"
                    ? "FFDC2626"
                    : "FF15803D",
            },
        };
    }

    loansSheet.getColumn("rate").numFmt = "0.00%";

    loansSheet.getColumn("progress").numFmt = "0.0%";

    loansSheet.autoFilter = "A1:U1";

    const paymentsSheet =
        workbook.addWorksheet("Loan Payments");

    paymentsSheet.columns = [
        { header: "ID", key: "id", width: 40 },
        { header: "Loan ID", key: "loanId", width: 40 },
        { header: "Loại", key: "direction", width: 20 },
        { header: "Đối tác", key: "counterparty", width: 28 },
        { header: "ID tài khoản", key: "accountId", width: 40 },
        { header: "Tài khoản", key: "account", width: 25 },
        { header: "Tiền tệ", key: "currency", width: 12 },
        { header: "Ngày thanh toán", key: "date", width: 18 },
        { header: "Tiền gốc", key: "principal", width: 20 },
        { header: "Tiền lãi", key: "interest", width: 20 },
        { header: "Tiền phí", key: "fee", width: 20 },
        { header: "Tổng thanh toán", key: "totalPaid", width: 24 },
        { header: "Ghi chú", key: "note", width: 40 },
    ];

    const debtLoanMap = new Map(
        backup.loans.map(loan => [loan.id, loan])
    );

    const sortedPayments =
        [...backup.loanPayments].sort(
            (a, b) =>
                b.date.localeCompare(a.date) ||
                a.loanId.localeCompare(b.loanId) ||
                a.id.localeCompare(b.id)
        );

    for (const payment of sortedPayments) {
        const loan = debtLoanMap.get(payment.loanId);

        const account = accountMap.get(payment.accountId);

        if (!loan || !account) {
            throw new Error(
                `Thanh toán ${payment.id} thiếu dữ liệu liên kết.`
            );
        }

        const row = paymentsSheet.addRow({
            id: payment.id,

            loanId: payment.loanId,

            direction:
                loan.direction === "borrowed"
                    ? "Trả nợ"
                    : "Thu hồi nợ",

            counterparty: loan.counterparty,

            accountId: payment.accountId,
            account: account.name,
            currency: loan.currency,

            date: payment.date,

            principal: payment.principalMinor,
            interest: payment.interestMinor,
            fee: payment.feeMinor,

            totalPaid: paymentTotal(payment),

            note: payment.note,
        });

        row.getCell("direction").font = {
            bold: true,
            color: {
                argb: loan.direction === "borrowed"
                    ? "FFDC2626"
                    : "FF15803D",
            },
        };
    }

    paymentsSheet.autoFilter = "A1:M1";

    const savingsSheet = workbook.addWorksheet("Savings");
    savingsSheet.columns = [
        { header: "ID", key: "id", width: 40 },
        { header: "Tên sổ", key: "name", width: 28 },
        { header: "Loại", key: "kind", width: 15 },
        { header: "Tài khoản", key: "account", width: 30 },
        { header: "Tiền tệ", key: "currency", width: 12 },
        { header: "Gốc ban đầu", key: "principal", width: 23 },
        { header: "Gửi thêm", key: "deposited", width: 23 },
        { header: "Đã rút", key: "withdrawn", width: 23 },
        { header: "Lãi nhận", key: "interestCash", width: 23 },
        { header: "Lãi nhập gốc", key: "interestCapitalized", width: 23 },
        { header: "Số dư sổ", key: "balance", width: 23 },
        { header: "Lãi suất năm", key: "rate", width: 17 },
        { header: "Phương thức", key: "method", width: 21 },
        { header: "Ngày mở", key: "start", width: 16 },
        { header: "Đáo hạn", key: "maturity", width: 16 },
        { header: "Trạng thái", key: "status", width: 18 },
        { header: "Tái tục từ ID", key: "renewed", width: 40 },
        { header: "Ghi chú", key: "note", width: 35 },
    ];
    const exportDate = backup.exportedAt.slice(0, 10);
    const savingsMap = new Map(backup.savingsPlans.map(p => [p.id, p]));
    for (const plan of backup.savingsPlans) {
        const summary = summarizeSavings(plan, backup.savingsMovements);
        savingsSheet.addRow({
            id: plan.id, name: plan.name, kind: plan.kind,
            account: accountMap.get(plan.accountId)?.name ?? plan.accountId, currency: plan.currency,
            principal: plan.initialMinor, deposited: summary.depositedMinor, withdrawn: summary.withdrawnMinor,
            interestCash: summary.interestCashMinor, interestCapitalized: summary.interestCapitalizedMinor,
            balance: summary.balanceMinor, rate: plan.annualRateBps / 10000, method: plan.interestMethod,
            start: plan.startDate, maturity: plan.maturityDate ?? "", status: getSavingsMaturity(plan, backup.savingsMovements, exportDate).status,
            renewed: plan.renewedFromId ?? "", note: plan.note,
        });
    }
    savingsSheet.getColumn("rate").numFmt = "0.00%";
    savingsSheet.autoFilter = "A1:R1";
    const savingsMovementsSheet = workbook.addWorksheet("Savings Movements");
    savingsMovementsSheet.columns = [
        { header: "ID", key: "id", width: 40 }, { header: "ID sổ", key: "savingsId", width: 40 },
        { header: "Tên sổ", key: "name", width: 28 }, { header: "Ngày", key: "date", width: 16 },
        { header: "Loại", key: "kind", width: 24 }, { header: "Tài khoản", key: "account", width: 30 },
        { header: "Tiền tệ", key: "currency", width: 12 }, { header: "Số tiền", key: "amount", width: 23 },
        { header: "Ghi chú", key: "note", width: 35 },
    ];
    for (const movement of backup.savingsMovements) {
        const plan = savingsMap.get(movement.savingsId);
        if (!plan) throw new Error("Thiếu sổ tiết kiệm.");
        savingsMovementsSheet.addRow({ id: movement.id, savingsId: plan.id, name: plan.name, date: movement.date,
            kind: movement.kind, account: accountMap.get(movement.accountId)?.name ?? movement.accountId,
            currency: plan.currency, amount: movement.amountMinor, note: movement.note });
    }
    savingsMovementsSheet.autoFilter = "A1:I1";

    const goalsSheet = workbook.addWorksheet("Goals");
    goalsSheet.columns = [
        { header: "ID", key: "id", width: 40 }, { header: "Mục tiêu", key: "name", width: 28 },
        { header: "Tiền tệ", key: "currency", width: 12 }, { header: "Số tiền mục tiêu", key: "target", width: 23 },
        { header: "Đã tích lũy", key: "saved", width: 23 }, { header: "Còn thiếu", key: "remaining", width: 23 },
        { header: "Tiến độ", key: "progress", width: 16 }, { header: "Hạn", key: "deadline", width: 16 },
        { header: "Trạng thái", key: "status", width: 18 }, { header: "Nguồn", key: "source", width: 16 },
        { header: "ID nguồn", key: "sourceId", width: 40 }, { header: "Ghi chú", key: "note", width: 35 },
    ];
    for (const goal of backup.goals) {
        const progress = goalProgress(goal, overview, exportDate);
        goalsSheet.addRow({ id: goal.id, name: goal.name, currency: goal.currency, target: goal.targetMinor,
            saved: progress.savedMinor, remaining: progress.remainingMinor, progress: progress.percent / 100,
            deadline: goal.deadline ?? "", status: progress.status, source: goal.sourceKind, sourceId: goal.sourceId ?? "", note: goal.note });
    }
    goalsSheet.getColumn("progress").numFmt = "0.0%";
    goalsSheet.autoFilter = "A1:L1";
    const recurringSheet = workbook.addWorksheet("Recurring");
    recurringSheet.columns = [
        {header:"ID",key:"id",width:40},{header:"Tên lịch",key:"name",width:30},
        {header:"Tài khoản",key:"account",width:30},{header:"Loại",key:"kind",width:14},
        {header:"Tiền tệ",key:"currency",width:12},{header:"Số tiền",key:"amount",width:23},
        {header:"Chu kỳ",key:"frequency",width:15},{header:"Bắt đầu",key:"start",width:16},
        {header:"Kết thúc",key:"end",width:16},{header:"Kỳ tiếp theo",key:"next",width:16},
        {header:"Đã xử lý",key:"cursor",width:15},{header:"Trạng thái",key:"status",width:18},
        {header:"ID danh mục",key:"categoryId",width:36},{header:"Ghi chú",key:"note",width:35},
    ];
    for (const rule of backup.recurringRules) {
        const next = nextOccurrence(rule);
        recurringSheet.addRow({id:rule.id,name:rule.name,account:accountMap.get(rule.accountId)?.name ?? rule.accountId,
            kind:rule.kind,currency:rule.currency,amount:rule.amountMinor,frequency:rule.frequency,start:rule.startDate,end:rule.endDate ?? "",
            next:next ?? "",cursor:rule.cursor,status:!next?"completed":rule.paused?"paused":next<=exportDate?"due":"upcoming",
            categoryId:rule.categoryId ?? "",note:rule.note});
    }
    recurringSheet.autoFilter = "A1:N1";
    if (advanced) {
        const adjustments = workbook.addWorksheet("Adjustments");
        adjustments.columns = [
            {header:"ID giao dịch",key:"id",width:40},{header:"ID khoản chi gốc",key:"original",width:40},
            {header:"Ngày",key:"date",width:16},{header:"Loại",key:"kind",width:16},
            {header:"Danh mục",key:"category",width:25},{header:"Tiền tệ",key:"currency",width:12},
            {header:"Số tiền",key:"amount",width:23},
        ];
        for(const t of backup.transactions) {
            if(!t.refundOfId && !t.allocations) continue;
            for(const part of t.allocations ?? [{categoryId:t.categoryId,amountMinor:t.amountMinor}]) {
                adjustments.addRow({id:t.id, original:t.refundOfId ?? "",date:t.date,kind:t.refundOfId?"Hoàn tiền":"Phân bổ",
                    category:getCategoryExportLabel(catalog,t.kind,part.categoryId),currency:accountMap.get(t.accountId)!.currency,
                    amount:part.amountMinor});
            }
        }
    }
    const monetaryKeys = new Set([
        "balance", "net", "amount", "income", "expense",
        "limit", "spent", "remaining", "principal", "principalPaid",
        "interest", "interestPaid", "fee", "feePaid", "totalPaid",
        "estimatedInterest", "unpaidInterest", "deposited", "withdrawn", "interestCash", "interestCapitalized", "target", "saved",
    ]);
    const exactTextSheets = new Set(["Accounts", "Transactions", "Transfers"]);

    for (const ws of workbook.worksheets) {
        const header = ws.getRow(1);

        header.fill = {
            type: "pattern",
            pattern: "none",
        };

        header.height = 26;

        for (let col = 1; col <= ws.columns.length; col++) {
            const cell = header.getCell(col);

            cell.font = {
                name: "Calibri",
                bold: true,
                color: { argb: "FFFFFFFF" },
            };

            cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FF1E293B" },
            };

            cell.alignment = {
                vertical: "middle",
                horizontal: "left",
            };
        }

        ws.views = [
            {
                state: "frozen",
                ySplit: 1,
                showGridLines: false,
            },
        ];

        ws.eachRow((row, rowNumber) => {
            if (rowNumber === 1) return;

            row.height = 21;

            row.eachCell(cell => {
                cell.alignment = {
                    vertical: "middle",
                };

                if (rowNumber % 2 === 0) {
                    cell.fill = {
                        type: "pattern",
                        pattern: "solid",
                        fgColor: { argb: "FFF1F5F9" },
                    };
                }
            });
        });

        // Monetary values above are still integer minor units. Convert once at
        // the workbook boundary, using each row's currency rather than a
        // column-wide number format (currencies can differ between rows).
        const moneyColumns = ws.columns.flatMap((column, index) =>
            monetaryKeys.has(column.key ?? "") ? [index + 1] : []
        );
        if (moneyColumns.length > 0) {
            const currencyColumn = ws.columns.findIndex(column => column.key === "currency") + 1;
            if (!currencyColumn) throw new Error("Thiếu cột tiền tệ trong " + ws.name);
            ws.eachRow((row, rowNumber) => {
                if (rowNumber === 1) return;
                for (const index of moneyColumns) {
                    const cell = row.getCell(index);
                    const value = cell.value;
                    if (value === null || value === undefined || value === "") continue;
                    const currency = row.getCell(currencyColumn).value;
                    if (typeof value !== "number" || !isKnownCurrency(currency)) {
                        throw new Error("Dữ liệu tiền không hợp lệ trong " + ws.name);
                    }
                    const converted = excelMoneyCell(value, currency, exactTextSheets.has(ws.name));
                    cell.value = converted.value;
                    cell.numFmt = converted.numFmt;
                }
            });
        }
    }

    overviewSheet.properties.tabColor = {
        argb: "FF2563EB",
    };

    transactionsSheet.properties.tabColor = {
        argb: "FF16A34A",
    };

    transfersSheet.properties.tabColor = {
        argb: "FFF59E0B",
    };

    monthlySheet.properties.tabColor = {
        argb: "FF7C3AED",
    };

    categoriesSheet.properties.tabColor = {
        argb: "FF0891B2",
    };

    budgetsSheet.properties.tabColor = {
        argb: "FFDB2777",
    };

    loansSheet.properties.tabColor = {
        argb: "FFDC2626",
    };

    paymentsSheet.properties.tabColor = {
        argb: "FF0D9488",
    };

    const buffer = await workbook.xlsx.writeBuffer();
    const bytes = new Uint8Array(buffer);

    return new Blob([bytes.buffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
}