import type { Account } from "../domain/finance/account";
import type { Transaction } from "../domain/finance/transaction";
import type { Transfer } from "../domain/finance/transfer";
import { isValidCurrency } from
    "../domain/finance/currency.js";
import { createTransfer } from "../domain/finance/transfer.js";
import { parseCsv } from "./parse-csv.js";
import {
    isISODate as validDate,
} from "../domain/finance/validation.js";
import type { CategoryRecord } from
    "../domain/finance/category-catalog";

import { createCategoryCatalog } from
    "../domain/finance/category-catalog.js";

import { resolveImportedCategory } from
    "../domain/finance/category-exchange.js";

export type ImportRow =
    | { rowNumber: number; type: "transaction"; data: Transaction }
    | { rowNumber: number; type: "transfer"; data: Transfer };

export interface CsvImportResult {
    rows: ImportRow[];
    errors: {
        rowNumber: number;
        message: string;
    }[];
}

const expectedHeader = [
    "Ngày",
    "Loại",
    "Tài khoản nguồn",
    "Tài khoản đích",
    "Danh mục",
    "Số tiền",
    "Tiền tệ",
    "Nội dung",
];

const modernHeader = [
    ...expectedHeader,
    "ID danh mục",
];

function matchesHeader(
    actual: string[] | undefined,
    expected: readonly string[]
): boolean {

    return (

        actual !== undefined &&

        actual.length === expected.length &&

        expected.every(
            (value, index) =>
                actual[index] === value
        )
    );
}

function findAccount(
    accounts: Account[],
    name: string,
    currency: string,
    date: string,
): Account {
    const matches = accounts.filter(
        a => a.name === name && a.currency === currency
    );

    if (matches.length === 0) {
        throw new Error(
            `Không tìm thấy tài khoản "${name}" (${currency}).`
        );
    }

    if (matches.length > 1) {
        throw new Error(
            `Có nhiều tài khoản trùng tên "${name}".`
        );
    }

    const account = matches[0];

    if (date < account.openingBalanceDate) {
        throw new Error("Ngày giao dịch trước ngày mở tài khoản.");
    }

    return account;
}

export function prepareCsvImport(
    content: string,
    accounts: Account[],
    categoryRecords: readonly CategoryRecord[]
): CsvImportResult {

    const [header, ...records] =
        parseCsv(content);

    const hasCategoryId = matchesHeader(
        header,
        modernHeader
    );

    if (
        !hasCategoryId &&

        !matchesHeader(
            header,
            expectedHeader
        )
    ) {

        throw new Error(
            "CSV không đúng định dạng MafiKO."
        );
    }

    const catalog = createCategoryCatalog(
        categoryRecords
    );

    const result: CsvImportResult = {
        rows: [],
        errors: [],
    };

    for (const [index, record] of records.entries()) {
        const rowNumber = index + 2;

        if (record.every(value => value.trim() === "")) {
            continue;
        }

        try {
            const columnCount =
                hasCategoryId ? 9 : 8;

            if (record.length !== columnCount) {

                throw new Error(
                    `Dòng dữ liệu phải có đủ ${columnCount} cột.`
                );
            }

            const [
                date,
                type,
                source,
                destination,
                category,
                amountText,
                currency,
                note,
                importedCategoryId,
            ] = record;

            const amountMinor = Number(amountText);

            if (!validDate(date)) {
                throw new Error("Ngày không hợp lệ, yêu cầu YYYY-MM-DD.");
            }

            if (
                !/^\d+$/.test(amountText) ||
                !Number.isSafeInteger(amountMinor) ||
                amountMinor <= 0
            ) {
                throw new Error("Số tiền phải là số nguyên dương.");
            }

            if (!isValidCurrency(currency)) {
                throw new Error("Tiền tệ không được hỗ trợ.");
            }

            if (type === "Chuyển tiền") {
                if (
                    category !== "" ||
                    (importedCategoryId ?? "") !== ""
                ) {
                    throw new Error("Chuyển tiền không có danh mục.");
                }

                const from = findAccount(
                    accounts, source, currency, date
                );

                const to = findAccount(
                    accounts, destination, currency, date
                );

                const transfer = createTransfer(
                    from, to, amountMinor, date, note
                );

                result.rows.push({
                    rowNumber,
                    type: "transfer",
                    data: transfer,
                });

                continue;
            }

            if (type !== "Thu" && type !== "Chi") {
                throw new Error(`Loại giao dịch "${type}" không hợp lệ.`);
            }

            const kind = type === "Thu" ? "income" : "expense";

            if (
                (kind === "income" && source !== "") ||
                (kind === "expense" && destination !== "")
            ) {
                throw new Error("Sai tài khoản nguồn hoặc đích.");
            }

            const account = findAccount(
                accounts,
                kind === "income" ? destination : source,
                currency,
                date,
            );

            const categoryId =
                resolveImportedCategory(

                    catalog,

                    kind,

                    category,

                    hasCategoryId
                        ? importedCategoryId
                        : undefined
                );

            const transaction: Transaction = {
                id: crypto.randomUUID(),
                accountId: account.id,
                kind,
                amountMinor,
                date,
                note,
                categoryId,
            };

            result.rows.push({
                rowNumber,
                type: "transaction",
                data: transaction,
            });

        } catch (error) {
            result.errors.push({
                rowNumber,
                message: error instanceof Error
                    ? error.message
                    : "Dữ liệu không hợp lệ.",
            });
        }
    }

    return result;
}