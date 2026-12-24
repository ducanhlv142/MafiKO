import type { AccountMutationCommand } from "../../application/commands/account-mutation";
import type { Account } from "../../domain/finance/account";
import { isValidAccount } from "../../domain/finance/account.js";
import { walletUse } from "../../domain/finance/account-lifecycle.js";
import { DomainError } from "../../domain/finance/errors.js";
import { sameRecordState, stampCreatedRecord, stampUpdatedRecord } from "../../domain/finance/record-metadata.js";
import type { Transaction } from "../../domain/finance/transaction";
import { isValidTransaction } from "../../domain/finance/transaction.js";
import { BACKUP_STORES, requestBackup } from "../../storage/backup.js";
import { addWithHistory, deleteWithHistory, updateWithHistory } from "../../storage/record-history.js";

/** Every rule is checked against the ledger inside the same transaction that writes. */
export function mutateAccount(db: IDBDatabase, command: AccountMutationCommand): Promise<void> {
    const input = structuredClone(command);
    return new Promise((resolve, reject) => {
        const tx = db.transaction([...BACKUP_STORES], "readwrite"), request = requestBackup(tx);
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Không lưu được ví."));
        request.last.onsuccess = () => {
            try {
                const ledger = request.read(), current = ledger.accounts.find(account => account.id === input.expected.id);
                if (!current) throw new DomainError("ACCOUNT_NOT_FOUND");
                if (!sameRecordState(current, input.expected)) throw new DomainError("RECORD_CONFLICT");
                const use = walletUse(ledger, current.id), now = new Date().toISOString();
                const change = (values: Partial<Account>, drop?: "status") => {
                    const next: Account = { ...current, ...values };
                    if (drop) delete next.status;
                    if (!isValidAccount(next) || next.name.length > 60) throw new DomainError("INVALID_ACCOUNT");
                    updateWithHistory(tx, "accounts", current, stampUpdatedRecord(current, next, now));
                };
                if (input.type === "account.rename") { change({ name: input.name.trim() }); return; }
                if (input.type === "account.delete") {
                    if (use.records) throw new DomainError("ACCOUNT_IN_USE");
                    deleteWithHistory(tx, "accounts", current); return;
                }
                if (input.type === "account.setStatus") {
                    if (input.status === undefined) { change({}, "status"); return; }
                    if (input.status === "closed" && use.balanceMinor !== 0) throw new DomainError("ACCOUNT_NOT_EMPTY");
                    if (input.status === "closed" && use.activeSchedules) throw new DomainError("ACCOUNT_SCHEDULED");
                    change({ status: input.status }); return;
                }
                if (current.kind === "credit_card" || use.balanceMinor <= 0) throw new DomainError("INVALID_AMOUNT");
                if (use.activeSchedules) throw new DomainError("ACCOUNT_SCHEDULED");
                const entry: Transaction = { id: input.entryId, accountId: current.id, kind: "expense", amountMinor: use.balanceMinor, date: input.date, note: input.note };
                if (!isValidTransaction(entry)) throw new DomainError("INVALID_TRANSACTION");
                if (entry.date < current.openingBalanceDate) throw new DomainError("INVALID_DATE");
                addWithHistory(tx, "transactions", stampCreatedRecord(entry, now));
                change({ status: "closed" });
            } catch (error) { failure = error; tx.abort(); }
        };
    });
}
