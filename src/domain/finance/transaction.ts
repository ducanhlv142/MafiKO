import type { RecordMetadata } from "./record-metadata";
import { isValidRecordMetadata } from "./record-metadata.js";
import type { Account } from "./account";

import {
  isCategoryIdForKind,
} from "./category-catalog.js";

import { DomainError } from "./errors.js";

import {
  isNonEmptyString,
  isPositiveMinor,
  isISODate,
} from "./validation.js";

export interface TransactionAllocation {
  categoryId?: string;
  amountMinor: number;
}

export interface Transaction extends RecordMetadata {

  id: string;

  accountId: Account["id"];

  kind: "income" | "expense";

  amountMinor: number;

  date: string;

  note: string;

  categoryId?: string;
  // Refunds are positive stored amounts with reversed expense cash flow.
  refundOfId?: string;
  allocations?: TransactionAllocation[];
}

export function isValidTransaction(
  value: unknown
): value is Transaction {

  if (!isValidRecordMetadata(value)) {
    return false;
  }

  const entry = value as Transaction;

  if (
    entry.kind !== "income" &&
    entry.kind !== "expense"
  ) {
    return false;
  }

  if (entry.refundOfId !== undefined && (
    entry.kind !== "expense" || !isNonEmptyString(entry.refundOfId) ||
    entry.refundOfId === entry.id || entry.allocations !== undefined
  )) return false;
  if (entry.allocations !== undefined) {
    if (!Array.isArray(entry.allocations) || entry.allocations.length < 2 ||
        entry.allocations.length > 100 || entry.categoryId !== undefined) return false;
    const keys = new Set<string | undefined>();
    let total = 0n;
    for (const part of entry.allocations) {
      if (!part || typeof part !== "object" || !isPositiveMinor(part.amountMinor) ||
          (part.categoryId !== undefined && !isCategoryIdForKind(part.categoryId, entry.kind)) ||
          keys.has(part.categoryId)) return false;
      keys.add(part.categoryId);
      total += BigInt(part.amountMinor);
    }
    if (!isPositiveMinor(entry.amountMinor) || total !== BigInt(entry.amountMinor)) return false;
  }
  return (

    isNonEmptyString(entry.id) &&

    isNonEmptyString(entry.accountId) &&

    isPositiveMinor(entry.amountMinor) &&

    isISODate(entry.date) &&

    typeof entry.note === "string" &&

    (
      entry.categoryId === undefined ||

      isCategoryIdForKind(
        entry.categoryId,
        entry.kind
      )
    )
  );
}

export function toMovement(
  transaction: Transaction
): number {

  if (!isValidTransaction(transaction)) {

    throw new DomainError(
      "INVALID_TRANSACTION"
    );
  }

  return transaction.kind === "expense" && transaction.refundOfId === undefined
    ? -transaction.amountMinor
    : transaction.amountMinor;
}