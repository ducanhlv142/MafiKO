import { FinanceService } from "../application/services/finance-service.js";
import type { FinanceSnapshot } from "../application/queries/finance-snapshot";
import type { Account } from "../domain/finance/account";
import { isUsable } from "../domain/finance/account-lifecycle.js";
import { createCategoryCatalog } from "../domain/finance/category-catalog.js";
import { DomainError } from "../domain/finance/errors.js";
import { createLedgerView } from "../domain/finance/ledger-view.js";
import { summarizeMonth } from "../domain/finance/monthly-summary.js";
import type { Transaction } from "../domain/finance/transaction";
import { createTransfer } from "../domain/finance/transfer.js";
import type { Transfer } from "../domain/finance/transfer";
import { IndexedDbFinanceRepository } from "../infrastructure/indexeddb/finance-repository.js";
import { arrangeChoices } from "../presentation/categories/category-choices.js";
import { allowNewCategory, asCategoryTree } from "../presentation/categories/category-picker.js";
import { filterHistory, historyRows, historyTotals, oftenUsed, recentNotes, searchable } from "../presentation/ledger/history-rows.js";
import type { HistoryFilter, HistoryRow } from "../presentation/ledger/history-rows";
import { drawHistory, rowSearchText, rowText, totalsText } from "../presentation/ledger/history-view.js";
import type { RowNames } from "../presentation/ledger/history-view";
import { ask } from "../presentation/shared/ask.js";
import { populateCategorySelect } from "../presentation/shared/category-select.js";
import { h, localDate as today } from "../presentation/shared/dom.js";
import { currentLanguage, formatBusinessDate, formatDisplayMoney as formatMoney, localizedError } from "../presentation/shared/localization.js";
import { onNewDay } from "../presentation/shared/new-day.js";
import { moneyText, readMoney } from "../presentation/shared/money-entry.js";
import { moneyField } from "../presentation/shared/money-field.js";
import { hideToast, onScreen, toast } from "../presentation/shared/toast.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { walletOption } from "../presentation/wallets/wallet-option.js";
import { createBackup } from "./backup.js";
import { openDatabase } from "./database.js";
import { recoverDeletedRecord } from "./recover-record.js";

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const language = currentLanguage(), PAGE = 60, LAST_WALLET = "mafiko.preferences.lastWallet";
const accountSelect = find<HTMLSelectElement>("#account"), form = find<HTMLFormElement>("#entry"), transferForm = find<HTMLFormElement>("#transfer-form");
const kindSelect = form.querySelector<HTMLSelectElement>('select[name="kind"]')!, categorySelect = find<HTMLSelectElement>("#entry-category");
const dateInput = find<HTMLInputElement>("#date"), save = find<HTMLButtonElement>("#save"), balance = find("#balance"), status = find("#status"), undoButton = find<HTMLButtonElement>("#undo");
const amountOf = (target: HTMLFormElement) => target.querySelector<HTMLInputElement>('[name="amount"]')!;
const noteOf = (target: HTMLFormElement) => target.querySelector<HTMLInputElement>('[name="note"]')!;
const failure = (error: unknown, vi: string, en: string) => error instanceof Error ? localizedError(error) : uiText(vi, en);
const readKind = (select: HTMLSelectElement) => select.value === "income" ? "income" as const : "expense" as const;

/** Reports an outcome. A change that can be taken back offers that right where it is announced. */
function say(text: string, undo?: () => Promise<void>): void {
    status.textContent = text; undoButton.hidden = !undo;
    const act = undo && (() => { hideToast(); undoButton.hidden = true; void undo(); });
    undoButton.onclick = act ?? null; hideToast();
    // On a phone the form's status line is often off screen; the way back must not be.
    if (text) window.setTimeout(() => { if (status.textContent === text && !onScreen(status)) toast(text, act && { text: uiText("Hoàn tác", "Undo"), act }); }, 80);
}
function reportReadError(): void { say(uiText("Không đọc được sổ giao dịch. Hãy tải lại trang.", "Could not read ledger. Reload the page.")); }

async function start() {
    const db = await openDatabase(), finance = new FinanceService(new IndexedDbFinanceRepository(db));
    let catalog = createCategoryCatalog(await finance.listCategories()), snapshot: FinanceSnapshot | undefined, rows: HistoryRow[] = [];
    const accounts = await finance.listAccounts(), byId = new Map(accounts.map(account => [account.id, account])), usable = accounts.filter(isUsable);
    const names = (): RowNames => ({ accounts: byId, catalog });
    const query = new URLSearchParams(location.search);

    // ---- New records ----
    const updateCategories = () => populateCategorySelect(categorySelect, catalog, readKind(kindSelect));
    const mode = find("#entry-mode");
    const modes = ([["expense", uiText("Chi", "Expense")], ["income", uiText("Thu", "Income")], ["transfer", uiText("Chuyển", "Transfer")]] as const).map(([value, text]) => {
        const input = h("input", { type: "radio", name: "entry-mode", value });
        input.onchange = () => { if (value !== "transfer") { kindSelect.value = value; updateCategories(); fillNotes(); } showMode(); };
        mode.append(h("label", {}, input, h("span", { text })));
        return input;
    });
    mode.setAttribute("role", "radiogroup"); mode.setAttribute("aria-label", uiText("Loại giao dịch", "Transaction type"));
    function showMode(): void {
        const moving = modes[2].checked; form.hidden = moving; transferForm.hidden = !moving;
        if (!moving) for (const input of modes) input.checked = input.value === kindSelect.value;
    }
    kindSelect.onchange = () => { modes[2].checked = false; updateCategories(); fillNotes(); showMode(); };
    updateCategories(); showMode();
    allowNewCategory(categorySelect, async name => {
        const kind = readKind(kindSelect), known = new Set((await finance.listCategories()).map(item => item.id));
        await finance.createCategory(kind, name);
        const records = await finance.listCategories(), record = records.find(item => !known.has(item.id) && item.kind === kind);
        if (!record) throw new DomainError("CATEGORY_NOT_FOUND");
        catalog = createCategoryCatalog(records); updateCategories(); fillCategoryFilter();
        say(uiText(`Đã tạo danh mục ${name}. Muốn đưa vào nhóm nào thì sửa ở trang Danh mục.`, `Created category ${name}. To put it in a group, edit it on the Categories page.`));
        return record.id;
    });

    for (const account of [...usable, ...accounts.filter(account => !isUsable(account))]) accountSelect.add(walletOption(account));
    if (!accounts.length) {
        // Nothing here works without a wallet, so the page offers only the step that comes first.
        find("#month-report").hidden = true;
        find(".ledger-layout").replaceWith(h("section", { class: "workspace-panel ledger-start" }, h("h2", { text: uiText("Thêm ví trước đã", "Add a wallet first") }), h("p", { text: uiText("Mỗi khoản thu chi thuộc về một ví: tiền mặt, ngân hàng, ví điện tử hoặc thẻ. Tạo một ví rồi quay lại đây để ghi.", "Every record belongs to a wallet: cash, a bank account, an e-wallet or a card. Create one, then come back to record.") }), h("a", { class: "button-link card-primary", href: "./account-demo.html", text: uiText("Thêm ví", "Add a wallet") })));
        return;
    }
    if (!usable.length) {
        say(uiText("Mọi ví đang tạm khóa hoặc đã đóng. Mở lại một ví để ghi giao dịch.", "Every wallet is frozen or closed. Reopen one to record transactions."));
        status.append(" ", h("a", { href: "./account-demo.html", text: uiText("Mở trang Tài khoản", "Open Accounts") }));
    }
    const remembered = query.get("wallet") ?? localStorage.getItem(LAST_WALLET);
    if (usable.some(account => account.id === remembered)) accountSelect.value = remembered!;
    const selectedAccount = (): Account | undefined => usable.find(account => account.id === accountSelect.value);
    const code = () => selectedAccount()?.currency;
    moneyField(amountOf(form), code); moneyField(amountOf(transferForm), code);

    const transferDate = find<HTMLInputElement>("#transfer-date"), destination = find<HTMLSelectElement>("#transfer-to"), transferSave = find<HTMLButtonElement>("#transfer-save");
    dateInput.value = dateInput.max = transferDate.value = transferDate.max = today();
    const yesterday = () => { const day = new Date(); day.setDate(day.getDate() - 1); return today(day); };
    const shortcuts = ([[uiText("Hôm nay", "Today"), () => today()], [uiText("Hôm qua", "Yesterday"), yesterday]] as const).map(([text, day]) => {
        const button = h("button", { type: "button", class: "quiet", text });
        button.onclick = () => { dateInput.value = day(); showDate(); };
        return { button, day };
    });
    find("#date-shortcuts").append(...shortcuts.map(item => item.button));
    function showDate(): void { for (const { button, day } of shortcuts) button.setAttribute("aria-pressed", String(dateInput.value === day())); }
    dateInput.onchange = showDate; showDate();
    onNewDay((now, before) => {
        // "Today" moves on with the calendar; a day chosen on purpose stays.
        for (const input of [dateInput, transferDate]) { input.max = now; if (input.value === before) input.value = now; }
        showDate(); if (snapshot) renderHistory();
    });

    let savingTransfer = false;
    function updateDestinations(): void {
        const source = selectedAccount(), previous = destination.value, options = usable.filter(account => account.id !== source?.id && account.currency === source?.currency);
        destination.replaceChildren(...options.map(account => walletOption(account)));
        if (options.some(account => account.id === previous)) destination.value = previous;
        save.disabled = !source; transferSave.disabled = savingTransfer || !source || !options.length;
        if (!options.length) destination.add(new Option(uiText("Cần thêm tài khoản cùng loại tiền", "Another account in the same currency is required"), ""));
    }
    updateDestinations();

    // Notes used before come back as suggestions and bring their category along.
    let notes: ReturnType<typeof recentNotes> = [];
    function fillNotes(): void {
        notes = snapshot ? recentNotes(snapshot.transactions, readKind(kindSelect)) : [];
        find("#entry-notes").replaceChildren(...notes.map(item => new Option(item.note)));
        const from = new Date(); from.setDate(from.getDate() - 60);
        const offered = new Set(Array.from(categorySelect.options, option => option.value)), often = snapshot ? oftenUsed(snapshot.transactions, readKind(kindSelect), today(from)).filter(id => offered.has(id)) : [];
        find("#entry-often").replaceChildren(...often.map(id => {
            const button = h("button", { type: "button", class: "quiet", "data-id": id, text: catalog.getLabel(id) });
            button.onclick = () => { categorySelect.value = categorySelect.value === id ? "" : id; categorySelect.dispatchEvent(new Event("change")); };
            return button;
        }));
        showOften();
    }
    function showOften(): void { for (const button of find("#entry-often").children) button.setAttribute("aria-pressed", String((button as HTMLElement).dataset.id === categorySelect.value)); }
    categorySelect.addEventListener("change", showOften);
    noteOf(form).addEventListener("change", () => {
        if (categorySelect.value) return;
        const text = searchable(noteOf(form).value.trim()), known = notes.find(item => searchable(item.note) === text);
        if (!known?.categoryId || !Array.from(categorySelect.options).some(option => option.value === known.categoryId)) return;
        categorySelect.value = known.categoryId; categorySelect.dispatchEvent(new Event("change"));
    });

    form.onsubmit = async event => {
        event.preventDefault();
        const account = selectedAccount(); if (save.disabled || !account) return;
        const kind = readKind(kindSelect), categoryId = categorySelect.value;
        let entry: Transaction;
        try {
            const amountMinor = readMoney(amountOf(form).value, account.currency);
            catalog.requireAssignable(categoryId, kind);
            entry = { id: crypto.randomUUID(), accountId: account.id, kind, categoryId, amountMinor, date: dateInput.value, note: noteOf(form).value.trim() };
        } catch (error) { say(failure(error, "Chưa lưu được giao dịch.", "Transaction save failed.")); return; }
        save.disabled = true;
        try {
            await finance.createTransaction(entry, account.currency, today());
            // The wallet, type and day stay: several records are often entered in one go.
            amountOf(form).value = ""; noteOf(form).value = ""; categorySelect.value = ""; updateCategories();
            const day = entry.date === today() ? "" : uiText(" cho ngày ", " for ") + formatBusinessDate(entry.date);
            say(uiText(`Đã lưu ${formatMoney(entry.amountMinor, account.currency)}${day}.`, `Saved ${formatMoney(entry.amountMinor, account.currency)}${day}.`), async () => {
                try {
                    const stored = (await finance.getFinanceSnapshot()).transactions.find(item => item.id === entry.id);
                    if (stored) await finance.deleteTransaction(stored);
                    say(uiText("Đã bỏ khoản vừa ghi.", "The new record was taken back."));
                } catch (error) { say(failure(error, "Không hoàn tác được.", "Undo failed.")); }
                await refresh().catch(reportReadError);
            });
            await refresh().catch(reportReadError);
            // Ready for the next one; on a phone this would only reopen the keyboard over the result.
            if (matchMedia("(hover:hover)").matches) amountOf(form).focus({ preventScroll: true });
        } catch (error) { say(failure(error, "Chưa lưu được giao dịch.", "Transaction save failed.")); }
        finally { save.disabled = !selectedAccount(); }
    };
    transferForm.onsubmit = async event => {
        event.preventDefault();
        const source = selectedAccount(), target = byId.get(destination.value); if (savingTransfer || !source || !target) return;
        const date = transferDate.value;
        if (date < source.openingBalanceDate || date < target.openingBalanceDate || date > today()) { say(uiText("Chọn ngày từ khi cả hai tài khoản bắt đầu theo dõi đến hôm nay.", "Choose a date between both account opening dates and today.")); return; }
        savingTransfer = true; transferSave.disabled = true;
        try {
            const transfer = createTransfer(source, target, readMoney(amountOf(transferForm).value, source.currency), date, noteOf(transferForm).value.trim());
            await finance.createTransfer(transfer, today());
            amountOf(transferForm).value = ""; noteOf(transferForm).value = "";
            const amount = formatMoney(transfer.amountMinor, transfer.currency);
            say(uiText(`Đã chuyển ${amount} từ ${source.name} sang ${target.name}.`, `Transferred ${amount} from ${source.name} to ${target.name}.`));
            await refresh().catch(reportReadError);
        } catch (error) { say(failure(error, "Không lưu được.", "Save failed.")); }
        finally { savingTransfer = false; updateDestinations(); }
    };
    accountSelect.onchange = () => {
        const account = selectedAccount(); if (!account) return;
        try { localStorage.setItem(LAST_WALLET, account.id); } catch { /* Private browsing: only this visit remembers it. */ }
        updateDestinations(); say(""); showBalance(); renderReport();
    };
    function showBalance(): void {
        const account = selectedAccount(); if (!snapshot || !account) { balance.textContent = ""; return; }
        dateInput.min = account.openingBalanceDate;
        balance.textContent = (account.kind === "credit_card" ? uiText("Dư nợ", "Debt") : uiText("Số dư", "Balance")) + ": " + formatMoney(createLedgerView(snapshot).getAccountBalance(account.id), account.currency);
    }

    // ---- Monthly report of the chosen wallet ----
    const reportMonth = find<HTMLInputElement>("#report-month"), reportTotals = find("#report-totals"), reportBody = find<HTMLTableSectionElement>("#report-categories");
    reportMonth.value = today().slice(0, 7); reportMonth.onchange = () => renderReport();
    function renderReport(): void {
        reportBody.replaceChildren(); const account = selectedAccount(); find("#report-wallet").textContent = account?.name ?? "";
        if (!snapshot || !account) return;
        if (!reportMonth.value) { reportTotals.textContent = uiText("Chọn tháng để xem báo cáo.", "Choose a report month."); return; }
        const summary = summarizeMonth(createLedgerView(snapshot).getReportTransactions(), account.id, reportMonth.value), money = (amount: number) => formatMoney(amount, account.currency);
        reportTotals.textContent = uiText(`Thu: ${money(summary.income)} · Chi: ${money(summary.expense)} · Chênh lệch: ${money(summary.net)}`, `Income: ${money(summary.income)} · Expenses: ${money(summary.expense)} · Net: ${money(summary.net)}`);
        // Main categories first with everything below them; sub-categories follow as parts of that amount.
        const spent = summary.expenseByCategory, arranged = arrangeChoices(catalog.list("expense", true), new Set(catalog.list("expense", true).map(record => record.id)));
        const add = (label: string, amount: number, level: number) => { const row = reportBody.insertRow(); if (level) row.className = "report-part"; row.insertCell().textContent = label; const cell = row.insertCell(); cell.className = "num"; cell.textContent = money(amount); };
        const groups = arranged.filter(choice => choice.depth === 0).map(root => {
            const from = arranged.indexOf(root); let to = from + 1; while (to < arranged.length && arranged[to].depth > 0) to++;
            const parts = arranged.slice(from, to).filter(choice => spent.has(choice.id));
            return { root, parts, total: parts.reduce((sum, part) => sum + spent.get(part.id)!, 0) };
        }).filter(group => group.parts.length);
        if (spent.has("uncategorized")) groups.push({ root: { id: "", name: uiText("Chưa phân loại", "Uncategorized"), path: "", depth: 0, archived: false }, parts: [], total: spent.get("uncategorized")! });
        for (const { root, parts, total } of groups.sort((a, b) => b.total - a.total)) {
            add(root.name, total, 0);
            if (parts.some(part => part.id !== root.id)) for (const part of [...parts].sort((a, b) => spent.get(b.id)! - spent.get(a.id)!)) add(part.id === root.id ? uiText("Ghi thẳng vào ", "Directly in ") + root.name : part.path.slice(root.path.length + 3), spent.get(part.id)!, 1);
        }
        if (!groups.length) { const cell = reportBody.insertRow().insertCell(); cell.colSpan = 2; cell.textContent = uiText("Tháng này chưa có khoản chi.", "No expenses this month."); }
    }

    // ---- History ----
    const search = find<HTMLInputElement>("#history-search"), walletFilter = find<HTMLSelectElement>("#history-wallet"), typeFilter = find<HTMLSelectElement>("#history-type"), categoryFilter = find<HTMLSelectElement>("#history-category"), monthFilter = find<HTMLInputElement>("#history-month");
    const list = find("#history"), more = find<HTMLButtonElement>("#history-more"), clear = find<HTMLButtonElement>("#history-clear"); let limit = PAGE;
    walletFilter.append(new Option(uiText("Tất cả ví", "All wallets"), ""), ...accounts.map(account => walletOption(account, true)));
    typeFilter.append(...[["", uiText("Tất cả loại", "All types")], ["expense", uiText("Chi", "Expense")], ["income", uiText("Thu", "Income")], ["transfer", uiText("Chuyển tiền", "Transfer")], ["other", uiText("Vay và tiết kiệm", "Loans and savings")]].map(([value, text]) => new Option(text, value)));
    function fillCategoryFilter(): void {
        const records = [...catalog.list("expense", true), ...catalog.list("income", true)], chosen = categoryFilter.value;
        categoryFilter.replaceChildren(new Option(uiText("Tất cả danh mục", "All categories"), ""), new Option(uiText("Chưa phân loại", "Uncategorized"), "uncategorized"), ...records.map(record => new Option(record.name, record.id)));
        categoryFilter.value = records.some(record => record.id === chosen) || chosen === "uncategorized" ? chosen : "";
        asCategoryTree(categoryFilter, records);
    }
    fillCategoryFilter();
    // Links from other pages open the list already narrowed down.
    for (const [key, control] of [["wallet", walletFilter], ["type", typeFilter], ["category", categoryFilter]] as const) { const value = query.get(key); if (value && Array.from(control.options).some(option => option.value === value)) control.value = value; }
    if (/^\d{4}-\d{2}$/.test(query.get("month") ?? "")) monthFilter.value = query.get("month")!;

    /** A main category stands for everything under it. */
    function chosenCategories(): Set<string> | undefined {
        if (!categoryFilter.value) return undefined;
        if (categoryFilter.value === "uncategorized") return new Set([""]);
        const chosen = new Set([categoryFilter.value]), records = [...catalog.list("expense", true), ...catalog.list("income", true)];
        for (let size = 0; size !== chosen.size;) { size = chosen.size; for (const record of records) if (record.parentId !== undefined && chosen.has(record.parentId)) chosen.add(record.id); }
        return chosen;
    }
    // Formatting money and dates is slow, so each record's text is prepared once per refresh.
    let texts = new WeakMap<HistoryRow, string>();
    const textOf = (row: HistoryRow) => { let text = texts.get(row); if (text === undefined) { text = rowSearchText(row, names()); texts.set(row, text); } return text; };
    function renderHistory(): void {
        const categories = chosenCategories(), filter: HistoryFilter = { wallet: walletFilter.value, type: typeFilter.value as HistoryFilter["type"], month: monthFilter.value, query: search.value, categories };
        const active = Boolean(filter.wallet || filter.type || filter.month || filter.query.trim() || categories), found = filterHistory(rows, filter, textOf);
        drawHistory(list, found, { names: names(), wallet: filter.wallet, today: today(), limit, categories, open, extra: quickCategory });
        const rest = Math.max(0, found.length - limit); more.hidden = rest === 0;
        more.textContent = uiText(`Xem thêm (còn ${rest})`, `Show more (${rest} left)`);
        find("#history-filter-status").textContent = active ? uiText(`${found.length} giao dịch phù hợp`, `${found.length} matching transaction${found.length === 1 ? "" : "s"}`) : uiText(`${rows.length} giao dịch`, `${rows.length} transaction${rows.length === 1 ? "" : "s"}`);
        find("#history-totals").textContent = active ? totalsText(historyTotals(found, categories)) : "";
        clear.hidden = !active;
        if (!found.length) list.replaceChildren(h("p", { class: "ledger-empty", text: active ? uiText("Không có giao dịch nào khớp. Thử bỏ bớt bộ lọc.", "Nothing matches. Try fewer filters.") : uiText("Chưa có giao dịch. Ghi khoản đầu tiên ở khung bên cạnh.", "No transactions yet. Record the first one in the form.") }));
    }
    const refilter = () => { limit = PAGE; renderHistory(); };
    search.oninput = refilter; for (const control of [walletFilter, typeFilter, categoryFilter, monthFilter]) control.addEventListener("change", refilter);
    more.onclick = () => {
        const last = list.querySelectorAll<HTMLElement>(".ledger-open").length; limit += PAGE * 2; renderHistory();
        list.querySelectorAll<HTMLElement>(".ledger-open")[last]?.focus({ preventScroll: true });
    };
    clear.onclick = () => { search.value = ""; for (const control of [walletFilter, typeFilter, monthFilter]) control.value = ""; categoryFilter.value = ""; fillCategoryFilter(); refilter(); search.focus(); };

    /** Unsorted records can be given a category without opening them. */
    function quickCategory(row: HistoryRow): Node | undefined {
        const entry = row.entry;
        if (!entry || entry.categoryId !== undefined || entry.allocations || entry.refundOfId || hasRefund(entry)) return undefined;
        const select = h("select", { "aria-label": uiText(`Chọn danh mục cho ${entry.note}`, `Choose a category for ${entry.note}`) }), holder = h("span", {}, select);
        populateCategorySelect(select, catalog, entry.kind);
        select.onchange = async () => {
            if (!select.value) return; select.disabled = true;
            try { await finance.changeCategory(entry, select.value); say(uiText("Đã cập nhật danh mục.", "Category updated.")); await refresh().catch(reportReadError); }
            catch (error) { select.value = ""; select.disabled = false; say(failure(error, "Đổi danh mục thất bại.", "Category change failed.")); }
        };
        return holder;
    }
    const hasRefund = (entry: Transaction) => snapshot?.transactions.some(item => item.refundOfId === entry.id) ?? false;
    const open = (row: HistoryRow) => { if (row.entry) openEdit(row.entry); else if (row.transfer) openTransferEdit(row.transfer); };

    /** Removes a record and offers to bring it back from History in one step. */
    async function remove(id: string, action: () => Promise<void>, done: string): Promise<void> {
        await action();
        say(done, async () => {
            try {
                const backup = await createBackup(db), entry = backup.recordHistory.filter(item => item.recordId === id && item.operation === "delete").sort((a, b) => b.at.localeCompare(a.at))[0];
                if (!entry) throw new DomainError("RECORD_NOT_FOUND");
                await recoverDeletedRecord(db, entry.id, backup); say(uiText("Đã khôi phục.", "Restored."));
            } catch (error) { say(failure(error, "Không hoàn tác được.", "Undo failed.")); }
            await refresh().catch(reportReadError);
        });
        await refresh().catch(reportReadError);
    }

    // ---- Editing a record ----
    const editDialog = find<HTMLDialogElement>("#edit-dialog"), editForm = find<HTMLFormElement>("#edit-form"), editFields = find<HTMLFieldSetElement>("#edit-fields"), editKind = find<HTMLSelectElement>("#edit-kind"), editAccount = find<HTMLSelectElement>("#edit-account"), editCategory = find<HTMLSelectElement>("#edit-category"), editDate = find<HTMLInputElement>("#edit-date");
    const editStatus = find("#edit-status"), editSave = find<HTMLButtonElement>("#edit-save"), editCancel = find<HTMLButtonElement>("#edit-cancel"), editDelete = find<HTMLButtonElement>("#edit-delete"), editCopy = find<HTMLButtonElement>("#edit-copy"), editAdjust = find<HTMLAnchorElement>("#edit-adjust"), editLocked = find("#edit-locked");
    let editing: Transaction | undefined, busy = false;
    moneyField(amountOf(editForm), () => editing && byId.get(editing.accountId)?.currency);
    const updateEditCategories = () => {
        const kind = readKind(editKind);
        populateCategorySelect(editCategory, catalog, kind, { includeUncategorized: true, keepArchivedIds: editing?.kind === kind && editing.categoryId ? [editing.categoryId] : [] });
    };
    editKind.onchange = updateEditCategories;
    const limitDate = () => { const account = byId.get(editAccount.value); if (account) editDate.min = account.openingBalanceDate; };
    editAccount.onchange = limitDate;
    function setBusy(value: boolean): void { busy = value; for (const button of [editSave, editCancel, editDelete, editCopy, transferSaveEdit, transferCancel, transferDelete]) button.disabled = value; }
    function openEdit(entry: Transaction): void {
        editing = entry; const account = byId.get(entry.accountId)!, linked = Boolean(entry.refundOfId || entry.allocations || hasRefund(entry));
        editKind.value = entry.kind; updateEditCategories(); editCategory.value = entry.categoryId ?? ""; asCategoryTree(editCategory, catalog.list(entry.kind, true));
        editAccount.replaceChildren(...accounts.filter(item => item.id === account.id || isUsable(item) && item.currency === account.currency).map(item => walletOption(item, true))); editAccount.value = account.id;
        amountOf(editForm).value = moneyText(entry.amountMinor, account.currency, language); noteOf(editForm).value = entry.note;
        editDate.max = today(); editDate.value = entry.date; limitDate(); editStatus.textContent = "";
        editFields.disabled = linked; editSave.hidden = linked; editLocked.hidden = !linked;
        editLocked.textContent = entry.refundOfId ? uiText("Đây là khoản hoàn tiền. Muốn đổi thì xóa rồi ghi lại từ giao dịch gốc.", "This is a refund. To change it, delete it and record it again from the original.") : uiText("Giao dịch này đã chia danh mục hoặc có hoàn tiền, nên sửa ở trang Điều chỉnh.", "This record is split or has a refund, so change it on the Adjustments page.");
        editAdjust.hidden = Boolean(entry.refundOfId) || entry.kind !== "expense"; editAdjust.href = "./adjustments.html#" + encodeURIComponent(entry.id);
        editCopy.hidden = linked || !isUsable(account);
        editDialog.showModal();
    }
    editCancel.onclick = () => { if (!busy) editDialog.close(); };
    editForm.onsubmit = async event => {
        event.preventDefault(); if (!editing || busy) return;
        setBusy(true); editStatus.textContent = uiText("Đang lưu...", "Saving...");
        try {
            const account = byId.get(editing.accountId); if (!account) throw new DomainError("ACCOUNT_NOT_FOUND");
            await finance.updateTransaction(editing, { kind: readKind(editKind), accountId: editAccount.value, categoryId: editCategory.value || undefined, amountMinor: readMoney(amountOf(editForm).value, account.currency), date: editDate.value, note: noteOf(editForm).value.trim() }, today());
            editDialog.close(); say(uiText("Đã cập nhật giao dịch.", "Transaction updated.")); await refresh().catch(reportReadError);
        } catch (error) { editStatus.textContent = failure(error, "Không cập nhật được giao dịch.", "Transaction update failed."); }
        finally { setBusy(false); }
    };
    editDelete.onclick = async () => {
        const entry = editing; if (!entry || busy) return;
        const row = rows.find(item => item.entry?.id === entry.id), account = byId.get(entry.accountId)!;
        if (!await ask({ title: uiText("Xóa giao dịch này?", "Delete this transaction?"), action: uiText("Xóa giao dịch", "Delete transaction"), text: uiText("Có thể hoàn tác ngay sau khi xóa, hoặc khôi phục sau ở trang Lịch sử.", "You can undo right after deleting, or recover it later from History."), details: [[uiText("Nội dung", "Note"), row ? rowText(row, names()).title : entry.note], [uiText("Số tiền", "Amount"), formatMoney(entry.amountMinor, account.currency)], [uiText("Ngày", "Date"), formatBusinessDate(entry.date)]], danger: true })) return;
        setBusy(true);
        try { await remove(entry.id, () => finance.deleteTransaction(entry), uiText("Đã xóa giao dịch.", "Transaction deleted.")); editDialog.close(); }
        catch (error) { editStatus.textContent = failure(error, "Xóa giao dịch thất bại.", "Transaction deletion failed."); }
        finally { setBusy(false); }
    };
    editCopy.onclick = () => {
        const entry = editing; if (!entry || busy) return; const account = byId.get(entry.accountId)!;
        editDialog.close(); accountSelect.value = account.id; accountSelect.onchange?.(new Event("change")); kindSelect.value = entry.kind; kindSelect.dispatchEvent(new Event("change"));
        amountOf(form).value = moneyText(entry.amountMinor, account.currency, language); noteOf(form).value = entry.note;
        if (entry.categoryId && Array.from(categorySelect.options).some(option => option.value === entry.categoryId)) { categorySelect.value = entry.categoryId; categorySelect.dispatchEvent(new Event("change")); }
        dateInput.value = today(); showDate(); say(uiText("Đã điền sẵn cho hôm nay. Kiểm tra rồi bấm Lưu giao dịch.", "Filled in for today. Check it, then save."));
        find("#entry-panel").scrollIntoView({ block: "start" }); amountOf(form).focus({ preventScroll: true }); amountOf(form).select();
    };

    const transferDialog = find<HTMLDialogElement>("#edit-transfer-dialog"), transferEditForm = find<HTMLFormElement>("#edit-transfer-form"), transferEditDate = find<HTMLInputElement>("#edit-transfer-date"), transferStatus = find("#edit-transfer-status");
    const transferSaveEdit = find<HTMLButtonElement>("#edit-transfer-save"), transferCancel = find<HTMLButtonElement>("#edit-transfer-cancel"), transferDelete = find<HTMLButtonElement>("#edit-transfer-delete");
    let editingTransfer: Transfer | undefined; moneyField(amountOf(transferEditForm), () => editingTransfer?.currency);
    const route = (transfer: Transfer) => [byId.get(transfer.fromAccountId), byId.get(transfer.toAccountId)] as const;
    function openTransferEdit(transfer: Transfer): void {
        const [from, to] = route(transfer); if (!from || !to) { say(uiText("Không tìm thấy tài khoản.", "Account not found.")); return; }
        editingTransfer = transfer; find("#edit-transfer-route").textContent = `${from.name} → ${to.name} · ${transfer.currency}`;
        amountOf(transferEditForm).value = moneyText(transfer.amountMinor, transfer.currency, language); noteOf(transferEditForm).value = transfer.note;
        transferEditDate.min = from.openingBalanceDate > to.openingBalanceDate ? from.openingBalanceDate : to.openingBalanceDate; transferEditDate.max = today(); transferEditDate.value = transfer.date;
        transferStatus.textContent = ""; transferDialog.showModal();
    }
    transferCancel.onclick = () => { if (!busy) transferDialog.close(); };
    for (const dialog of [editDialog, transferDialog]) dialog.oncancel = event => { if (busy) event.preventDefault(); };
    transferEditForm.onsubmit = async event => {
        event.preventDefault(); if (!editingTransfer || busy) return;
        setBusy(true); transferStatus.textContent = uiText("Đang lưu...", "Saving...");
        try {
            await finance.updateTransfer(editingTransfer, { amountMinor: readMoney(amountOf(transferEditForm).value, editingTransfer.currency), date: transferEditDate.value, note: noteOf(transferEditForm).value.trim() }, today());
            transferDialog.close(); say(uiText("Đã cập nhật khoản chuyển tiền.", "Transfer updated.")); await refresh().catch(reportReadError);
        } catch (error) { transferStatus.textContent = failure(error, "Không cập nhật được khoản chuyển.", "Transfer update failed."); }
        finally { setBusy(false); }
    };
    transferDelete.onclick = async () => {
        const transfer = editingTransfer; if (!transfer || busy) return; const [from, to] = route(transfer);
        if (!await ask({ title: uiText("Xóa lần chuyển tiền này?", "Delete this transfer?"), action: uiText("Xóa lần chuyển", "Delete transfer"), text: [uiText("Số dư cả hai tài khoản sẽ thay đổi.", "Both account balances will change."), uiText("Có thể hoàn tác ngay sau khi xóa, hoặc khôi phục sau ở trang Lịch sử.", "You can undo right after deleting, or recover it later from History.")], details: [[uiText("Từ", "From"), from?.name ?? ""], [uiText("Đến", "To"), to?.name ?? ""], [uiText("Số tiền", "Amount"), formatMoney(transfer.amountMinor, transfer.currency)]], danger: true })) return;
        setBusy(true);
        try { await remove(transfer.id, () => finance.deleteTransfer(transfer), uiText("Đã xóa khoản chuyển tiền.", "Transfer deleted.")); transferDialog.close(); }
        catch (error) { transferStatus.textContent = failure(error, "Xóa khoản chuyển tiền thất bại.", "Transfer deletion failed."); }
        finally { setBusy(false); }
    };

    let version = 0;
    async function refresh(): Promise<void> {
        const current = ++version, next = await finance.getFinanceSnapshot(); if (current !== version) return;
        // Wallets managed in another tab may have changed since this page listed them.
        for (const known of accounts) {
            const stored = next.accounts.find(account => account.id === known.id);
            if (!stored || stored.currency !== known.currency || stored.kind !== known.kind) { list.replaceChildren(); balance.textContent = ""; throw new Error("Account changed"); }
        }
        snapshot = next; catalog = createCategoryCatalog(next.categories); rows = historyRows(next);
        updateCategories(); fillCategoryFilter(); fillNotes(); showBalance(); renderReport(); renderHistory();
    }
    await refresh();

    // "+ Giao dịch" lands on the whole form with the amount ready, also when this page is already open.
    const goToEntry = () => {
        if (location.hash !== "#entry") return;
        find("#entry-panel").scrollIntoView({ block: "start" }); if (selectedAccount()) (form.hidden ? amountOf(transferForm) : amountOf(form)).focus({ preventScroll: true });
        history.replaceState(null, "", location.pathname + location.search);
    };
    window.addEventListener("hashchange", goToEntry); goToEntry();
}
start().catch(() => { say(uiText("Không mở được dữ liệu. Hãy tải lại trang.", "Could not open data. Reload the page.")); });
