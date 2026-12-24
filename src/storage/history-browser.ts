import { ask } from "../presentation/shared/ask.js";
import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import type { FinanceBackup } from "./backup";
import { recoverableHistory } from "./record-history.js";
import type { HistoryEntry } from "./record-history";
import { recoverDeletedRecord } from "./recover-record.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { translate, localizedError, formatSystemTime } from "../presentation/shared/localization.js";

const refreshButton = document.querySelector<HTMLButtonElement>("#history-refresh")!;
const status = document.querySelector<HTMLElement>("#history-status")!;
const trash = document.querySelector<HTMLElement>("#history-trash")!;
const audit = document.querySelector<HTMLElement>("#history-audit")!;
let db: IDBDatabase | undefined;
let current: FinanceBackup | undefined;
let busy = false;

function showEntry(entry: HistoryEntry, parent: HTMLElement, recover = false) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "#" + entry.sequence + " · " + ({create:uiText("Tạo","Create"),update:uiText("Cập nhật","Update"),delete:uiText("Xóa","Delete"),recover:uiText("Khôi phục","Recover")})[entry.operation] + " · " + entry.store + " · " +
        formatSystemTime(entry.at, Intl.DateTimeFormat().resolvedOptions().timeZone);
    const data = document.createElement("pre");
    data.textContent = JSON.stringify({ recordId: entry.recordId, before: entry.before, after: entry.after }, null, 2);
    details.append(summary, data);
    if (recover) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = translate("recover");
        button.onclick = async () => {
            if (busy || !db || !current || !await ask({title:uiText("Khôi phục bản ghi này?","Recover this record?"),text:translate("confirmRecover"),action:uiText("Khôi phục","Recover")})) return;
            busy = true;
            button.disabled = true;
            refreshButton.disabled = true;
            try {
                await recoverDeletedRecord(db, entry.id, current);
                try {
                    await refresh();
                    status.textContent = translate("recovered");
                } catch {
                    current = undefined;
                    status.textContent = translate("recovered") + " " + translate("refresh");
                }
            } catch (error) { status.textContent = localizedError(error); }
            finally { busy = false; button.disabled = false; refreshButton.disabled = false; }
        };
        details.append(button);
    }
    parent.append(details);
}

async function refresh() {
    db ??= await openDatabase();
    current = await createBackup(db);
    trash.replaceChildren();
    audit.replaceChildren();
    const deleted = recoverableHistory(current.recordHistory);
    for (const entry of deleted) showEntry(entry, trash, true);
    if (!deleted.length) trash.textContent = translate("empty");
    for (const entry of [...current.recordHistory].sort((a, b) => b.sequence - a.sequence)) showEntry(entry, audit);
    if (!current.recordHistory.length) audit.textContent = translate("empty");
}
refreshButton.onclick = async () => {
    if (busy) return;
    busy = true;
    refreshButton.disabled = true;
    try { await refresh(); status.textContent = ""; }
    catch (error) { status.textContent = localizedError(error); }
    finally { busy = false; refreshButton.disabled = false; }
};
refreshButton.click();
window.addEventListener("pagehide", () => { db?.close(); db = undefined; });
