import type { AccountMutationCommand } from "../../application/commands/account-mutation";
import type { Account } from "../../domain/finance/account";
import type { WalletUse } from "../../domain/finance/account-lifecycle";
import { balanceCorrection } from "../../domain/finance/account-lifecycle.js";
import { ask } from "../shared/ask.js";
import { askMoney } from "../shared/ask-money.js";
import { h, localDate } from "../shared/dom.js";
import { formatDisplayMoney, localizedError } from "../shared/localization.js";
import { uiIcon } from "../shared/ui-icons.js";
import { uiText } from "../shared/workspace-localization.js";

/** Rename, freeze, close or delete one wallet. Each choice says what happens to the money and the history. */
export function manageWallet(account: Account, use: WalletUse, apply: (command: AccountMutationCommand) => Promise<void>, record: (kind: "income" | "expense", amountMinor: number) => Promise<void>, done: (message: string) => void): void {
    document.getElementById("wallet-dialog")?.remove();
    const money = formatDisplayMoney(use.balanceMinor, account.currency), card = account.kind === "credit_card", subject: [string, string][] = [[uiText("Ví", "Wallet"), account.name], [card ? uiText("Dư nợ", "Debt") : uiText("Số dư", "Balance"), money]];
    const close = h("button", { type: "button", class: "icon-button language-close", "aria-label": uiText("Đóng bảng này", "Close this panel") }, uiIcon("close"));
    const name = h("input", { id: "wallet-name", required: true, maxlength: 60, value: account.name, autocomplete: "off" });
    const save = h("button", { type: "submit", text: uiText("Lưu tên", "Save name") });
    const rename = h("form", { id: "wallet-rename" }, h("label", { for: "wallet-name", text: uiText("Tên ví", "Wallet name") }), h("div", { class: "wallet-rename-row" }, name, save));
    const status = h("p", { id: "wallet-status", role: "status" }), choices = h("div", { class: "wallet-choices" });
    const dialog = h("dialog", { id: "wallet-dialog", class: "language-dialog wallet-dialog", "aria-labelledby": "wallet-title" }, h("h2", { id: "wallet-title", text: uiText("Quản lý ví", "Manage wallet") }), close,
        h("p", { class: "wallet-now" }, h("span", { text: subject[1][0] }), h("strong", { class: "num private-amount", "data-essential": card && use.balanceMinor !== 0, text: money })), rename, choices, status);
    document.body.append(dialog);
    close.onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove());

    let busy = false;
    async function run(command: AccountMutationCommand | (() => Promise<void>), message: string): Promise<void> {
        if (busy) return;
        busy = true;
        try { await (typeof command === "function" ? command() : apply(command)); dialog.close(); done(message); }
        catch (error) { status.textContent = localizedError(error); }
        finally { busy = false; }
    }
    rename.onsubmit = event => {
        event.preventDefault();
        const next = name.value.trim();
        if (!next || next === account.name) { status.textContent = uiText("Hãy nhập tên mới.", "Enter a new name."); name.focus(); return; }
        void run({ type: "account.rename", expected: account, name: next }, uiText("Đã đổi tên ví.", "Wallet renamed."));
    };
    /** One choice: what it is for, why it may be unavailable, and the button. */
    function choice(id: string, title: string, text: string, label: string, action: () => void, blocked?: string | Node, danger = false): void {
        const button = h("button", { type: "button", id, class: danger ? "danger" : undefined, "aria-describedby": id + "-text", disabled: !!blocked, text: label });
        button.onclick = action;
        choices.append(h("section", { class: "wallet-choice" }, h("div", {}, h("h3", { text: title }), h("p", { id: id + "-text" }, text, ...(blocked ? [h("br"), blocked] : []))), button));
    }
    const link = (text: string, label: string, href: string) => h("span", { class: "wallet-blocked" }, text + " ", h("a", { href, text: label }));
    const scheduled = use.activeSchedules ? link(uiText(`Còn ${use.activeSchedules} lịch định kỳ đang chạy.`, `${use.activeSchedules} schedules still run.`), uiText("Xem lịch định kỳ", "Open schedules"), "/recurring.html") : undefined;
    if (account.status) choice("wallet-reopen", uiText("Dùng lại ví", "Use it again"), uiText("Ví hiện lại khi ghi thu chi và chuyển tiền.", "It can be picked again for transactions and transfers."), uiText("Mở lại", "Reopen"),
        () => void run({ type: "account.setStatus", expected: account, status: undefined }, uiText("Đã mở lại ví.", "Wallet reopened.")));
    if (!account.status) choice("wallet-reconcile", uiText("Khớp số dư thực tế", "Match the real balance"), card ? uiText("Khi dư nợ trong sổ khác sao kê. Nhập số đúng, MafiKO ghi phần chênh lệch.", "When the recorded debt differs from the statement. Enter the right amount and MafiKO records the difference.") : uiText("Khi số trong sổ khác số tiền thật. Nhập số đúng, MafiKO ghi phần chênh lệch.", "When the ledger differs from the money you really have. Enter the right amount and MafiKO records the difference."), uiText("Khớp số dư", "Match balance"), async () => {
        const actual = await askMoney({ title: uiText(`${account.name} hiện có bao nhiêu?`, `How much is in ${account.name} now?`), label: card ? uiText("Dư nợ đúng", "Real debt") : uiText("Số dư đúng", "Real balance"), currency: account.currency, mode: "signed", details: [[uiText("Trong sổ", "In the ledger"), money]], action: uiText("Tiếp tục", "Continue") });
        if (actual === undefined) return;
        const correction = balanceCorrection(account, use.balanceMinor, actual);
        if (!correction) { status.textContent = uiText("Số dư đã khớp, không cần ghi gì.", "The balance already matches; nothing to record."); return; }
        const amount = formatDisplayMoney(correction.amountMinor, account.currency), spent = correction.kind === "expense";
        // The difference becomes an ordinary record, so it is said plainly before anything is written.
        if (!await ask({ title: spent ? uiText(`Ghi thêm khoản chi ${amount}?`, `Record an expense of ${amount}?`) : uiText(`Ghi thêm khoản thu ${amount}?`, `Record income of ${amount}?`), text: uiText("Khoản này mang tên “Khớp số dư” và tính vào báo cáo hôm nay. Nếu nhớ ra đã tiêu gì, hãy sửa lại sau.", "It is named “Balance match” and counts in today's report. If you remember what it was, edit it later."), details: [[uiText("Trong sổ", "In the ledger"), money], [uiText("Thực tế", "Really"), formatDisplayMoney(actual, account.currency)]], action: uiText("Ghi vào sổ", "Record") })) return;
        void run(() => record(correction.kind, correction.amountMinor), uiText(`Đã khớp số dư của ${account.name}.`, `${account.name} now matches.`));
    });
    if (!account.status) choice("wallet-freeze", uiText("Tạm khóa", "Freeze"), uiText("Khi ví hoặc thẻ đang bị khóa. Tiền vẫn tính vào tài sản, nhưng không ghi mới được cho tới khi mở lại.", "For a wallet or card that is blocked. The money still counts, but nothing new can be recorded until you reopen it.") + (use.activeSchedules ? " " + uiText(`${use.activeSchedules} lịch định kỳ sẽ không ghi được.`, `${use.activeSchedules} schedules will not post.`) : ""), uiText("Tạm khóa", "Freeze"),
        () => void run({ type: "account.setStatus", expected: account, status: "frozen" }, uiText("Đã tạm khóa ví.", "Wallet frozen.")));
    if (account.status !== "closed") {
        choice("wallet-close", uiText("Đóng ví", "Close"), uiText("Khi không dùng nữa. Lịch sử và báo cáo cũ giữ nguyên.", "When you no longer use it. History and past reports stay."), uiText("Đóng ví", "Close wallet"),
            async () => { if (await ask({ title: uiText("Đóng ví này?", "Close this wallet?"), text: uiText("Ví chuyển xuống mục đã đóng và không hiện khi ghi mới. Mở lại lúc nào cũng được.", "It moves to the closed list and is not offered for new records. You can reopen it at any time."), details: subject, action: uiText("Đóng ví", "Close wallet") })) void run({ type: "account.setStatus", expected: account, status: "closed" }, uiText("Đã đóng ví.", "Wallet closed.")); },
            use.balanceMinor !== 0 ? account.status === "frozen" ? h("span", { class: "wallet-blocked", text: uiText("Ví còn số dư. Mở lại để chuyển tiền đi, hoặc ghi mất bên dưới.", "It still has a balance. Reopen it to move the money, or record the loss below.") }) : link(card ? uiText("Còn dư nợ.", "There is still debt.") : uiText("Ví còn số dư.", "It still has a balance."), uiText("Chuyển hết tiền trước", "Move the balance first"), "/transactions.html") : scheduled);
        if (!card && use.balanceMinor > 0) choice("wallet-write-off", uiText("Không lấy lại được tiền", "The money is lost"), uiText("Ghi toàn bộ số dư thành một khoản chi hôm nay rồi đóng ví. Tổng tài sản sẽ giảm đúng số đó.", "Records the whole balance as an expense today, then closes the wallet. Your net worth falls by that amount."), uiText("Ghi mất và đóng", "Record loss and close"),
            async () => { if (await ask({ title: uiText("Ghi mất số tiền này?", "Record this money as lost?"), text: uiText("Một khoản chi hôm nay sẽ đưa số dư về 0 và ví được đóng. Nếu lấy lại được tiền, bạn mở lại ví rồi xóa khoản chi đó.", "An expense dated today brings the balance to zero and the wallet is closed. If the money comes back, reopen the wallet and delete that expense."), details: subject, action: uiText("Ghi mất và đóng", "Record loss and close"), danger: true }))
                void run({ type: "account.writeOff", expected: account, entryId: crypto.randomUUID(), date: localDate(), note: uiText("Không lấy lại được tiền: ", "Money lost: ") + account.name }, uiText("Đã ghi mất và đóng ví.", "Loss recorded and wallet closed.")); }, scheduled, true);
    }
    choice("wallet-delete", uiText("Xóa hẳn", "Delete"), uiText("Chỉ dành cho ví tạo nhầm, chưa có giao dịch nào.", "Only for a wallet created by mistake, with no records."), uiText("Xóa ví", "Delete wallet"),
        async () => { if (await ask({ title: uiText("Xóa ví này?", "Delete this wallet?"), text: uiText("Số dư đầu kỳ cũng bị bỏ khỏi tổng tài sản. Có thể khôi phục trong Lịch sử.", "Its opening balance leaves your net worth. It can be recovered from History."), details: subject, action: uiText("Xóa ví", "Delete wallet"), danger: true })) void run({ type: "account.delete", expected: account }, uiText("Đã xóa ví.", "Wallet deleted.")); },
        use.records ? h("span", { class: "wallet-blocked", text: uiText(`Ví đã có ${use.records} bản ghi nên không xóa được. Hãy đóng ví để giữ lịch sử.`, `It has ${use.records} records, so it cannot be deleted. Close it to keep the history.`) }) : undefined, true);
    dialog.showModal();
    close.focus();
}
