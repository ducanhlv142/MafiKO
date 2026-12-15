import { isValidTransaction } from "../domain/finance/transaction.js";
import type { Row } from "exceljs";
import type { FinanceBackup } from "./backup";
import type { ImportRow } from "./import-csv";
import type { Transaction } from "../domain/finance/transaction";
import type { Transfer } from "../domain/finance/transfer";
import { createCategoryCatalog } from
    "../domain/finance/category-catalog.js";

import { resolveImportedCategory } from
    "../domain/finance/category-exchange.js";
import { parseBackup } from "./restore.js";
import { analyzeImportIdentity } from "./csv-identity.js";
import { parseExcelAmount, readExcelAmountVersion } from "./excel-money.js";

const ExcelJS = (
    globalThis as typeof globalThis & {
        ExcelJS: typeof import("exceljs");
    }
).ExcelJS;

export type ExcelImportRow = ImportRow & {
    location: string;
};

function text(row: Row, col: number): string {
    const value = row.getCell(col).value;

    if (value === null || value === undefined) return "";

    if (typeof value !== "string") {
        throw new Error(`Cột ${col} phải là văn bản.`);
    }

    return value;
}

export async function prepareExcelImport(
    buffer: ArrayBuffer,
    backup: FinanceBackup
) {
    const workbook = new ExcelJS.Workbook();

    await workbook.xlsx.load(buffer);

    const transactionsSheet =
        workbook.getWorksheet("Transactions");

    const transfersSheet =
        workbook.getWorksheet("Transfers");

    if (!transactionsSheet || !transfersSheet) {
        throw new Error(
            "Excel phải có sheet Transactions và Transfers."
        );
    }

    const amountHeader = transactionsSheet.getRow(1).getCell(7).value;
    const amountVersion = readExcelAmountVersion(
        amountHeader, transfersSheet.getRow(1).getCell(7).value
    );

    const transactionHeaders = [
        "ID", "Ngày", "Loại", "ID tài khoản",
        "Tài khoản", "Danh mục", amountHeader,
        "Tiền tệ", "Nội dung",
    ];

    const transferHeaders = [
        "ID", "Ngày", "ID nguồn", "Tài khoản nguồn",
        "ID đích", "Tài khoản đích", amountHeader,
        "Tiền tệ", "Nội dung",
    ];

    const extraHeader =
        transactionsSheet
            .getRow(1)
            .getCell(10)
            .value;

    const hasCategoryId =
        extraHeader === "ID danh mục";

    const advanced = amountVersion === "v3";
    if (advanced && (transactionsSheet.getRow(1).getCell(11).value !== "ID khoản chi gốc" || transactionsSheet.getRow(1).getCell(12).value !== "Phân bổ (minor units JSON)")) throw new Error("Excel v3 thiếu cột điều chỉnh.");
    if (!advanced && transactionsSheet.getRow(1).getCell(11).value) throw new Error("Cột điều chỉnh yêu cầu Excel v3.");
    if (amountVersion !== "legacy" && !hasCategoryId) {
        throw new Error("Excel v2 yêu cầu cột ID danh mục.");
    }

    if (

        extraHeader !== null &&

        extraHeader !== undefined &&

        extraHeader !== "" &&

        !hasCategoryId
    ) {

        throw new Error(
            "Cột ID danh mục không hợp lệ."
        );
    }

    const catalog = createCategoryCatalog(
        backup.categories
    );

    for (const [sheet, headers] of [
        [transactionsSheet, transactionHeaders],
        [transfersSheet, transferHeaders],
    ] as const) {
        if (!headers.every(
            (h, i) => sheet.getRow(1).getCell(i + 1).value === h
        )) {
            throw new Error(
                `Sai cấu trúc sheet ${sheet.name}.`
            );
        }
    }

    const accounts = new Map(
        backup.accounts.map(a => [a.id, a])
    );

    const rows: ExcelImportRow[] = [];

    function checkAccount(id: string, currency: string) {
        const account = accounts.get(id);

        if (!account) {
            throw new Error(`Không tìm thấy tài khoản ${id}.`);
        }

        if (account.currency !== currency) {
            throw new Error("Tiền tệ không khớp tài khoản.");
        }

        return account;
    }

    transactionsSheet.eachRow((row, number) => {
        if (number === 1) return;

        try {
            const label = text(row, 3);

            if (label !== "Thu" && label !== "Chi") {
                throw new Error("Loại giao dịch không hợp lệ.");
            }

            const kind = label === "Thu" ? "income" : "expense";

            const account = checkAccount(
                text(row, 4),
                text(row, 8)
            );

            const category = text(row, 6);

            const categoryId =
                resolveImportedCategory(

                    catalog,

                    kind,

                    category,

                    hasCategoryId
                        ? text(row, 10)
                        : undefined
                );

            const id = text(row, 1);
            if (amountVersion !== "legacy" && !id.trim()) {
                throw new Error("Excel v2 thiếu ID giao dịch.");
            }
            rows.push({
                rowNumber: rows.length + 1,
                ...(id.trim() ? { stableIdentity: true as const } : {}),
                location: `Transactions:${number}`,
                type: "transaction",
                data: {
                    id: id.trim() ? id : crypto.randomUUID(),
                    date: text(row, 2),
                    kind,
                    accountId: account.id,
                    amountMinor: parseExcelAmount(row.getCell(7).value, account.currency, amountVersion),
                    categoryId,
                    note: text(row, 9),
                    ...(advanced && text(row,11) ? {refundOfId:text(row,11)} : {}),
                    ...(advanced && text(row,12) ? {allocations:JSON.parse(text(row,12))} : {}),
                },
            });

        } catch (error) {
            throw new Error(
                `Transactions dòng ${number}: ${String(error)}`
            );
        }
    });

    transfersSheet.eachRow((row, number) => {
        if (number === 1) return;

        try {
            const currency = text(row, 8);

            const from = checkAccount(
                text(row, 3), currency
            );

            const to = checkAccount(
                text(row, 5), currency
            );

            const id = text(row, 1);
            if (amountVersion !== "legacy" && !id.trim()) {
                throw new Error("Excel v2 thiếu ID chuyển tiền.");
            }
            rows.push({
                rowNumber: rows.length + 1,
                ...(id.trim() ? { stableIdentity: true as const } : {}),
                location: `Transfers:${number}`,
                type: "transfer",
                data: {
                    id: id.trim() ? id : crypto.randomUUID(),
                    date: text(row, 2),
                    fromAccountId: from.id,
                    toAccountId: to.id,
                    currency: from.currency,
                    amountMinor: parseExcelAmount(row.getCell(7).value, from.currency, amountVersion),
                    note: text(row, 9),
                },
            });

        } catch (error) {
            throw new Error(
                `Transfers dòng ${number}: ${String(error)}`
            );
        }
    });

    const transactions: Transaction[] = [];
    const transfers: Transfer[] = [];

    for (const row of rows) {
        if (row.type === "transaction") {
            if (!isValidTransaction(row.data)) throw new Error("Giao dịch Excel không hợp lệ.");
            transactions.push({ ...row.data, refundOfId: undefined, id: `validation-${row.rowNumber}` });
        } else {
            transfers.push({ ...row.data, id: `validation-${row.rowNumber}` });
        }
    }

    // Validate every row, including duplicates/conflicts. Temporary IDs only
    // for validation prevent the unique-ID check from preempting classification.
    parseBackup(JSON.stringify({ ...backup, transactions, transfers }));
    const { duplicates, conflicts, newRows } = analyzeImportIdentity(rows, backup);
    if (conflicts.size === 0) {
        const next = {...backup, transactions:[...backup.transactions], transfers:[...backup.transfers]};
        for (const row of newRows) {
            if (row.type === "transaction") next.transactions.push(row.data);
            else next.transfers.push(row.data);
        }
        parseBackup(JSON.stringify(next));
    }

    return {
        rows,
        newRows,
        duplicates,
        conflicts,
    };
}