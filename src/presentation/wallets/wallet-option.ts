import type { Account } from "../../domain/finance/account";
import { isUsable } from "../../domain/finance/account-lifecycle.js";
import { uiText } from "../shared/workspace-localization.js";

export const walletState = (account: Account): string => account.status === "closed" ? uiText("Đã đóng", "Closed") : account.status === "frozen" ? uiText("Tạm khóa", "Frozen") : "";
/** A locked wallet stays visible in lists, so old records can be shown, but cannot be picked for new ones. */
export function walletOption(account: Account, selectable = isUsable(account)): HTMLOptionElement {
    const state = walletState(account), option = new Option(account.name + " · " + account.currency + (state ? " (" + state + ")" : ""), account.id);
    option.disabled = !selectable;
    return option;
}
