import type { Account, AccountStatus } from "../../domain/finance/account";
export type AccountMutationCommand =
    | { type: "account.rename"; expected: Account; name: string }
    | { type: "account.setStatus"; expected: Account; status: AccountStatus | undefined }
    /** The money cannot be recovered: records it as an expense and closes the wallet, together or not at all. */
    | { type: "account.writeOff"; expected: Account; entryId: string; date: string; note: string }
    | { type: "account.delete"; expected: Account };
