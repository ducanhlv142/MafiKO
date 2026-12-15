import { CSV_V1_HEADER, CSV_V2_HEADER, CSV_V3_HEADER, CSV_V4_HEADER, matchesCsvHeader, decodeCsvText } from "./csv-format.js";
import { parseMoney } from "../domain/finance/money.js";
import { isValidTransaction } from "../domain/finance/transaction.js";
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
    | { rowNumber: number; type: "transaction"; data: Transaction; stableIdentity?: true }
    | { rowNumber: number; type: "transfer"; data: Transfer; stableIdentity?: true };

export interface CsvImportResult {
    rows: ImportRow[];
    errors: {
        rowNumber: number;
        message: string;
    }[];
}

function findAccount(
    accounts: Account[],
    name: string,
    currency: string,
    date: string,
    explicitId?: string,
): Account {
    // An explicit identity is authoritative, including after renaming.
    const matches = explicitId === undefined
        ? accounts.filter(a => a.name === name && a.currency === currency)
        : accounts.filter(a => a.id === explicitId && a.currency === currency);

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

    const advanced = matchesCsvHeader(header, CSV_V4_HEADER);
    const stableIdentity = advanced || matchesCsvHeader(header, CSV_V3_HEADER);
    const hasCategoryId = stableIdentity || matchesCsvHeader(header, CSV_V2_HEADER);
    if (!hasCategoryId && !matchesCsvHeader(header, CSV_V1_HEADER)) {
        throw new Error("CSV không đúng định dạng MafiKO.");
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
                advanced ? 14 : stableIdentity ? 12 : hasCategoryId ? 9 : 8;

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
                recordId,
                sourceId,
                destinationId, refundOfId, allocationsText,
            ] = stableIdentity ? record.map(decodeCsvText) : record;

            if (!validDate(date)) {
                throw new Error("Ngày không hợp lệ, yêu cầu YYYY-MM-DD.");
            }

            if (!isValidCurrency(currency)) {
                throw new Error("Tiền tệ không được hỗ trợ.");
            }

            // Legacy files use minor units; v3 uses exact major-unit decimal strings.
            const amountMinor = stableIdentity ? parseMoney(amountText, currency) : Number(amountText);
            if ((!stableIdentity && !/^\d+$/.test(amountText)) ||
                !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
                throw new Error("Số tiền phải lớn hơn 0 và đúng định dạng.");
            }
            if (stableIdentity && !recordId.trim()) {
                throw new Error("CSV v3 thiếu ID giao dịch.");
            }

            if (type === "Chuyển tiền") {
                if (refundOfId || allocationsText) throw new Error("Chuyển tiền không có hoàn tiền/phân bổ.");
                if (
                    category !== "" ||
                    (importedCategoryId ?? "") !== ""
                ) {
                    throw new Error("Chuyển tiền không có danh mục.");
                }

                if (stableIdentity && (!sourceId.trim() || !destinationId.trim())) {
                    throw new Error("CSV v3 thiếu ID tài khoản chuyển tiền.");
                }
                const from = findAccount(accounts, source, currency, date,
                    stableIdentity ? sourceId : undefined);
                const to = findAccount(accounts, destination, currency, date,
                    stableIdentity ? destinationId : undefined);

                const transfer = createTransfer(
                    from, to, amountMinor, date, note
                );

                result.rows.push({
                    rowNumber,
                    type: "transfer",
                    data: stableIdentity ? { ...transfer, id: recordId } : transfer,
                    ...(stableIdentity ? { stableIdentity: true as const } : {}),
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

            const accountId = kind === "income" ? destinationId : sourceId;
            if (stableIdentity && (
                !accountId.trim() ||
                (kind === "income" ? sourceId !== "" : destinationId !== "")
            )) {
                throw new Error("CSV v3 thiếu hoặc sai ID tài khoản nguồn/đích.");
            }
            const account = findAccount(
                accounts,
                kind === "income" ? destination : source,
                currency,
                date,
                stableIdentity ? accountId : undefined,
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
                id: stableIdentity ? recordId : crypto.randomUUID(),
                accountId: account.id,
                kind,
                amountMinor,
                date,
                note,
                categoryId,
                ...(refundOfId ? { refundOfId } : {}),
                ...(allocationsText ? { allocations: JSON.parse(allocationsText) } : {}),
            };

            if (!isValidTransaction(transaction)) {
                throw new Error("Giao dịch không hợp lệ.");
            }
            for (const part of transaction.allocations ?? []) {
                if (part.categoryId !== undefined) catalog.get(part.categoryId, kind);
            }
            result.rows.push({
                rowNumber,
                type: "transaction",
                data: transaction,
                ...(stableIdentity ? { stableIdentity: true as const } : {}),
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