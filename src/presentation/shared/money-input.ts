import type { CurrencyCode } from "../../domain/finance/currency";
import { parseMoney, sumMinor } from "../../domain/finance/money.js";
import { DomainError } from "../../domain/finance/errors.js";

export type MoneyInputMode = "signed" | "nonNegative" | "positive";

export function parseMoneyInput(
    value: unknown,
    currency: CurrencyCode,
    mode: MoneyInputMode = "positive"
): number {
    if (typeof value !== "string") throw new DomainError("MONEY_FORMAT");
    const amount = parseMoney(value, currency);
    if (mode === "positive" && amount <= 0) {
        throw new DomainError("INVALID_AMOUNT", "Số tiền phải lớn hơn 0.");
    }
    if (mode === "nonNegative" && amount < 0) {
        throw new DomainError("INVALID_AMOUNT", "Số tiền không được âm.");
    }
    return amount;
}

export interface PaymentMoneyInput {
    principal: unknown;
    interest: unknown;
    fee: unknown;
}

export interface ParsedPaymentMoney {
    principalMinor: number;
    interestMinor: number;
    feeMinor: number;
    totalMinor: number;
}

export function parsePaymentMoneyInput(input: PaymentMoneyInput, currency: CurrencyCode): ParsedPaymentMoney {
    const principalMinor = parseMoneyInput(input.principal, currency, "nonNegative");
    const interestMinor = parseMoneyInput(input.interest, currency, "nonNegative");
    const feeMinor = parseMoneyInput(input.fee, currency, "nonNegative");
    return {
        principalMinor,
        interestMinor,
        feeMinor,
        totalMinor: sumMinor([principalMinor, interestMinor, feeMinor]),
    };
}

export function assertPaymentLimit(payment: ParsedPaymentMoney, maxPrincipalMinor: number): void {
    if (!Number.isSafeInteger(maxPrincipalMinor) || maxPrincipalMinor < 0) {
        throw new DomainError("INVALID_AMOUNT");
    }
    if (payment.totalMinor <= 0) {
        throw new DomainError("INVALID_AMOUNT", "Tổng thanh toán phải lớn hơn 0.");
    }
    if (payment.principalMinor > maxPrincipalMinor) {
        throw new DomainError("INVALID_AMOUNT", "Tiền gốc thanh toán vượt quá dư nợ còn lại.");
    }
}
