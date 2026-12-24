import type { FinanceSnapshot } from "../../application/queries/finance-snapshot";
import type { FinanceService } from "../../application/services/finance-service";
import { MAX_IMPORTED_ROWS } from "../../application/commands/finance-command.js";
import type { Account } from "../../domain/finance/account";
import { isUsable } from "../../domain/finance/account-lifecycle.js";
import { createCategoryCatalog } from "../../domain/finance/category-catalog.js";
import type { CategoryKind } from "../../domain/finance/category-catalog";
import type { Transaction } from "../../domain/finance/transaction";
import { ask } from "../shared/ask.js";
import { populateCategorySelect } from "../shared/category-select.js";
import { h, localDate } from "../shared/dom.js";
import { displayDate, formatDisplayMoney as formatMoney, localizedError } from "../shared/localization.js";
import { hideToast, onScreen, toast } from "../shared/toast.js";
import { uiText } from "../shared/workspace-localization.js";
import { walletOption } from "../wallets/wallet-option.js";
import { readDelimited, readTableFile, TableFileError } from "./table-file.js";
import type { TableSheet } from "./table-file";
import { datesAreText, guessTable, ROLES } from "./table-guess.js";
import type { Cell, Role, TableGuess } from "./table-guess";
import { nameKey, readTable, toTransaction } from "./table-rows.js";
import type { TableReading, TableRow } from "./table-rows";

export interface ImportPanelOptions {
    panel: HTMLElement; finance: FinanceService; maxBytes: number;
    load(): Promise<FinanceSnapshot>;
    /** A file this app exported keeps its own exact way back in. Returns true when it took the file. */
    handOver(file: File, sheets: readonly TableSheet[]): boolean;
    changed(): void;
}
const PAGE = 40;
const roleName = (role: Role): string => ({
    date: uiText("Ngày", "Date"), out: uiText("Tiền ra", "Money out"), in: uiText("Tiền vào", "Money in"), amount: uiText("Số tiền (một cột)", "Amount (one column)"),
    kind: uiText("Loại thu/chi", "Income or expense"), category: uiText("Danh mục", "Category"), note: uiText("Nội dung", "Note"),
})[role];
const cellText = (cell: Cell | undefined): string => cell instanceof Date ? displayDate(cell.toISOString().slice(0, 10)) : cell === null || cell === undefined ? "" : String(cell);

export function mountImportPanel({ panel, finance, maxBytes, load, handOver, changed }: ImportPanelOptions): void {
    const file = h("input", { type: "file", id: "table-file", accept: ".xlsx,.xls,.csv,.txt,.tsv", "aria-label": uiText("Chọn file sao kê hoặc bảng", "Choose a statement or table file") });
    const paste = h("textarea", { id: "table-paste", rows: 4, spellcheck: "false", placeholder: uiText("24/12/2026    Cà phê    -45.000", "24/12/2026    Coffee    -45,000"), "aria-label": uiText("Dán bảng từ Excel hoặc Google Sheets", "Paste a table from Excel or Google Sheets") });
    const usePaste = h("button", { type: "button", id: "table-use-paste", text: uiText("Đọc bảng đã dán", "Read the pasted table") });
    const status = h("p", { id: "table-status", role: "status" }), undo = h("button", { type: "button", id: "table-undo", text: uiText("Hoàn tác lần nhập này", "Undo this import"), hidden: true });
    const work = h("div", { id: "table-work", hidden: true });
    panel.append(
        h("p", { class: "muted", text: uiText("Dùng được sao kê ngân hàng và bảng tự ghi, chỉ cần có cột ngày và cột số tiền. File được đọc ngay trên máy này, không gửi đi đâu. Bạn xem lại từng dòng rồi mới ghi vào sổ.", "Works with bank statements and your own tables, as long as there is a date column and an amount column. The file is read on this device and sent nowhere. You review every row before anything is saved.") }),
        file, h("details", { class: "tool-panel", id: "table-paste-panel" }, h("summary", { text: uiText("Hoặc dán bảng từ Excel, Google Sheets", "Or paste a table from Excel or Google Sheets") }), paste, usePaste),
        status, undo, work,
    );

    let version = 0, sheets: TableSheet[] = [], sheet = 0, guess: TableGuess, snapshot: FinanceSnapshot, wallet: Account | undefined;
    let reading: TableReading = { rows: [], skipped: 0 }, chosen = new Set<TableRow>(), picked = new Map<string, string>(), shown = PAGE, busy = false;
    const say = (text: string) => { status.textContent = text; };
    const reset = () => { sheets = []; work.hidden = true; work.replaceChildren(); undo.hidden = true; hideToast(); };

    async function begin(read: () => Promise<TableSheet[]>, source?: File): Promise<void> {
        const current = ++version; reset(); say(uiText("Đang đọc bảng…", "Reading the table…"));
        try {
            const found = await read(); if (current !== version) return;
            if (source && handOver(source, found)) { say(uiText("Đây là file do MafiKO xuất, nên được mở ở mục nhập lại bên dưới.", "This file was exported by MafiKO, so it opened in the matching import below.")); file.value = ""; return; }
            snapshot = await load(); if (current !== version) return;
            const usable = snapshot.accounts.filter(isUsable);
            if (!usable.length) { say(uiText("Cần có một ví đang dùng trước khi nhập. Thêm ví ở phía trên rồi chọn lại file.", "You need a wallet in use first. Add one above, then choose the file again.")); file.value = ""; return; }
            sheets = found; wallet = usable.find(account => account.id === wallet?.id) ?? usable.find(account => account.id === remembered()) ?? usable[0]; picked = new Map();
            const guesses = sheets.map(item => guessTable(item.table));
            sheet = guesses.reduce((best, item, index) => item.score > guesses[best].score ? index : best, 0); guess = guesses[sheet];
            say(""); draw(usable);
        } catch (error) {
            if (current !== version) return;
            file.value = ""; say(problem(error));
        }
    }
    file.onchange = () => {
        const selected = file.files?.[0]; if (!selected) { version++; reset(); say(""); return; }
        void begin(async () => { if (selected.size > maxBytes) throw new RangeError(); return readTableFile(await selected.arrayBuffer()); }, selected);
    };
    usePaste.onclick = () => {
        const text = paste.value; if (!text.trim()) { say(uiText("Chưa có gì để đọc. Dán bảng vào ô phía trên trước.", "Nothing to read yet. Paste a table into the box first.")); return; }
        file.value = ""; void begin(async () => [{ name: "", table: readDelimited(text) }]);
    };

    // ---- How the table is read ----
    function draw(usable: readonly Account[]): void {
        const walletSelect = h("select", { id: "table-wallet" }); for (const account of usable) walletSelect.add(walletOption(account)); walletSelect.value = wallet!.id;
        walletSelect.onchange = () => { wallet = usable.find(account => account.id === walletSelect.value); refresh(); };
        const columns = h("div", { class: "import-columns" }), list = h("div", { id: "table-rows" });
        const sheetSelect = h("select", { id: "table-sheet" }); sheets.forEach((item, index) => sheetSelect.add(new Option(item.name, String(index)))); sheetSelect.value = String(sheet);
        sheetSelect.onchange = () => { sheet = Number(sheetSelect.value); guess = guessTable(sheets[sheet].table); picked = new Map(); drawColumns(); refresh(); };
        const settings = h("details", { class: "tool-panel", id: "table-settings" }, h("summary", { text: uiText("Cách đọc các cột", "How the columns are read") }), columns);
        const guide = h("p", { class: "muted", id: "table-guide" });
        work.replaceChildren(h("div", { class: "import-target" }, h("label", {}, uiText("Ghi vào ví", "Save to wallet"), walletSelect), sheets.length > 1 && h("label", {}, uiText("Trang tính", "Sheet"), sheetSelect)), guide, settings, list);
        work.hidden = false;

        function drawColumns(): void {
            const { table } = sheets[sheet], width = Math.max(...table.map(row => row.length)), header = table[guess.header], sample = table.slice(guess.header + 1, guess.header + 30);
            const nameOf = (index: number) => {
                const title = cellText(header?.[index]).replace(/\s+/g, " "), example = cellText(sample.find(row => row[index] !== null && row[index] !== undefined)?.[index]);
                return (title || uiText("Cột ", "Column ") + (index + 1)).slice(0, 40) + (example ? " · " + example.slice(0, 24) : "");
            };
            const fields = ROLES.map(role => {
                const select = h("select", { "data-role": role }); select.add(new Option(uiText("Không có", "None"), "-1"));
                for (let index = 0; index < width; index++) if (table.some(row => row[index] !== null && row[index] !== undefined)) select.add(new Option(nameOf(index), String(index)));
                select.value = String(guess.columns[role]);
                select.onchange = () => {
                    guess.columns[role] = Number(select.value);
                    // One amount column and separate in/out columns exclude each other.
                    if (guess.columns[role] >= 0) for (const rival of role === "amount" ? ["out", "in"] as const : role === "out" || role === "in" ? ["amount"] as const : []) guess.columns[rival] = -1;
                    drawColumns(); refresh();
                };
                return h("label", {}, roleName(role), select);
            });
            const values = sample.map(row => row[guess.columns.date]);
            const order = h("select", { "data-role": "order" }, h("option", { value: "dmy", text: uiText("Ngày trước, tháng sau", "Day first") }), h("option", { value: "mdy", text: uiText("Tháng trước, ngày sau", "Month first") }));
            order.value = guess.order; order.onchange = () => { guess.order = order.value === "mdy" ? "mdy" : "dmy"; refresh(); };
            const plus = h("select", { "data-role": "plus" }, h("option", { value: "in", text: uiText("Số dương là tiền vào, số âm là tiền ra", "Plus is money in, minus is money out") }), h("option", { value: "out", text: uiText("Số dương là tiền ra, số âm là tiền vào", "Plus is money out, minus is money in") }));
            plus.value = guess.plus; plus.onchange = () => { guess.plus = plus.value === "in" ? "in" : "out"; refresh(); };
            columns.replaceChildren(...fields, ...(datesAreText(values) ? [h("label", {}, uiText("Kiểu ngày", "Date order"), order)] : []), ...(guess.columns.amount >= 0 ? [h("label", {}, uiText("Thu hay chi", "Direction"), plus)] : []));
        }

        // ---- Review ----
        function refresh(): void {
            const missing = guess.columns.date < 0 || (guess.columns.amount < 0 && guess.columns.out < 0 && guess.columns.in < 0);
            settings.open ||= missing; shown = PAGE;
            if (missing) { reading = { rows: [], skipped: 0 }; chosen = new Set(); guide.textContent = uiText("Chưa nhận ra cột ngày hoặc cột số tiền. Hãy chọn cột ở dưới.", "The date or amount column was not recognized. Choose it below."); list.replaceChildren(); return; }
            reading = readTable(sheets[sheet].table, { ...guess, account: wallet!, today: localDate() }, snapshot);
            for (const row of reading.rows) { const own = picked.get(habit(row)); if (own !== undefined) row.categoryId = own || undefined; }
            chosen = new Set(reading.rows.filter(row => !row.problem && !row.duplicate));
            guide.textContent = reading.rows.length ? "" : uiText("Không thấy dòng nào có cả ngày và số tiền. Xem lại cách đọc các cột.", "No row has both a date and an amount. Check how the columns are read.");
            if (!reading.rows.length) settings.open = true;
            drawRows();
        }
        const habit = (row: TableRow) => row.kind + "|" + nameKey(row.note || row.missingCategory || "");

        const summary = h("div", { class: "import-summary" }), body = h("ul", { class: "import-rows" }), more = h("button", { type: "button", class: "quiet" });
        const save = h("button", { type: "button", id: "table-save", class: "primary" }), all = h("input", { type: "checkbox", id: "table-all" }), create = h("input", { type: "checkbox", id: "table-create" });
        const createLabel = h("label", { class: "import-create" }), notes = h("div", { class: "import-notes" });
        const newNames = (): Map<string, { kind: CategoryKind; name: string }> => {
            const names = new Map<string, { kind: CategoryKind; name: string }>();
            for (const row of chosen) if (row.missingCategory && !row.categoryId) names.set(row.kind + "|" + nameKey(row.missingCategory), { kind: row.kind, name: row.missingCategory });
            return names;
        };
        all.onchange = () => { chosen = new Set(all.checked ? reading.rows.filter(row => !row.problem && !row.duplicate) : []); drawRows(); };
        more.onclick = () => { const from = shown; shown += PAGE * 5; drawRows(); body.children[from]?.querySelector<HTMLElement>("input,button")?.focus(); };
        create.onchange = () => drawSummary();

        function drawSummary(): void {
            const currency = wallet!.currency, sum = (kind: CategoryKind) => [...chosen].reduce((total, row) => row.kind === kind ? total + row.amountMinor : total, 0), out = sum("expense"), into = sum("income");
            const duplicates = reading.rows.filter(row => row.duplicate).length, early = reading.rows.filter(row => row.problem === "before-opening").length, unread = reading.rows.filter(row => row.problem && row.problem !== "before-opening").length;
            summary.replaceChildren(h("strong", { text: uiText(`Chọn ${chosen.size} / ${reading.rows.length} dòng`, `${chosen.size} of ${reading.rows.length} rows selected`) }), h("span", { text: [out ? uiText("Chi ", "Spent ") + formatMoney(out, currency) : "", into ? uiText("Thu ", "Received ") + formatMoney(into, currency) : ""].filter(Boolean).join(" · ") }));
            const say = (text: string) => h("p", { text }), lines: HTMLElement[] = [];
            if (duplicates) lines.push(say(uiText(`${duplicates} dòng trùng ngày và số tiền với khoản đã có trong ví này nên chưa được chọn. Đánh dấu nếu đó là khoản khác.`, `${duplicates} rows match the day and amount of a record already in this wallet, so they are not selected. Tick them if they are different.`)));
            if (early) lines.push(say(uiText(`${early} dòng trước ngày bắt đầu của ví (${displayDate(wallet!.openingBalanceDate)}) không ghi được, vì số dư đầu kỳ đã tính chúng. Muốn giữ cả các khoản cũ, hãy tạo ví mới có ngày bắt đầu sớm hơn.`, `${early} rows before the wallet's start date (${displayDate(wallet!.openingBalanceDate)}) cannot be saved, because the opening balance already covers them. To keep them, create a wallet that starts earlier.`)));
            if (unread) lines.push(say(uiText(`${unread} dòng chưa đọc được, lý do ghi ngay tại dòng đó.`, `${unread} rows could not be read; each one says why.`)));
            if (reading.skipped) lines.push(say(uiText(`Bỏ qua ${reading.skipped} dòng không phải giao dịch, như tiêu đề, tổng cộng hoặc dòng không có số tiền.`, `Skipped ${reading.skipped} rows that are not records, such as titles, totals or rows without an amount.`)));
            if (chosen.size > MAX_IMPORTED_ROWS) lines.push(say(uiText(`Mỗi lần nhập tối đa ${MAX_IMPORTED_ROWS} dòng. Hãy tách file thành nhiều phần.`, `One import takes up to ${MAX_IMPORTED_ROWS} rows. Split the file into parts.`)));
            notes.replaceChildren(...lines);
            const names = [...newNames().values()];
            createLabel.hidden = !names.length;
            const listed = names.slice(0, 6).map(item => item.name).join(", ") + (names.length > 6 ? "…" : "");
            createLabel.replaceChildren(create, h("span", { text: uiText(`Tạo ${names.length} danh mục chưa có: ${listed}`, `Create ${names.length} missing categories: ${listed}`) }));
            const ready = reading.rows.filter(row => !row.problem && !row.duplicate); all.checked = ready.length > 0 && ready.every(row => chosen.has(row)); all.indeterminate = !all.checked && chosen.size > 0; all.disabled = !ready.length;
            save.textContent = uiText(`Ghi ${chosen.size} giao dịch vào sổ`, `Save ${chosen.size} transactions`); save.disabled = busy || !chosen.size || chosen.size > MAX_IMPORTED_ROWS;
        }
        function drawRows(): void {
            const catalog = createCategoryCatalog(snapshot.categories), currency = wallet!.currency;
            // What needs a decision comes first; the rest keeps the order of the file.
            const order = [...reading.rows].sort((a, b) => rank(a) - rank(b));
            body.replaceChildren(...order.slice(0, shown).map(row => {
                const title = row.note || row.missingCategory || uiText("Không có nội dung", "No note"), tick = h("input", { type: "checkbox", "aria-label": uiText("Chọn dòng ", "Select row ") + row.line + ": " + title });
                tick.checked = chosen.has(row); tick.disabled = !!row.problem; tick.onchange = () => { if (tick.checked) chosen.add(row); else chosen.delete(row); drawSummary(); };
                const amount = row.amountMinor ? h("strong", { class: row.kind === "income" ? "positive" : "negative", text: (row.kind === "income" ? "+" : "−") + formatMoney(row.amountMinor, currency) }) : h("span");
                const item = h("li", { "data-state": row.problem ? "problem" : row.duplicate ? "duplicate" : undefined }, tick, h("div", { class: "import-text" }, h("span", { class: "import-title", text: title }), h("small", { text: [uiText("Dòng ", "Row ") + row.line, row.date && displayDate(row.date), ...remarks(row)].filter(Boolean).join(" · ") })), amount);
                if (!row.problem) {
                    const select = h("select", { "aria-label": uiText("Danh mục của ", "Category for ") + title }), place = h("div", { class: "import-category" }, select);
                    populateCategorySelect(select, catalog, row.kind, { includeUncategorized: true, selectedId: row.categoryId ?? "" });
                    select.onchange = () => {
                        // The same words in one file mean the same thing: one choice is enough.
                        const key = habit(row); let others = false;
                        for (const same of reading.rows) if (same === row || (key !== row.kind + "|" && habit(same) === key)) { others ||= same !== row; same.categoryId = select.value || undefined; }
                        if (key !== row.kind + "|") picked.set(key, select.value);
                        if (others) { drawRows(); [...body.querySelectorAll<HTMLElement>("[data-line]")].find(node => node.dataset.line === String(row.line))?.querySelector<HTMLElement>(".category-open")?.focus(); } else drawSummary();
                    };
                    item.append(place);
                }
                item.dataset.line = String(row.line); return item;
            }));
            const left = reading.rows.length - shown; more.hidden = left <= 0; more.textContent = uiText(`Xem thêm ${left} dòng`, `Show ${left} more rows`);
            const foot = h("div", { class: "import-foot" }, createLabel, save);
            if (reading.rows.length) list.replaceChildren(h("div", { class: "import-head" }, h("label", {}, all, h("span", { text: uiText("Chọn tất cả dòng mới", "Select all new rows") })), summary), notes, body, more, foot); else list.replaceChildren();
            drawSummary();
        }

        save.onclick = async () => {
            if (busy || !chosen.size || !wallet) return;
            const target = wallet, names = create.checked ? newNames() : new Map<string, { kind: CategoryKind; name: string }>(), rows = [...chosen];
            const total = (kind: CategoryKind) => rows.reduce((sum, row) => row.kind === kind ? sum + row.amountMinor : sum, 0);
            const details: [string, string][] = [[uiText("Ví", "Wallet"), target.name]];
            for (const [kind, name] of [["expense", uiText("Tổng chi", "Total spent")], ["income", uiText("Tổng thu", "Total received")]] as const) if (total(kind)) details.push([name, formatMoney(total(kind), target.currency)]);
            if (names.size) details.push([uiText("Danh mục mới", "New categories"), String(names.size)]);
            if (!await ask({ title: uiText(`Ghi ${rows.length} giao dịch vào sổ?`, `Save ${rows.length} transactions?`), action: uiText("Ghi vào sổ", "Save"), text: uiText("Có thể hoàn tác cả lần nhập ngay sau đó.", "You can undo the whole import right after."), details })) return;
            busy = true; drawSummary(); say(uiText("Đang ghi vào sổ…", "Saving…"));
            try {
                const made = new Map<string, string>();
                for (const [key, { kind, name }] of names) {
                    const known = new Set((await finance.listCategories()).map(item => item.id));
                    await finance.createCategory(kind, name);
                    const record = (await finance.listCategories()).find(item => !known.has(item.id) && item.kind === kind); if (record) made.set(key, record.id);
                }
                const entries = rows.map(row => toTransaction({ ...row, categoryId: row.categoryId ?? (row.missingCategory && made.get(row.kind + "|" + nameKey(row.missingCategory))) }, target.id));
                await finance.createTransactions(entries, target.currency, localDate());
                reset(); file.value = paste.value = ""; changed(); done(entries, target);
            } catch (error) {
                say(uiText("Chưa ghi giao dịch nào. ", "No transaction was saved. ") + (error instanceof Error ? localizedError(error) : ""));
            } finally { busy = false; if (sheets.length) drawSummary(); }
        };
        drawColumns(); refresh();
    }

    function done(entries: readonly Transaction[], target: Account): void {
        const text = uiText(`Đã ghi ${entries.length} giao dịch vào ${target.name}.`, `Saved ${entries.length} transactions to ${target.name}.`);
        const back = async () => {
            undo.hidden = true; hideToast();
            try {
                const ids = new Set(entries.map(entry => entry.id)), stored = (await load()).transactions.filter(entry => ids.has(entry.id));
                if (stored.length !== entries.length) throw new Error("Giao dịch đã thay đổi. Hãy tải lại trang.");
                await finance.deleteTransactions(stored); changed(); say(uiText(`Đã bỏ ${entries.length} giao dịch vừa nhập.`, `Removed the ${entries.length} imported transactions.`));
            } catch (error) { say(error instanceof Error ? localizedError(error) : uiText("Không hoàn tác được.", "Could not undo.")); }
        };
        status.replaceChildren(text + " ", h("a", { href: "./transactions.html?wallet=" + encodeURIComponent(target.id), text: uiText("Xem trong Giao dịch", "See them in Transactions") }));
        undo.hidden = false; undo.onclick = () => void back(); panel.scrollIntoView({ block: "start" });
        if (!onScreen(undo)) toast(text, { text: uiText("Hoàn tác", "Undo"), act: () => void back() });
    }
}
const remembered = (): string | null => { try { return localStorage.getItem("mafiko.preferences.lastWallet"); } catch { return null; } };
const rank = (row: TableRow): number => row.problem && row.problem !== "before-opening" ? 0 : row.problem ? 2 : 1;
function remarks(row: TableRow): string[] {
    const lines: string[] = [], found = row.found ? " “" + row.found.slice(0, 40) + "”" : "";
    if (row.problem === "date") lines.push(uiText("Không đọc được ngày", "Unreadable date") + found);
    if (row.problem === "amount") lines.push(uiText("Không đọc được số tiền", "Unreadable amount") + found);
    if (row.problem === "both-sides") lines.push(uiText("Có cả tiền ra và tiền vào", "Has both money out and money in"));
    if (row.problem === "future") lines.push(uiText("Ngày chưa tới", "Date is in the future"));
    if (row.problem === "before-opening") lines.push(uiText("Trước ngày bắt đầu của ví", "Before the wallet's start date"));
    if (row.duplicate === "transaction") lines.push(uiText("Có thể đã ghi rồi", "May already be recorded"));
    if (row.duplicate === "transfer") lines.push(uiText("Có thể đã ghi là chuyển tiền", "May already be recorded as a transfer"));
    if (row.carriedDate) lines.push(uiText("Ngày lấy theo dòng trên", "Date taken from the row above"));
    if (row.missingCategory && !row.categoryId && row.note) lines.push(uiText("Trong file: ", "In the file: ") + row.missingCategory);
    return lines;
}
function problem(error: unknown): string {
    if (error instanceof RangeError) return uiText("File quá lớn, tối đa 16 MB.", "The file is too large; the limit is 16 MB.");
    if (error instanceof TableFileError) switch (error.code) {
        case "pdf": return uiText("Chưa đọc được PDF. Hãy tải sao kê dạng Excel hoặc CSV từ ngân hàng, hoặc copy bảng rồi dán vào đây.", "PDF is not supported. Download the statement as Excel or CSV from your bank, or copy the table and paste it here.");
        case "old-excel": return uiText("Đây là file Excel kiểu cũ (.xls) hoặc file có mật khẩu. Mở bằng Excel hay Google Sheets, lưu lại thành .xlsx rồi chọn lại.", "This is an old Excel file (.xls) or a password-protected one. Open it in Excel or Google Sheets, save it as .xlsx, then choose it again.");
        case "empty": return uiText("File không có dữ liệu.", "The file has no data.");
        case "unreadable": return uiText("Không mở được file này. File có thể bị hỏng hoặc không phải bảng.", "This file could not be opened. It may be damaged or not a table.");
    }
    return error instanceof Error ? localizedError(error) : uiText("Không đọc được file.", "Could not read the file.");
}
