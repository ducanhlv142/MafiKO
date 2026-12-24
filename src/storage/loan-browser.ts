import { walletOption } from "../presentation/wallets/wallet-option.js";
import { h } from "../presentation/shared/dom.js";
import { recordCard } from "../presentation/shared/record-card.js";
import { moneyText, plainMoneyText, readMoney } from "../presentation/shared/money-entry.js";
import { moneyField } from "../presentation/shared/money-field.js";
import { isMotionReduced } from "../presentation/shared/theme.js";
import { ask } from "../presentation/shared/ask.js";
import { currentLanguage, displayDate, localizedError, localizeLoanMaturity } from "../presentation/shared/localization.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { safeAddMinor, safeSubtractMinor } from "../domain/finance/money.js";
import { formatDisplayMoney as formatMoney } from "../presentation/shared/localization.js";
import { parsePaymentMoneyInput, assertPaymentLimit } from "../presentation/shared/money-input.js";
import type { Account } from "../domain/finance/account";
import type {
    Loan,
    LoanPayment,
    LoanDirection,
} from "../domain/finance/debt";
import {
    createLoan,
    createLoanPayment,
    paymentTotal,
    summarizeLoan,
} from "../domain/finance/debt.js";
import {
    estimateLoanInterest,
    getLoanMaturity,
} from "../domain/finance/loan-interest.js";
import { openDatabase } from "./database.js";
import {
    populateCurrencySelect,
} from "../presentation/shared/currency-select.js";
import { FinanceService } from
    "../application/services/finance-service.js";

import { IndexedDbFinanceRepository } from
    "../infrastructure/indexeddb/finance-repository.js";

const form =
    document.querySelector<HTMLFormElement>("#loan-form")!;

const directionSelect =
    document.querySelector<HTMLSelectElement>("#loan-direction")!;

const counterpartyInput =
    document.querySelector<HTMLInputElement>("#loan-counterparty")!;

const accountSelect =
    document.querySelector<HTMLSelectElement>("#loan-account")!;

const principalInput =
    document.querySelector<HTMLInputElement>("#loan-principal")!;

const rateInput =
    document.querySelector<HTMLInputElement>("#loan-rate")!;

const startInput =
    document.querySelector<HTMLInputElement>("#loan-start")!;

const dueInput =
    document.querySelector<HTMLInputElement>("#loan-due")!;

const noteInput =
    document.querySelector<HTMLInputElement>("#loan-note")!;

const saveButton =
    document.querySelector<HTMLButtonElement>("#loan-save")!;

const currencySelect =
    document.querySelector<HTMLSelectElement>("#loan-currency")!;

const totals =
    document.querySelector<HTMLElement>("#loan-totals")!;

const list =
    document.querySelector<HTMLElement>("#loan-list")!;

const status =
    document.querySelector<HTMLElement>("#loan-status")!;

const loanAlerts =
    document.querySelector<HTMLUListElement>(
        "#loan-alerts"
    )!;

const interestDate =
    document.querySelector<HTMLInputElement>(
        "#loan-interest-date"
    )!;

function today(): string {
    const now = new Date();

    const month = String(
        now.getMonth() + 1
    ).padStart(2, "0");

    const day = String(
        now.getDate()
    ).padStart(2, "0");

    return `${now.getFullYear()}-${month}-${day}`;
}

function parseRateBps(value: string): number {
    if (!/^\d+(\.\d{1,2})?$/.test(value)) {
        throw new Error(
            uiText("Lãi suất phải có tối đa hai chữ số thập phân.","Interest rate can have at most two decimal places.")
        );
    }

    const [whole, fraction = ""] = value.split(".");

    const bps =
        Number(whole) * 100 +
        Number(fraction.padEnd(2, "0"));

    if (!Number.isSafeInteger(bps) || bps < 0) {
        throw new Error(uiText("Lãi suất không hợp lệ.","Invalid interest rate."));
    }

    return bps;
}

async function start() {
    const db = await openDatabase();

    const finance = new FinanceService(
        new IndexedDbFinanceRepository(db)
    );

    populateCurrencySelect(currencySelect);

    let accounts: Account[] = [];
    let writing = false;
    let ready = false;
    let refreshVersion = 0;

    const paymentDialog =
        document.querySelector<HTMLDialogElement>(
            "#payment-dialog"
        )!;

    const paymentForm =
        document.querySelector<HTMLFormElement>(
            "#payment-form"
        )!;

    const paymentTitle =
        document.querySelector<HTMLElement>(
            "#payment-title"
        )!;

    const paymentSummary =
        document.querySelector<HTMLElement>(
            "#payment-summary"
        )!;

    const paymentAccount =
        document.querySelector<HTMLSelectElement>(
            "#payment-account"
        )!;

    const paymentPrincipal =
        document.querySelector<HTMLInputElement>(
            "#payment-principal"
        )!;

    const paymentInterest =
        document.querySelector<HTMLInputElement>(
            "#payment-interest"
        )!;

    const paymentFee =
        document.querySelector<HTMLInputElement>(
            "#payment-fee"
        )!;

    const paymentDate =
        document.querySelector<HTMLInputElement>(
            "#payment-date"
        )!;

    const paymentNote =
        document.querySelector<HTMLInputElement>(
            "#payment-note"
        )!;

    const paymentTotalText =
        document.querySelector<HTMLElement>(
            "#payment-total"
        )!;

    const paymentStatus =
        document.querySelector<HTMLElement>(
            "#payment-status"
        )!;

    const paymentHistory =
        document.querySelector<HTMLUListElement>(
            "#payment-history"
        )!;

    const paymentSave =
        document.querySelector<HTMLButtonElement>(
            "#payment-save"
        )!;

    const paymentCancel =
        document.querySelector<HTMLButtonElement>(
            "#payment-cancel"
        )!;

    let selectedLoan: Loan | null = null;
    let maxPaymentPrincipalMinor = 0;

    let editingLoan: Loan | null = null;

    let editingPayment: LoanPayment | null = null;

    const loanEditCancel =
        document.querySelector<HTMLButtonElement>(
            "#loan-edit-cancel"
        )!;

    startInput.value = today();
    startInput.max = today();
    interestDate.value = today();
    interestDate.min = today();

    function updateDateLimits() {
        const account = accounts.find(
            a => a.id === accountSelect.value
        );

        startInput.min =
            account?.openingBalanceDate ?? "";

        dueInput.min = startInput.value;
    }

    let principalInputCurrency: Account["currency"] | undefined;

    function syncPrincipalCurrency() {
        const nextCurrency = accounts.find(a => a.id === accountSelect.value)?.currency;
        if (nextCurrency !== principalInputCurrency) principalInput.value = "";
        principalInputCurrency = nextCurrency;
    }

    accountSelect.onchange = () => {
        syncPrincipalCurrency();
        updateDateLimits();
    };
    startInput.onchange = updateDateLimits;

    function clearLoanEdit() {
        editingLoan = null;

        form.reset();
        syncPrincipalCurrency();

        directionSelect.disabled = false;
        accountSelect.disabled = false;
        startInput.disabled = false;

        startInput.value = today();
        startInput.max = today();

        rateInput.value = "0";

        saveButton.textContent = uiText("Lưu khoản vay","Save loan");

        loanEditCancel.hidden = true;

        updateDateLimits();
    }

    function openLoanEdit(loan: Loan) {
        if (writing || !ready) return;

        editingLoan = loan;

        directionSelect.value = loan.direction;

        counterpartyInput.value =
            loan.counterparty;

        accountSelect.value =
            loan.accountId;
        principalInputCurrency = loan.currency;

        principalInput.value =
            moneyText(loan.principalMinor, loan.currency, currentLanguage());

        rateInput.value =
            String(loan.annualRateBps / 100);

        startInput.value =
            loan.startDate;

        dueInput.value =
            loan.dueDate ?? "";

        noteInput.value =
            loan.note;

        directionSelect.disabled = true;
        accountSelect.disabled = true;
        startInput.disabled = true;

        saveButton.textContent = uiText("Cập nhật khoản vay","Update loan");

        loanEditCancel.hidden = false;

        updateDateLimits();

        form.scrollIntoView({
            behavior: isMotionReduced() ? "instant" : "smooth",
            block: "center",
        });

        counterpartyInput.focus();

        status.textContent =
            uiText(`Đang chỉnh sửa: ${loan.counterparty}`, `Editing: ${loan.counterparty}`);
    }

    loanEditCancel.onclick = () => {
        if (writing) return;

        clearLoanEdit();

        status.textContent =
            uiText("Đã hủy chỉnh sửa.","Editing canceled.");
    };

    function readPaymentMoney(loan: Loan) {
        return parsePaymentMoneyInput({
            principal: plainMoneyText(paymentPrincipal.value, loan.currency),
            interest: plainMoneyText(paymentInterest.value, loan.currency),
            fee: plainMoneyText(paymentFee.value, loan.currency),
        }, loan.currency);
    }

    function updatePaymentTotal() {
        if (!selectedLoan) {
            paymentSave.disabled = true;
            return;
        }
        try {
            const payment = readPaymentMoney(selectedLoan);
            paymentTotalText.textContent =
                uiText(`Tổng thanh toán: ${formatMoney(payment.totalMinor, selectedLoan.currency)}`, `Total payment: ${formatMoney(payment.totalMinor, selectedLoan.currency)}`);
            if (payment.totalMinor > 0) {
                assertPaymentLimit(payment, maxPaymentPrincipalMinor);
            }
            paymentTotalText.style.color = "";
            paymentSave.disabled = writing || !ready || payment.totalMinor <= 0;
        } catch (error) {
            paymentTotalText.textContent = error instanceof Error ? localizedError(error) : uiText("Số tiền không hợp lệ.","Invalid amount.");
            paymentTotalText.style.color = "var(--negative)";
            paymentSave.disabled = true;
        }
    }

    function updatePaymentDateLimits() {
        if (!selectedLoan) return;

        const account = accounts.find(
            a => a.id === paymentAccount.value
        );

        paymentDate.min =
            account &&
                account.openingBalanceDate > selectedLoan.startDate
                ? account.openingBalanceDate
                : selectedLoan.startDate;

        paymentDate.max = today();
    }

    function openPayment(
        loan: Loan,
        payments: readonly LoanPayment[]
    ) {
        if (writing || !ready) return;

        selectedLoan = loan;

        editingPayment = null;

        paymentSave.textContent =
            uiText("Xác nhận thanh toán","Confirm payment");

        const summary = summarizeLoan(
            loan,
            payments
        );

        const borrowed =
            loan.direction === "borrowed";

        const money = (value: number) =>
            formatMoney(value, loan.currency);

        paymentForm.reset();

        paymentStatus.textContent = "";

        paymentTitle.textContent = borrowed
            ? uiText(`Trả nợ · ${loan.counterparty}`, `Repay loan · ${loan.counterparty}`)
            : uiText(`Thu hồi nợ · ${loan.counterparty}`, `Recover loan · ${loan.counterparty}`);

        paymentSummary.textContent =
            uiText(`Gốc còn lại: ${money(summary.remainingPrincipalMinor)} · `, `Remaining principal: ${money(summary.remainingPrincipalMinor)} · `) +
            uiText(`Lãi đã thanh toán: ${money(summary.interestPaidMinor)} · `, `Interest paid: ${money(summary.interestPaidMinor)} · `) +
            uiText(`Phí đã thanh toán: ${money(summary.feePaidMinor)}`, `Fees paid: ${money(summary.feePaidMinor)}`);

        maxPaymentPrincipalMinor = summary.remainingPrincipalMinor;

        paymentAccount.replaceChildren();

        for (const account of accounts) {
            if (account.currency !== loan.currency) continue;

            paymentAccount.add(
                walletOption(account)
            );
        }

        paymentAccount.value = loan.accountId;

        paymentDate.value = today();

        updatePaymentDateLimits();
        updatePaymentTotal();

        paymentHistory.replaceChildren();

        const history = payments
            .filter(p => p.loanId === loan.id)
            .sort((a, b) => b.date.localeCompare(a.date));

        for (const payment of history) {
            const item = document.createElement("li");

            item.textContent =
                `${displayDate(payment.date)} · ` +
                uiText(`Gốc: ${money(payment.principalMinor)} · `, `Principal: ${money(payment.principalMinor)} · `) +
                uiText(`Lãi: ${money(payment.interestMinor)} · `, `Interest: ${money(payment.interestMinor)} · `) +
                uiText(`Phí: ${money(payment.feeMinor)} · `, `Fees: ${money(payment.feeMinor)} · `) +
                uiText(`Tổng: ${money(paymentTotal(payment))}`, `Total: ${money(paymentTotal(payment))}`) +
                (payment.note ? ` · ${payment.note}` : "");

            const editButton =
                document.createElement("button");

            editButton.type = "button";
            editButton.textContent = uiText("Sửa","Edit");

            editButton.onclick = () => {
                if (writing) return;

                editingPayment = payment;

                paymentAccount.value =
                    payment.accountId;

                paymentPrincipal.value =
                    moneyText(payment.principalMinor, loan.currency, currentLanguage());

                paymentInterest.value =
                    moneyText(payment.interestMinor, loan.currency, currentLanguage());

                paymentFee.value =
                    moneyText(payment.feeMinor, loan.currency, currentLanguage());

                paymentDate.value =
                    payment.date;

                paymentNote.value =
                    payment.note;

                maxPaymentPrincipalMinor = safeAddMinor(
                    summary.remainingPrincipalMinor,
                    payment.principalMinor
                );

                paymentTitle.textContent =
                    uiText(`Sửa thanh toán · ${loan.counterparty}`, `Edit payment · ${loan.counterparty}`);

                paymentSave.textContent =
                    uiText("Cập nhật thanh toán","Update payment");

                paymentStatus.textContent =
                    uiText("Đang chỉnh sửa thanh toán.","Editing payment.");

                updatePaymentDateLimits();
                updatePaymentTotal();

                paymentPrincipal.focus();
            };

            const deleteButton =
                document.createElement("button");

            deleteButton.type = "button";
            deleteButton.textContent = uiText("Xóa","Delete");

            deleteButton.onclick = async () => {
                if (writing) return;

                const confirmed = await ask({title:uiText("Xóa lần thanh toán này?","Delete this payment?"),action:uiText("Xóa thanh toán","Delete payment"),text:[uiText("Số dư, dư nợ và báo cáo sẽ được tính lại.","Balances, debt and reports are recalculated."),uiText("Có thể khôi phục tại trang Lịch sử nếu dữ liệu liên quan vẫn hợp lệ.","It can be recovered from History if related data remain valid.")],details:[[uiText("Ngày","Date"),payment.date],[uiText("Tổng tiền","Total"),money(paymentTotal(payment))]],danger:true});

                if (!confirmed) return;

                writing = true;

                paymentSave.disabled = true;
                paymentCancel.disabled = true;
                saveButton.disabled = true;
                currencySelect.disabled = true;

                try {
                    await finance.mutateDebt(
                        loan,
                        {
                            kind: "deletePayment",
                            expected: payment,
                        },
                        today()
                    );

                    paymentDialog.close();

                    try {
                        await refresh();

                        status.textContent =
                            uiText("Đã xóa thanh toán.","Payment deleted.");

                    } catch {
                        status.textContent =
                            uiText("Đã xóa nhưng chưa tải lại được dữ liệu.","Deleted, but data refresh failed.");
                    }

                } catch (error) {
                    paymentStatus.textContent =
                        error instanceof Error ? localizedError(error) : uiText("Xóa thanh toán thất bại.","Payment deletion failed.");

                } finally {
                    writing = false;

                    paymentCancel.disabled = false;
                    updatePaymentTotal();
                    currencySelect.disabled = false;
                    saveButton.disabled = !ready;
                }
            };

            item.append(editButton, deleteButton);

            paymentHistory.append(item);
        }

        if (history.length === 0) {
            const item = document.createElement("li");

            item.textContent = uiText("Chưa có thanh toán.","No payments yet.");

            paymentHistory.append(item);
        }

        paymentDialog.showModal();
    }

    moneyField(principalInput, () => accounts.find(account => account.id === accountSelect.value)?.currency);
    for (const input of [paymentPrincipal, paymentInterest, paymentFee]) moneyField(input, () => selectedLoan?.currency);

    document.querySelector<HTMLButtonElement>("#payment-all")!.onclick = () => {
        if (!selectedLoan || writing) return;
        paymentPrincipal.value = moneyText(maxPaymentPrincipalMinor, selectedLoan.currency, currentLanguage());
        updatePaymentTotal();
    };

    paymentPrincipal.oninput = updatePaymentTotal;
    paymentInterest.oninput = updatePaymentTotal;
    paymentFee.oninput = updatePaymentTotal;

    paymentAccount.onchange = updatePaymentDateLimits;

    paymentCancel.onclick = () => {
        if (!writing) {
            paymentDialog.close();
        }
    };

    paymentDialog.addEventListener("cancel", event => {
        if (writing) {
            event.preventDefault();
        }
    });

    paymentDialog.addEventListener("close", () => {
        selectedLoan = null;
        editingPayment = null;
    });

    // The form steps back once there are loans to look at.
    const newLoan = document.querySelector<HTMLDetailsElement>("#loan-new")!;
    let opened = false;

    async function refresh() {
        const version = ++refreshVersion;

        ready = false;
        saveButton.disabled = true;

        const backup =
            await finance.getDebtSnapshot();

        if (version !== refreshVersion) return;

        accounts = backup.accounts;

        const previousAccount = accountSelect.value;

        accountSelect.replaceChildren();

        for (const account of accounts) {
            accountSelect.add(
                walletOption(account)
            );
        }

        if (accounts.some(a => a.id === previousAccount)) {
            accountSelect.value = previousAccount;
        }

        syncPrincipalCurrency();
        updateDateLimits();

        const currency =
            currencySelect.value as Account["currency"];

        const money = (value: number) =>
            formatMoney(value, currency);

        const loans = backup.loans
            .filter(loan => loan.currency === currency)
            .sort((a, b) =>
                b.startDate.localeCompare(a.startDate)
            );

        const accountMap = new Map(
            accounts.map(a => [a.id, a])
        );

        let payable = 0;
        let receivable = 0;

        list.replaceChildren();

        loanAlerts.replaceChildren();

        const currentDate = today();

        interestDate.min = currentDate;

        if (
            !interestDate.value ||
            interestDate.value < currentDate
        ) {
            interestDate.value = currentDate;
        }

        const estimateDate = interestDate.value;

        for (const loan of loans) {
            const summary = summarizeLoan(
                loan,
                backup.loanPayments
            );

            const interest = estimateLoanInterest(
                loan,
                backup.loanPayments,
                estimateDate
            );

            const maturity = getLoanMaturity(
                loan,
                backup.loanPayments,
                currentDate
            );

            const progressPercent =
                summary.principalPaidMinor /
                loan.principalMinor * 100;

            if (loan.direction === "borrowed") {
                payable = safeAddMinor(payable, summary.remainingPrincipalMinor);
            } else {
                receivable = safeAddMinor(receivable, summary.remainingPrincipalMinor);
            }

            if (
                maturity.status === "overdue" ||
                maturity.status === "dueToday" ||
                maturity.status === "dueSoon"
            ) {
                const item = document.createElement("li");

                const label =
                    loan.direction === "borrowed"
                        ? uiText("Nợ phải trả","Liabilities")
                        : uiText("Khoản phải thu","Receivables");

                item.textContent =
                    `${loan.counterparty} · ` +
                    `${label} · ` +
                    `${localizeLoanMaturity(maturity)} · ` +
                    uiText("Gốc còn lại: ", "Remaining principal: ") +
                    money(summary.remainingPrincipalMinor);

                item.style.color =
                    maturity.status === "dueSoon"
                        ? "var(--warning)"
                        : "var(--negative)";

                item.style.fontWeight = "bold";

                loanAlerts.append(item);
            }



            const paymentButton =
                document.createElement("button");

            paymentButton.type = "button"; paymentButton.className = "card-primary";

            paymentButton.textContent =
                loan.direction === "borrowed"
                    ? uiText("Trả nợ","Repay loan")
                    : uiText("Thu hồi nợ","Recover loan");

            paymentButton.onclick = () => {
                openPayment(
                    loan,
                    backup.loanPayments
                );
            };


            const editButton =
                document.createElement("button");

            editButton.type = "button";
            editButton.textContent = uiText("Sửa","Edit");

            editButton.onclick = () => {
                openLoanEdit(loan);
            };

            const deleteButton =
                document.createElement("button");

            deleteButton.type = "button";
            deleteButton.textContent = uiText("Xóa","Delete");

            deleteButton.onclick = async () => {
                if (writing || !ready || editingLoan) return;

                if (
                    backup.loanPayments.some(
                        p => p.loanId === loan.id
                    )
                ) {
                    status.textContent =
                        uiText("Không thể xóa khoản vay còn lịch sử thanh toán.","Cannot delete a loan with payment history.");

                    return;
                }

                const confirmed = await ask({title:uiText("Xóa khoản vay này?","Delete this loan?"),action:uiText("Xóa khoản vay","Delete loan"),text:[uiText("Khoản tiền ban đầu sẽ được loại khỏi số dư.","The original cash movement leaves the balance."),uiText("Có thể khôi phục tại trang Lịch sử nếu dữ liệu liên quan vẫn hợp lệ.","It can be recovered from History if related data remain valid.")],details:[[uiText("Đối tác","Counterparty"),loan.counterparty],[uiText("Tiền gốc","Principal"),money(loan.principalMinor)]],danger:true});

                if (!confirmed) return;

                writing = true;

                saveButton.disabled = true;
                currencySelect.disabled = true;

                try {
                    await finance.mutateDebt(
                        loan,
                        { kind: "deleteLoan" },
                        today()
                    );

                    try {
                        await refresh();

                        status.textContent =
                            uiText("Đã xóa khoản vay.","Loan deleted.");

                    } catch {
                        status.textContent =
                            uiText("Đã xóa nhưng chưa tải lại được dữ liệu.","Deleted, but data refresh failed.");
                    }

                } catch (error) {
                    reportError(error);

                } finally {
                    writing = false;

                    currencySelect.disabled = false;
                    saveButton.disabled = !ready;
                }
            };

            const late = maturity.status === "overdue" || maturity.status === "dueToday";

            for (const button of [editButton, deleteButton]) button.classList.add("quiet");

            deleteButton.classList.add("danger");

            // Nothing is left to pay, so the payment list is what remains of interest.
            if (summary.remainingPrincipalMinor === 0) {
                paymentButton.textContent = uiText("Xem thanh toán","View payments"); paymentButton.className = "quiet";
            }

            list.append(recordCard({
                title: loan.counterparty,
                about: [loan.direction === "borrowed" ? uiText("Mình vay","Borrowed") : uiText("Mình cho vay","Lent"), accountMap.get(loan.accountId)?.name ?? loan.accountId].join(" · "),
                badge: { text: localizeLoanMaturity(maturity), tone: late ? "bad" : maturity.status === "dueSoon" ? "warn" : maturity.status === "settled" ? "good" : undefined },
                main: { label: loan.direction === "borrowed" ? uiText("Còn phải trả","Still to pay") : uiText("Còn phải thu","Still to collect"), value: money(summary.remainingPrincipalMinor) },
                progress: { percent: progressPercent, label: uiText("Tiến độ hoàn trả gốc","Principal repayment progress"), tone: "good" },
                facts: [
                    [uiText("Tiền gốc","Principal"), money(loan.principalMinor)],
                    [loan.direction === "borrowed" ? uiText("Gốc đã trả","Principal paid") : uiText("Gốc đã thu","Principal collected"), `${money(summary.principalPaidMinor)} (${progressPercent.toFixed(1)}%)`],
                    [uiText("Bắt đầu","Started"), displayDate(loan.startDate)],
                    [uiText("Đáo hạn","Due"), loan.dueDate ? displayDate(loan.dueDate) : uiText("Không kỳ hạn","Flexible")],
                    ...(loan.annualRateBps || interest.interestPaidMinor ? [
                        [uiText("Lãi suất năm","Annual rate"), `${loan.annualRateBps / 100}%`],
                        [uiText("Lãi đã thanh toán","Interest paid"), money(interest.interestPaidMinor)],
                        [uiText("Lãi ước tính đến ","Estimated interest to ") + displayDate(estimateDate), money(interest.estimatedInterestMinor)],
                        [uiText("Lãi còn lại ước tính","Estimated interest left"), money(interest.estimatedUnpaidInterestMinor)],
                    ] as [string, string][] : []),
                ],
                note: loan.note || undefined,
                actions: [paymentButton, editButton, deleteButton],
            }));
        }

        totals.textContent =
            uiText(`Nợ gốc phải trả: ${money(payable)} · `, `Principal payable: ${money(payable)} · `) +
            uiText(`Gốc phải thu: ${money(receivable)} · `, `Principal receivable: ${money(receivable)} · `) +
            uiText(`Giá trị ròng khoản vay: ${money(safeSubtractMinor(receivable, payable))}`, `Net loan value: ${money(safeSubtractMinor(receivable, payable))}`);

        if (loanAlerts.children.length === 0) {
            const item = document.createElement("li");

            item.textContent =
                uiText("Không có khoản vay gốc sắp đến hạn hoặc quá hạn.","No outstanding principal due soon or overdue.");

            item.style.color = "var(--positive)";

            loanAlerts.append(item);
        }

        if (loans.length === 0) {
            list.append(h("p", { class: "muted", text: uiText("Chưa có khoản vay.","No loans yet.") }));
        }

        status.textContent = accounts.length === 0
            ? uiText("Hãy tạo tài khoản trước.", "Create an account first.")
            : "";

        if (!opened) { opened = true; newLoan.open = !backup.loans.length; }
        ready = accounts.length > 0;

        saveButton.disabled = writing || !ready;
    }

    function reportError(error: unknown) {
        status.textContent =
            error instanceof Error ? localizedError(error) : uiText("Thao tác thất bại.","Operation failed.");
    }

    paymentForm.onsubmit = async event => {
        event.preventDefault();

        const loan = selectedLoan;

        if (!loan || writing || !ready) return;

        try {
            const parsed = readPaymentMoney(loan);
            assertPaymentLimit(parsed, maxPaymentPrincipalMinor);
            const draft = createLoanPayment({
                loanId: loan.id,

                accountId:
                    paymentAccount.value,

                principalMinor:
                    parsed.principalMinor,

                interestMinor:
                    parsed.interestMinor,

                feeMinor:
                    parsed.feeMinor,

                date:
                    paymentDate.value,

                note:
                    paymentNote.value.trim(),
            });

            const original = editingPayment;

            const payment: LoanPayment = original
                ? {
                    ...draft,
                    id: original.id,
                }
                : draft;

            const total = paymentTotal(payment);

            const confirmed = await ask({title:loan.direction==="borrowed"?uiText("Ghi lần trả nợ này?","Record this repayment?"):uiText("Ghi lần thu nợ này?","Record this collection?"),text:uiText("Số dư tài khoản sẽ thay đổi.","The account balance will change."),details:[[uiText("Đối tác","Counterparty"),loan.counterparty],[uiText("Tổng tiền","Total"),formatMoney(total, loan.currency)]],action:uiText("Ghi vào sổ","Record")});

            if (!confirmed) return;

            writing = true;

            paymentSave.disabled = true;
            paymentCancel.disabled = true;
            saveButton.disabled = true;
            currencySelect.disabled = true;

            paymentStatus.textContent =
                uiText("Đang lưu thanh toán...","Saving payment...");

            if (original) {
                await finance.mutateDebt(
                    loan,
                    {
                        kind: "updatePayment",
                        expected: original,
                        next: payment,
                    },
                    today()
                );
            } else {
                await finance.saveLoanPayment(
                    payment,
                    loan,
                    today()
                );
            }

            paymentDialog.close();

            try {
                await refresh();

                status.textContent = original
                    ? uiText("Đã cập nhật thanh toán.", "Payment updated.")
                    : loan.direction === "borrowed"
                        ? uiText("Đã ghi nhận trả nợ.","Repayment recorded.")
                        : uiText("Đã ghi nhận thu hồi nợ.","Recovery recorded.");

            } catch {
                status.textContent =
                    uiText("Đã lưu thanh toán nhưng chưa tải lại được dữ liệu.","Payment saved, but data refresh failed.");
            }

        } catch (error) {
            paymentStatus.textContent =
                error instanceof Error ? localizedError(error) : uiText("Thanh toán thất bại.","Payment failed.");

        } finally {
            writing = false;

            paymentCancel.disabled = false;
            updatePaymentTotal();
            currencySelect.disabled = false;
            saveButton.disabled = !ready;
        }
    };

    currencySelect.onchange = () => {
        void refresh().catch(reportError);
    };

    interestDate.onchange = () => {
        if (!writing) {
            void refresh().catch(reportError);
        }
    };

    form.onsubmit = async (event) => {
        event.preventDefault();

        if (writing || !ready) return;

        try {
            const account = accounts.find(
                a => a.id === accountSelect.value
            );

            if (!account) {
                throw new Error(uiText("Hãy chọn tài khoản.","Select an account."));
            }

            const draft = createLoan({
                direction:
                    directionSelect.value as LoanDirection,

                counterparty:
                    counterpartyInput.value.trim(),

                accountId: account.id,

                currency: account.currency,

                principalMinor:
                    readMoney(principalInput.value, account.currency),

                annualRateBps:
                    parseRateBps(rateInput.value),

                startDate: startInput.value,

                dueDate: dueInput.value || undefined,

                note: noteInput.value.trim(),
            });

            const original = editingLoan;

            const loan: Loan = original
                ? {
                    ...draft,
                    id: original.id,
                }
                : draft;

            const confirmed = await ask({title:original?uiText("Cập nhật khoản vay?","Update this loan?"):uiText("Tạo khoản vay?","Create this loan?"),text:uiText("Số dư và dư nợ có thể thay đổi.","Balances and debt may change."),details:[[uiText("Đối tác","Counterparty"),loan.counterparty],[uiText("Tiền gốc","Principal"),formatMoney(loan.principalMinor, loan.currency)]],action:original?uiText("Cập nhật","Update"):uiText("Tạo khoản vay","Create loan")});

            if (!confirmed) return;

            writing = true;
            saveButton.disabled = true;
            currencySelect.disabled = true;

            if (original) {
                await finance.mutateDebt(
                    original,
                    {
                        kind: "updateLoan",
                        next: loan,
                    },
                    today()
                );
            } else {
                await finance.saveLoan(loan, today());
            }

            clearLoanEdit();

            currencySelect.value = loan.currency;

            try {
                await refresh();

                status.textContent = original
                    ? uiText("Đã cập nhật khoản vay.","Loan updated.")
                    : uiText("Đã tạo khoản vay thành công.","Loan created.");

            } catch {
                status.textContent =
                    uiText("Đã lưu khoản vay nhưng chưa tải lại được dữ liệu.","Loan saved, but data refresh failed.");
            }

        } catch (error) {
            reportError(error);

        } finally {
            writing = false;
            currencySelect.disabled = false;
            saveButton.disabled = !ready;
        }
    };

    await refresh();
}

start().catch(error => {
    status.textContent =
        error instanceof Error ? localizedError(error) : uiText("Không mở được database.","Could not open database.");
});