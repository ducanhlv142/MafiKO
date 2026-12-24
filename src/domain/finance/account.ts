import type { RecordMetadata } from "./record-metadata";
import { isValidRecordMetadata } from "./record-metadata.js";
import type {
  SupportedCurrencyCode,
} from "./currency";
import { isValidCurrency } from "./currency.js";

import {
  isNonEmptyString,
  isISODate,
  isSafeMinor,
} from "./validation.js";

export type AccountKind =
  typeof accountKinds[number];

export const accountStatuses = ["frozen", "closed"] as const;
export type AccountStatus = typeof accountStatuses[number];

export interface Account extends RecordMetadata {
  id: string;
  name: string;
  kind: AccountKind;

  currency: SupportedCurrencyCode;

  openingBalanceMinor: number;
  openingBalanceDate: string;
  /** Absent while in use. Frozen: money is still there but cannot move. Closed: no longer used. */
  status?: AccountStatus;
}

export const accountKinds = [
  "cash",
  "bank",
  "e_wallet",
  "credit_card",
] as const;

export function isValidAccountKind(
  value: unknown
): value is AccountKind {

  return (
    typeof value === "string" &&
    (accountKinds as readonly string[])
      .includes(value)
  );
}

export function isValidAccount(
  value: unknown
): value is Account {

  if (!isValidRecordMetadata(value)) {
    return false;
  }

  const account = value as Account;

  return (
    isNonEmptyString(account.id) &&
    isNonEmptyString(account.name) &&
    isValidAccountKind(account.kind) &&
    isValidCurrency(account.currency) &&
    isSafeMinor(account.openingBalanceMinor) &&
    isISODate(account.openingBalanceDate) &&
    (account.status === undefined || accountStatuses.includes(account.status))
  );
}