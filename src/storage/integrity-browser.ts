import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import { inspectFinanceIntegrity } from "./integrity.js";
import { translate, localizedError, localizedDiagnostic } from "../presentation/shared/localization.js";

const button = document.querySelector<HTMLButtonElement>("#inspect")!;
const status = document.querySelector<HTMLElement>("#integrity-status")!;
const counts = document.querySelector<HTMLUListElement>("#integrity-counts")!;
const issues = document.querySelector<HTMLUListElement>("#integrity-issues")!;

function add(list: HTMLUListElement, text: string) {
    const li = document.createElement("li");
    li.textContent = text;
    list.append(li);
}
button.onclick = async () => {
    button.disabled = true;
    status.textContent = translate("running");
    counts.replaceChildren();
    issues.replaceChildren();
    let db: IDBDatabase | undefined;
    try {
        db = await openDatabase();
        const report = inspectFinanceIntegrity(await createBackup(db));
        status.textContent = translate(report.ok ? "healthy" : "failed");
        for (const entry of report.counts) add(counts, entry.store + ": " + entry.count);
        add(counts, translate("missingMetadata") + ": " + report.missingMetadata);
        for (const issue of report.issues) add(issues, issue.stage + " / " + issue.code + ": " + localizedDiagnostic(issue.message));
    } catch (error) {
        status.textContent = localizedError(error);
    } finally { db?.close(); button.disabled = false; }
};
