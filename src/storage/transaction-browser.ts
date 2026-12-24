import { walletOption } from "../presentation/wallets/wallet-option.js";
import { isUsable } from "../domain/finance/account-lifecycle.js";
import { ask } from "../presentation/shared/ask.js";
import { localizedError } from "../presentation/shared/localization.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { minorToDecimalString } from "../domain/finance/money.js";
import { formatDisplayMoney as formatMoney } from "../presentation/shared/localization.js";
import { parseMoneyInput } from "../presentation/shared/money-input.js";
import type { Account } from "../domain/finance/account";
import type { Transaction } from "../domain/finance/transaction";
import { toMovement } from "../domain/finance/transaction.js";
import { calculateBalance } from "../domain/finance/balance.js";
import { openDatabase } from "./database.js";
import { createTransfer, transferMovement } from "../domain/finance/transfer.js";
import type { Transfer } from "../domain/finance/transfer";
import { summarizeMonth } from "../domain/finance/monthly-summary.js";
import {
    savingsCashMovement,
    savingsMovementCash,
} from "../domain/finance/savings.js";
import { createLedgerView } from
    "../domain/finance/ledger-view.js";
import {
    loanCashMovement,
    paymentCashMovement,
} from "../domain/finance/debt.js";
import { isValidTransaction } from
    "../domain/finance/transaction.js";

import { DomainError } from
    "../domain/finance/errors.js";

import { FinanceService } from
    "../application/services/finance-service.js";

import { IndexedDbFinanceRepository } from
    "../infrastructure/indexeddb/finance-repository.js";

import { createCategoryCatalog } from
    "../domain/finance/category-catalog.js";

import { populateCategorySelect } from
    "../presentation/shared/category-select.js";

const accountSelect = document.querySelector<HTMLSelectElement>("#account")!;
const form = document.querySelector<HTMLFormElement>("#entry")!;
const kindSelect = form.querySelector<HTMLSelectElement>('select[name="kind"]')!;
const categorySelect = form.querySelector<HTMLSelectElement>("#entry-category")!;
const dateInput = document.querySelector<HTMLInputElement>("#date")!;
const save = document.querySelector<HTMLButtonElement>("#save")!;
const balance = document.querySelector<HTMLElement>("#balance")!;
const historyList = document.querySelector<HTMLUListElement>("#history")!;
const status = document.querySelector<HTMLElement>("#status")!;

function today(): string {
    const d = new Date();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${month}-${day}`;
}

async function start() {
    const db = await openDatabase();
    const finance = new FinanceService(
        new IndexedDbFinanceRepository(db)
    );
    let catalog = createCategoryCatalog(
        await finance.listCategories()
    );

    function updateCategories() {

        const kind = kindSelect.value === "income"
            ? "income"
            : "expense";

        populateCategorySelect(
            categorySelect,
            catalog,
            kind
        );
    }

    kindSelect.onchange = updateCategories;

    updateCategories();
    // Wallets in use first; frozen and closed ones stay selectable to read their history.
    const accounts = (await finance.listAccounts()).sort((a, b) => Number(!isUsable(a)) - Number(!isUsable(b)));

    for (const account of accounts) {
        accountSelect.add(walletOption(account, true));
    }

    if (!accounts.length) {
        status.textContent = uiText("Hãy tạo tài khoản trước khi nhập thu chi.","Create an account before recording transactions.");
        return;
    }

    dateInput.value = today();
    dateInput.max = today();

    function selectedAccount(): Account {
        return accounts.find((account) => account.id === accountSelect.value)!;
    }
    const transferForm = document.querySelector<HTMLFormElement>("#transfer-form")!;
    const destination = document.querySelector<HTMLSelectElement>("#transfer-to")!;
    const transferDate = document.querySelector<HTMLInputElement>("#transfer-date")!;
    const transferSave = document.querySelector<HTMLButtonElement>("#transfer-save")!;
    let savingTransfer = false;

    transferDate.value = today();
    transferDate.max = today();

    function updateDestinations() {
        const source = selectedAccount();
        destination.replaceChildren();

        for (const account of accounts) {
            if (isUsable(account) && account.id !== source.id && account.currency === source.currency) {
                destination.add(walletOption(account));
            }
        }

        const usable = isUsable(source);
        save.disabled = !usable;
        document.querySelector<HTMLElement>("#wallet-locked")!.hidden = usable;
        transferSave.disabled = savingTransfer || destination.length === 0 || !usable;

        if (destination.length === 0) {
            destination.add(new Option(uiText("Cần thêm tài khoản cùng loại tiền","Another account in the same currency is required"), ""));
        }
    }

    updateDestinations();

    transferForm.onsubmit = async (event) => {
        event.preventDefault();
        if (savingTransfer) return;

        const source = selectedAccount();
        const target = accounts.find((account) => account.id === destination.value);
        if (!target) return;

        const date = transferDate.value;
        if (date < source.openingBalanceDate || date < target.openingBalanceDate || date > today()) {
            status.textContent = uiText("Chọn ngày từ khi cả hai tài khoản bắt đầu theo dõi đến hôm nay.","Choose a date between both account opening dates and today.");
            return;
        }

        const data = new FormData(transferForm);
        savingTransfer = true;
        transferSave.disabled = true;

        try {
            const transfer = createTransfer(
                source,
                target,
                parseMoneyInput(data.get("amount"), source.currency),
                date,
                String(data.get("note") ?? "").trim(),
            );

            await finance.createTransfer(
                transfer,
                today()
            );

            transferForm.reset();
            transferDate.value = today();
            status.textContent = uiText(`Đã chuyển từ ${source.name} sang ${target.name}.`, `Transferred from ${source.name} to ${target.name}.`);
            await refresh().catch(reportReadError);
        } catch (error) {
            status.textContent = error instanceof Error ? localizedError(error) : uiText("Không lưu được.","Save failed.");
        } finally {
            savingTransfer = false;
            updateDestinations();
        }
    };

    const reportMonth = document.querySelector<HTMLInputElement>("#report-month")!;
    const reportTotals = document.querySelector<HTMLElement>("#report-totals")!;
    const reportBody = document.querySelector<HTMLTableSectionElement>("#report-categories")!;

    reportMonth.value = today().slice(0, 7);

    function renderReport(entries: Transaction[], account: Account) {
        reportBody.replaceChildren();

        if (!reportMonth.value) {
            reportTotals.textContent = uiText("Chọn tháng để xem báo cáo.","Choose a report month.");
            return;
        }

        const summary = summarizeMonth(entries, account.id, reportMonth.value);
        const money = (amount: number) =>
            formatMoney(amount, account.currency);

        reportTotals.textContent =
            uiText(`Thu: ${money(summary.income)} · Chi: ${money(summary.expense)} · `, `Income: ${money(summary.income)} · Expenses: ${money(summary.expense)} · `) +
            uiText(`Chênh lệch: ${money(summary.net)}`,`Net: ${money(summary.net)}`);

        const sorted = [...summary.expenseByCategory].sort((a, b) => b[1] - a[1]);

        for (const [categoryId, amount] of sorted) {
            const row = reportBody.insertRow();
            row.insertCell().textContent =
                categoryId === "uncategorized"

                    ? uiText("Chưa phân loại","Uncategorized")

                    : catalog.getLabel(categoryId);
            row.insertCell().textContent = money(amount);
        }

        if (sorted.length === 0) {
            const cell = reportBody.insertRow().insertCell();
            cell.colSpan = 2;
            cell.textContent = uiText("Tháng này chưa có khoản chi.","No expenses this month.");
        }
    }

    reportMonth.onchange = () => {
        void refresh().catch(reportReadError);
    };

    const editDialog =
        document.querySelector<HTMLDialogElement>("#edit-dialog")!;

    const editForm =
        document.querySelector<HTMLFormElement>("#edit-form")!;

    const editKind =
        document.querySelector<HTMLSelectElement>("#edit-kind")!;

    const editCategory =
        document.querySelector<HTMLSelectElement>("#edit-category")!;

    const editDate =
        document.querySelector<HTMLInputElement>("#edit-date")!;

    const editStatus =
        document.querySelector<HTMLElement>("#edit-status")!;

    const editSave =
        document.querySelector<HTMLButtonElement>("#edit-save")!;

    const editCancel =
        document.querySelector<HTMLButtonElement>("#edit-cancel")!;

    let editingEntry: Transaction | null = null;
    let savingEdit = false;

    function updateEditCategories() {

        const kind = editKind.value === "income"
            ? "income"
            : "expense";

        const original = editingEntry;

        const keepArchivedIds =
            original &&
                original.kind === kind &&
                original.categoryId

                ? [original.categoryId]

                : [];

        populateCategorySelect(
            editCategory,
            catalog,
            kind,
            {
                includeUncategorized: true,

                keepArchivedIds,
            }
        );
    }

    editKind.onchange = updateEditCategories;

    function openEdit(entry: Transaction) {
        editingEntry = entry;

        const account = accounts.find(
            a => a.id === entry.accountId
        )!;

        editKind.value = entry.kind;

        updateEditCategories();

        editCategory.value = entry.categoryId ?? "";

        editForm.querySelector<HTMLInputElement>(
            '[name="amount"]'
        )!.value = minorToDecimalString(entry.amountMinor, account.currency);

        editForm.querySelector<HTMLInputElement>(
            '[name="note"]'
        )!.value = entry.note;

        editDate.min = account.openingBalanceDate;
        editDate.max = today();
        editDate.value = entry.date;

        editStatus.textContent = "";

        editDialog.showModal();
    }

    editCancel.onclick = () => {
        if (!savingEdit) editDialog.close();
    };

    editDialog.oncancel = (event) => {
        if (savingEdit) event.preventDefault();
    };

    editForm.onsubmit = async (event) => {
        event.preventDefault();

        if (!editingEntry || savingEdit) return;

        const data = new FormData(editForm);

        const kind = editKind.value === "income"
            ? "income"
            : "expense";

        const categoryId = (
            editCategory.value || undefined
        ) as Transaction["categoryId"];

        savingEdit = true;
        editSave.disabled = true;
        editCancel.disabled = true;
        editStatus.textContent = uiText("Đang lưu...","Saving...");

        try {
            const account = accounts.find(a => a.id === editingEntry!.accountId);
            if (!account) throw new DomainError("ACCOUNT_NOT_FOUND");
            await finance.updateTransaction(
                editingEntry,
                {
                    kind,
                    categoryId,
                    amountMinor: parseMoneyInput(data.get("amount"), account.currency),
                    date: editDate.value,
                    note: String(data.get("note") ?? "").trim(),
                },
                today()
            );

            editingEntry = null;
            editDialog.close();

            status.textContent = uiText("Đã cập nhật giao dịch.","Transaction updated.");

            await refresh().catch(reportReadError);

        } catch (error) {
            editStatus.textContent =
                error instanceof Error ? localizedError(error) : uiText("Không cập nhật được giao dịch.","Transaction update failed.");

        } finally {
            savingEdit = false;
            editSave.disabled = false;
            editCancel.disabled = false;
        }
    };

    const editTransferDialog =
        document.querySelector<HTMLDialogElement>(
            "#edit-transfer-dialog"
        )!;

    const editTransferForm =
        document.querySelector<HTMLFormElement>(
            "#edit-transfer-form"
        )!;

    const editTransferRoute =
        document.querySelector<HTMLElement>(
            "#edit-transfer-route"
        )!;

    const editTransferDate =
        document.querySelector<HTMLInputElement>(
            "#edit-transfer-date"
        )!;

    const editTransferStatus =
        document.querySelector<HTMLElement>(
            "#edit-transfer-status"
        )!;

    const editTransferSave =
        document.querySelector<HTMLButtonElement>(
            "#edit-transfer-save"
        )!;

    const editTransferCancel =
        document.querySelector<HTMLButtonElement>(
            "#edit-transfer-cancel"
        )!;

    let editingTransfer: Transfer | null = null;
    let savingTransferEdit = false;

    function openTransferEdit(transfer: Transfer) {
        const from = accounts.find(
            a => a.id === transfer.fromAccountId
        );

        const to = accounts.find(
            a => a.id === transfer.toAccountId
        );

        if (!from || !to) {
            status.textContent = uiText("Không tìm thấy tài khoản.","Account not found.");
            return;
        }

        editingTransfer = transfer;

        editTransferRoute.textContent =
            `${from.name} → ${to.name} · ${transfer.currency}`;

        editTransferForm.querySelector<HTMLInputElement>(
            '[name="amount"]'
        )!.value = minorToDecimalString(transfer.amountMinor, transfer.currency);

        editTransferForm.querySelector<HTMLInputElement>(
            '[name="note"]'
        )!.value = transfer.note;

        editTransferDate.min =
            from.openingBalanceDate > to.openingBalanceDate
                ? from.openingBalanceDate
                : to.openingBalanceDate;

        editTransferDate.max = today();
        editTransferDate.value = transfer.date;

        editTransferStatus.textContent = "";

        editTransferDialog.showModal();
    }

    editTransferCancel.onclick = () => {
        if (!savingTransferEdit) {
            editTransferDialog.close();
        }
    };

    editTransferDialog.oncancel = (event) => {
        if (savingTransferEdit) {
            event.preventDefault();
        }
    };

    editTransferForm.onsubmit = async (event) => {
        event.preventDefault();

        if (!editingTransfer || savingTransferEdit) return;

        const data = new FormData(editTransferForm);

        savingTransferEdit = true;
        editTransferSave.disabled = true;
        editTransferCancel.disabled = true;

        editTransferStatus.textContent = uiText("Đang lưu...","Saving...");

        try {
            await finance.updateTransfer(
                editingTransfer,
                {
                    amountMinor: parseMoneyInput(data.get("amount"), editingTransfer.currency),
                    date: editTransferDate.value,
                    note: String(data.get("note") ?? "").trim(),
                },
                today()
            );

            editingTransfer = null;

            editTransferDialog.close();

            status.textContent =
                uiText("Đã cập nhật khoản chuyển tiền.","Transfer updated.");

            await refresh().catch(reportReadError);

        } catch (error) {
            editTransferStatus.textContent =
                error instanceof Error ? localizedError(error) : uiText("Không cập nhật được khoản chuyển.","Transfer update failed.");

        } finally {
            savingTransferEdit = false;
            editTransferSave.disabled = false;
            editTransferCancel.disabled = false;
        }
    };

    let refreshVersion = 0;

    async function refresh() {

        const version = ++refreshVersion;

        const selected = selectedAccount();

        const backup =
            await finance.getFinanceSnapshot();

        if (
            version !== refreshVersion ||
            accountSelect.value !== selected.id
        ) {
            return;
        }

        const account = backup.accounts.find(
            a => a.id === selected.id
        );

        if (
            !account ||
            account.currency !== selected.currency ||
            account.kind !== selected.kind ||
            account.openingBalanceDate !==
            selected.openingBalanceDate ||
            account.openingBalanceMinor !==
            selected.openingBalanceMinor
        ) {

            balance.textContent = "";

            historyList.replaceChildren();

            throw new Error(
                uiText("Tài khoản đã thay đổi. Hãy tải lại trang.","Account changed. Reload the page.")
            );
        }

        dateInput.min =
            account.openingBalanceDate;

        const entries = backup.transactions.filter(
            t => t.accountId === account.id
        );

        const accountTransfers = backup.transfers.filter(
            t =>
                t.fromAccountId === account.id ||
                t.toAccountId === account.id
        );

        const ledgerView =
            createLedgerView(backup);

        catalog = createCategoryCatalog(
            backup.categories
        );

        updateCategories();
        const reportEntries =
            ledgerView.getReportTransactions();

        renderReport(reportEntries, account);

        const isCard = account.kind === "credit_card";

        const current =
            ledgerView.getAccountBalance(
                account.id
            );

        const money = (n: number) => formatMoney(n, account.currency);

        balance.textContent = `${isCard ? uiText("Dư nợ","Debt") : uiText("Số dư","Balance")}: ${money(current)}`;
        historyList.replaceChildren();

        const rows: {
            date: string;
            text: string;
            entry?: Transaction;
            transfer?: Transfer;
        }[] = entries.map((entry) => {
            const label = entry.refundOfId ? uiText("Hoàn tiền","Refund") : entry.kind === "expense" ? uiText("Chi","Expense") : uiText("Thu","Income");
            const category = entry.allocations ? uiText("Chia ","Split into ") + entry.allocations.length + uiText(" danh mục"," categories") :
                entry.categoryId === undefined

                    ? uiText("Chưa phân loại","Uncategorized")

                    : catalog.getLabel(entry.categoryId);

            return {
                entry,
                date: entry.date,
                text: `${label} ${money(entry.amountMinor)} · ${category} · ${entry.note}`,
            };
        });

        for (const transfer of accountTransfers) {
            const sent = transfer.fromAccountId === account.id;
            const otherId = sent ? transfer.toAccountId : transfer.fromAccountId;
            const otherName = accounts.find((item) => item.id === otherId)?.name ?? otherId;
            const direction = sent ? uiText(`Chuyển đến ${otherName}`,`Transfer to ${otherName}`) : uiText(`Nhận từ ${otherName}`,`Receive from ${otherName}`);
            const note = transfer.note ? ` · ${transfer.note}` : "";

            rows.push({
                transfer,
                date: transfer.date,
                text: `${direction} · ${money(transfer.amountMinor)}${note}`,
            });
        }

        const loanMap = new Map(
            backup.loans.map(loan => [loan.id, loan])
        );

        for (const loan of backup.loans) {
            if (loan.accountId !== account.id) continue;

            const movement = loanCashMovement(
                loan,
                account.id
            );

            const label = loan.direction === "borrowed"
                ? uiText("Nhận tiền vay","Loan received")
                : uiText("Cho vay","Loan issued");

            rows.push({
                date: loan.startDate,
                text:
                    `${label} · ${money(movement)} · ` +
                    `${loan.counterparty}`,
            });
        }

        for (const payment of backup.loanPayments) {
            if (payment.accountId !== account.id) continue;

            const loan = loanMap.get(payment.loanId);

            if (!loan) continue;

            const movement = paymentCashMovement(
                loan,
                payment,
                account.id
            );

            const label = loan.direction === "borrowed"
                ? uiText("Trả nợ","Repay loan")
                : uiText("Thu hồi nợ","Recover loan");

            rows.push({
                date: payment.date,
                text:
                    `${label} · ${money(movement)} · ` +
                    `${loan.counterparty} · ` +
                    uiText(`Gốc: ${money(payment.principalMinor)} · `, `Principal: ${money(payment.principalMinor)} · `) +
                    uiText(`Lãi: ${money(payment.interestMinor)} · `, `Interest: ${money(payment.interestMinor)} · `) +
                    uiText(`Phí: ${money(payment.feeMinor)}`, `Fees: ${money(payment.feeMinor)}`),
            });
        }

        const savingsMap = new Map(
            backup.savingsPlans.map(
                plan => [plan.id, plan]
            )
        );

        for (const plan of backup.savingsPlans) {

            if (plan.accountId !== account.id) {
                continue;
            }

            const movement = savingsCashMovement(
                plan,
                account.id
            );

            rows.push({
                date: plan.startDate,

                text:
                    uiText("Mở sổ tiết kiệm · ", "Savings plan opened · ") +
                    `${money(movement)} · ` +
                    plan.name,
            });
        }

        const savingsLabels = {
            deposit: uiText("Gửi thêm tiết kiệm","Savings deposit"),
            withdrawal: uiText("Rút tiền tiết kiệm","Savings withdrawal"),
            interestCash: uiText("Nhận lãi tiết kiệm","Savings interest received"),
            interestCapitalized: uiText("Nhập lãi vào sổ","Interest capitalized"),
        };

        for (const movement of backup.savingsMovements) {

            if (movement.accountId !== account.id) {
                continue;
            }

            const plan = savingsMap.get(
                movement.savingsId
            );

            if (!plan) {
                throw new Error(
                    uiText("Không tìm thấy sổ tiết kiệm.","Savings plan not found.")
                );
            }

            const cash = savingsMovementCash(
                plan,
                movement,
                account.id
            );

            const label = savingsLabels[movement.kind];

            const detail =
                movement.kind === "interestCapitalized"
                    ? uiText(`${money(movement.amountMinor)} vào sổ (không đổi số dư ví)`, `${money(movement.amountMinor)} capitalized (wallet balance unchanged)`)
                    : money(cash);

            rows.push({
                date: movement.date,

                text:
                    `${label} · ${detail} · ` +
                    plan.name +
                    (
                        movement.note
                            ? ` · ${movement.note}`
                            : ""
                    ),
            });
        }

        rows.sort((a, b) => b.date.localeCompare(a.date));

        for (const row of rows) {
            const li = document.createElement("li");
            const detail=document.createElement("div");detail.className="ledger-row-text";
            const day=document.createElement("small");day.textContent=row.date;
            const content=document.createElement("strong");content.textContent=row.text;
            detail.append(day,content);li.append(detail);
            const entry = row.entry;

            if (entry) {
                const select = document.createElement("select");
                select.setAttribute("aria-label", uiText(`Đổi danh mục cho ${entry.note}`, `Change category for ${entry.note}`));

                populateCategorySelect(
                    select,
                    catalog,
                    entry.kind,
                    {
                        selectedId:
                            entry.categoryId ?? "",

                        includeUncategorized: true,

                        keepArchivedIds:
                            entry.categoryId
                                ? [entry.categoryId]
                                : [],
                    }
                );

                select.options[0].disabled = true;

                select.onchange = async () => {
                    const categoryId = select.value as NonNullable<Transaction["categoryId"]>;
                    if (
                        !categoryId ||
                        categoryId === entry.categoryId
                    ) {
                        return;
                    }
                    select.disabled = true;

                    try {
                        await finance.changeCategory(
                            entry,
                            categoryId
                        );
                    } catch (error) {
                        select.value = entry.categoryId ?? "";
                        select.disabled = false;
                        status.textContent = error instanceof Error ? localizedError(error) : uiText("Đổi danh mục thất bại.","Category change failed.");
                        return;
                    }

                    status.textContent = uiText("Đã cập nhật danh mục.","Category updated.");
                    await refresh().catch(reportReadError);
                };

                li.append(" ", select);

                const editButton = document.createElement("button");

                editButton.type = "button";
                editButton.textContent = uiText("Sửa","Edit");
                editButton.style.color = "var(--accent)";
                editButton.style.marginLeft = "8px";

                editButton.onclick = () => {
                    openEdit(entry);
                };

                const locked = !!entry.refundOfId || !!entry.allocations || backup.transactions.some(t=>t.refundOfId===entry.id);
                editButton.disabled = locked;
                select.disabled = locked;
                li.append(editButton);
                if (!entry.refundOfId) {
                    const adjust = document.createElement("a");
                    adjust.href = "./adjustments.html#" + encodeURIComponent(entry.id);
                    adjust.textContent = uiText(" Điều chỉnh"," Adjust");
                    li.append(adjust);
                }

                const deleteButton = document.createElement("button");

                deleteButton.type = "button";
                deleteButton.textContent = uiText("Xóa","Delete");
                deleteButton.style.color = "var(--negative)";
                deleteButton.style.marginLeft = "8px";

                deleteButton.onclick = async () => {
                    const confirmed = await ask({title:uiText("Xóa giao dịch này?","Delete this transaction?"),action:uiText("Xóa giao dịch","Delete transaction"),text:uiText("Có thể khôi phục tại trang Lịch sử nếu dữ liệu liên quan vẫn hợp lệ.","It can be recovered from History if related data remain valid."),details:[[uiText("Nội dung","Note"),entry.note||"—"],[uiText("Số tiền","Amount"),money(entry.amountMinor)],[uiText("Ngày","Date"),entry.date]],danger:true});

                    if (!confirmed) return;

                    deleteButton.disabled = true;
                    select.disabled = true;

                    try {
                        await finance.deleteTransaction(entry);

                        status.textContent = uiText("Đã xóa giao dịch.","Transaction deleted.");

                        await refresh().catch(reportReadError);

                    } catch (error) {
                        status.textContent =
                            error instanceof Error ? localizedError(error) : uiText("Xóa giao dịch thất bại.","Transaction deletion failed.");

                        deleteButton.disabled = false;
                        select.disabled = locked;
                    }
                };

                li.append(deleteButton);
            }
            if (row.transfer) {
                const transfer = row.transfer;

                const editButton = document.createElement("button");

                editButton.type = "button";
                editButton.textContent = uiText("Sửa","Edit");
                editButton.style.color = "var(--accent)";
                editButton.style.marginLeft = "8px";

                editButton.onclick = () => {
                    openTransferEdit(transfer);
                };

                li.append(editButton);

                const fromName = accounts.find(
                    a => a.id === transfer.fromAccountId
                )?.name ?? transfer.fromAccountId;

                const toName = accounts.find(
                    a => a.id === transfer.toAccountId
                )?.name ?? transfer.toAccountId;

                const deleteButton = document.createElement("button");

                deleteButton.type = "button";
                deleteButton.textContent = uiText("Xóa","Delete");
                deleteButton.style.color = "var(--negative)";
                deleteButton.style.marginLeft = "8px";

                deleteButton.onclick = async () => {
                    const confirmed = await ask({title:uiText("Xóa lần chuyển tiền này?","Delete this transfer?"),action:uiText("Xóa lần chuyển","Delete transfer"),text:[uiText("Số dư cả hai tài khoản sẽ thay đổi.","Both account balances will change."),uiText("Có thể khôi phục tại trang Lịch sử nếu dữ liệu liên quan vẫn hợp lệ.","It can be recovered from History if related data remain valid.")],details:[[uiText("Từ","From"),fromName],[uiText("Đến","To"),toName],[uiText("Số tiền","Amount"),money(transfer.amountMinor)]],danger:true});

                    if (!confirmed) return;

                    deleteButton.disabled = true;

                    try {
                        await finance.deleteTransfer(transfer);

                        status.textContent = uiText("Đã xóa khoản chuyển tiền.","Transfer deleted.");

                        await refresh().catch(reportReadError);

                    } catch (error) {
                        status.textContent =
                            error instanceof Error ? localizedError(error) : uiText("Xóa khoản chuyển tiền thất bại.","Transfer deletion failed.");

                        deleteButton.disabled = false;
                    }
                };

                li.append(deleteButton);
            }
            historyList.append(li);
        }
    }

    function reportReadError() {
        status.textContent = uiText("Không đọc được sổ giao dịch. Hãy tải lại trang.","Could not read ledger. Reload the page.");
    }

    let inputCurrency = selectedAccount().currency;
    accountSelect.onchange = () => {
        const nextCurrency = selectedAccount().currency;
        if (nextCurrency !== inputCurrency) {
            form.querySelector<HTMLInputElement>('[name="amount"]')!.value = "";
            transferForm.querySelector<HTMLInputElement>('[name="amount"]')!.value = "";
        }
        inputCurrency = nextCurrency;
        updateDestinations();
        status.textContent = "";
        void refresh().catch(reportReadError);
    };
    form.onsubmit = async (event) => {
        event.preventDefault();
        if (save.disabled) return;

        const data = new FormData(form);
        const account = selectedAccount();
        const note = String(data.get("note") ?? "").trim();
        const kind = data.get("kind");

        if (!note) {
            status.textContent = uiText("Hãy nhập nội dung giao dịch.","Enter a transaction description.");
            return;
        }
        let amount: number;
        try {
            amount = parseMoneyInput(data.get("amount"), account.currency);
        } catch (error) {
            status.textContent = error instanceof Error ? localizedError(error) : uiText("Số tiền không hợp lệ.","Invalid amount.");
            return;
        }
        if (kind !== "income" && kind !== "expense") return;
        const categoryId = categorySelect.value as NonNullable<Transaction["categoryId"]>;

        try {

            catalog.requireAssignable(
                categoryId,
                kind
            );

        } catch (error) {

            status.textContent =
                error instanceof Error ? localizedError(error) : uiText("Chọn danh mục phù hợp.","Choose a valid category.");

            return;
        }

        const entry: Transaction = {
            id: crypto.randomUUID(),
            accountId: account.id,
            kind,
            categoryId,
            amountMinor: amount,
            date: dateInput.value,
            note,
        };

        save.disabled = true;
        try {
            await finance.createTransaction(
                entry,
                account.currency,
                today()
            );
            form.reset();
            updateCategories();
            dateInput.value = today();
            status.textContent = uiText("Đã lưu giao dịch.","Transaction saved.");
            await refresh().catch(reportReadError);
        } catch (error) {
            status.textContent =
                error instanceof Error ? localizedError(error) : uiText("Chưa lưu được giao dịch.","Transaction save failed.");
        } finally {
            save.disabled = !isUsable(selectedAccount());
        }
    };

    await refresh();
    save.disabled = !isUsable(selectedAccount());
}

start().catch(() => {
    status.textContent = uiText("Không mở được dữ liệu. Hãy tải lại trang.","Could not open data. Reload the page.");
});

// Read-only local search; never changes or sends financial records.
const historySearch=document.querySelector<HTMLInputElement>("#history-search");
const historyFilterStatus=document.querySelector<HTMLElement>("#history-filter-status");
if(historySearch&&historyFilterStatus){
    const normalize=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/đ/g,"d");
    let searchable: {item:HTMLLIElement;value:string}[]=[];
    const filter=()=>{
        const needle=normalize(historySearch.value).trim();
        let shown=0;
        for(const {item,value} of searchable){
            const hidden=!value.includes(needle);
            if(item.hidden!==hidden)item.hidden=hidden;
            if(!hidden)shown++;
        }
        historyFilterStatus.textContent=needle?uiText(`${shown} giao dịch phù hợp`, `${shown} matching transaction${shown===1?"":"s"}`):"";
    };
    const rebuild=()=>{
        searchable=Array.from(historyList.querySelectorAll<HTMLLIElement>(":scope > li"),item=>({
            item,value:normalize(item.querySelector(".ledger-row-text")?.textContent??item.textContent??"")
        }));
        filter();
    };
    historySearch.addEventListener("input",filter);
    new MutationObserver(rebuild).observe(historyList,{childList:true});
    rebuild();
}
