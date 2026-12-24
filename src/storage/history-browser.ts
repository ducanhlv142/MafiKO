import { ask } from "../presentation/shared/ask.js";
import { h } from "../presentation/shared/dom.js";
import { recordChanges, recordTitle, storeNames } from "../presentation/ledger/record-words.js";
import type { RecordNames } from "../presentation/ledger/record-words";
import { searchable } from "../presentation/ledger/history-rows.js";
import { currentLanguage, formatSystemTime, localizedError, translate } from "../presentation/shared/localization.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { createBackup } from "./backup.js";
import type { FinanceBackup } from "./backup";
import { openDatabase } from "./database.js";
import { recoverableHistory } from "./record-history.js";
import type { HistoricalRecord, HistoryEntry } from "./record-history";
import { recoverDeletedRecord } from "./recover-record.js";

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const refreshButton = find<HTMLButtonElement>("history-refresh"), status = find("history-status"), trash = find("history-trash"), audit = find("history-audit"), more = find<HTMLButtonElement>("history-more"), search = find<HTMLInputElement>("history-find");
const language = currentLanguage(), PAGE = 50, zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const operations = { create: uiText("Tạo", "Created"), update: uiText("Sửa", "Changed"), delete: uiText("Xóa", "Deleted"), recover: uiText("Khôi phục", "Recovered") };
let db: IDBDatabase | undefined, current: FinanceBackup | undefined, names: RecordNames, busy = false, limit = PAGE;

/** Names also cover records that were deleted since, so old entries still read well. */
function collectNames(backup: FinanceBackup): RecordNames {
    const known = <T extends { id: string }>(store: HistoryEntry["store"], rows: readonly T[]) => {
        const map = new Map<string, T>();
        for (const entry of backup.recordHistory) if (entry.store === store) { const record = entry.after ?? entry.before; if (record) map.set(record.id, record as unknown as T); }
        for (const row of rows) map.set(row.id, row);
        return map;
    };
    return {
        accounts: known("accounts", backup.accounts), categories: known("categories", backup.categories),
        loans: new Map([...known("loans", backup.loans)].map(([id, loan]) => [id, loan.counterparty])), plans: new Map([...known("savingsPlans", backup.savingsPlans)].map(([id, plan]) => [id, plan.name])),
    };
}
const recordOf = (entry: HistoryEntry): HistoricalRecord => (entry.after ?? entry.before)!;
const title = (entry: HistoryEntry) => recordTitle(entry.store, entry.operation === "delete" ? entry.before! : recordOf(entry), names, language);

function technical(entry: HistoryEntry): HTMLElement {
    const data = h("pre"), box = h("details", { class: "history-raw" }, h("summary", { text: uiText("Dữ liệu kỹ thuật", "Technical data") }), data);
    box.addEventListener("toggle", () => { data.textContent ||= JSON.stringify({ sequence: entry.sequence, recordId: entry.recordId, before: entry.before, after: entry.after }, null, 2); }, { once: true });
    return box;
}
function showDeleted(entry: HistoryEntry): HTMLElement {
    const button = h("button", { type: "button", text: translate("recover") });
    button.onclick = async () => {
        if (busy || !db || !current || !await ask({ title: uiText("Khôi phục bản ghi này?", "Recover this record?"), text: uiText("Số dư và báo cáo có thể thay đổi.", "Balances and reports may change."), details: [[uiText(...storeNames[entry.store]), title(entry).split(" · ").slice(1).join(" · ")]], action: uiText("Khôi phục", "Recover") })) return;
        busy = true; button.disabled = true; refreshButton.disabled = true;
        try {
            await recoverDeletedRecord(db, entry.id, current);
            try { await refresh(); status.textContent = translate("recovered"); }
            catch { current = undefined; status.textContent = translate("recovered") + " " + translate("refresh"); }
        } catch (error) { status.textContent = localizedError(error); }
        finally { busy = false; button.disabled = false; refreshButton.disabled = false; }
    };
    return h("li", {}, h("div", { class: "history-line" }, h("div", {}, h("strong", { text: title(entry) }), h("small", { text: uiText("Xóa lúc ", "Deleted ") + formatSystemTime(entry.at, zone) })), button));
}
function showChange(entry: HistoryEntry): HTMLElement {
    const changes = entry.operation === "update" ? recordChanges(entry, names, language) : [];
    return h("li", {}, h("div", { class: "history-line" }, h("div", {},
        h("strong", {}, h("span", { class: "history-kind", "data-kind": entry.operation, text: operations[entry.operation] }), " ", title(entry)), h("small", { text: formatSystemTime(entry.at, zone) }),
        changes.length > 0 && h("ul", { class: "history-changes" }, ...changes.map(change => h("li", {}, change.label + ": ", h("s", { text: change.before }), " → ", h("b", { text: change.after })))))), technical(entry));
}
function draw(): void {
    if (!current) return;
    const words = searchable(search.value).split(/\s+/).filter(Boolean), match = (entry: HistoryEntry) => { const text = searchable(operations[entry.operation] + " " + title(entry)); return words.every(word => text.includes(word)); };
    const deleted = recoverableHistory(current.recordHistory).filter(match), changed = [...current.recordHistory].sort((a, b) => b.sequence - a.sequence).filter(match);
    const list = (items: HTMLElement[]) => items.length ? h("ul", { class: "history-list" }, ...items) : h("p", { class: "muted", text: words.length ? uiText("Không có mục nào khớp.", "Nothing matches.") : translate("empty") });
    trash.replaceChildren(list(deleted.map(showDeleted))); audit.replaceChildren(list(changed.slice(0, limit).map(showChange)));
    more.hidden = changed.length <= limit; more.textContent = uiText(`Xem thêm (còn ${changed.length - limit})`, `Show more (${changed.length - limit} left)`);
}
async function refresh(): Promise<void> {
    db ??= await openDatabase(); current = await createBackup(db); names = collectNames(current); draw();
}
search.oninput = () => { limit = PAGE; draw(); };
more.onclick = () => { limit += PAGE * 2; draw(); };
refreshButton.onclick = async () => {
    if (busy) return;
    busy = true; refreshButton.disabled = true;
    try { await refresh(); status.textContent = ""; }
    catch (error) { status.textContent = localizedError(error); }
    finally { busy = false; refreshButton.disabled = false; }
};
refreshButton.click();
window.addEventListener("pagehide", () => { db?.close(); db = undefined; });
