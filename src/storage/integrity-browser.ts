import { readDatabaseHealth,readStorageHealth } from "./database-health.js";
import { uiText } from "../presentation/shared/workspace-localization.js";
import { openDatabase } from "./database.js";
import { createBackup } from "./backup.js";
import { inspectFinanceIntegrity } from "./integrity.js";
import { translate, localizedError, localizedDiagnostic } from "../presentation/shared/localization.js";

const button = document.querySelector<HTMLButtonElement>("#inspect")!;
const status = document.querySelector<HTMLElement>("#integrity-status")!;
const counts = document.querySelector<HTMLUListElement>("#integrity-counts")!;
const issues = document.querySelector<HTMLUListElement>("#integrity-issues")!;
const health=document.querySelector<HTMLUListElement>("#database-health")!;

function add(list: HTMLUListElement, text: string) {
    const li = document.createElement("li");
    li.textContent = text;
    list.append(li);
}
button.onclick = async () => {
    button.disabled = true;
    status.textContent = translate("running");
    counts.replaceChildren();
    issues.replaceChildren();health.replaceChildren();
    let db: IDBDatabase | undefined;
    try {
        db = await openDatabase();
        const physical=await readDatabaseHealth(db);
        const storage=await readStorageHealth(navigator.storage);
        add(health,uiText("Phiên bản database: ","Database version: ")+physical.version+" / "+physical.expectedVersion);
        add(health,uiText("Cấu trúc: hợp lệ · ","Schema: valid · ")+physical.stores.length+uiText(" kho dữ liệu"," stores"));
        const history=physical.stores.find(store=>store.name==="recordHistory");
        add(health,uiText("Bản ghi lịch sử: ","History records: ")+(history?.records??0));
        const mib=(bytes:number)=>(bytes/1048576).toFixed(2)+" MiB";
        if(storage.usage!==undefined)add(health,uiText("Dung lượng origin ước tính: ","Estimated origin usage: ")+mib(storage.usage));
        if(storage.quota!==undefined)add(health,uiText("Hạn mức origin ước tính: ","Estimated origin quota: ")+mib(storage.quota));
        add(health,uiText("Lưu trữ bền vững: ","Persistent storage: ")+(storage.persistent===undefined?uiText("Không xác định","Unknown"):storage.persistent?uiText("Đã cấp","Granted"):uiText("Chưa cấp","Not granted")));
        const report = inspectFinanceIntegrity(await createBackup(db));
        status.textContent = translate(report.ok ? "healthy" : "failed");
        for (const entry of report.counts) add(counts, entry.store + ": " + entry.count);
        add(counts, translate("missingMetadata") + ": " + report.missingMetadata);
        for (const issue of report.issues) add(issues, issue.stage + " / " + issue.code + ": " + localizedDiagnostic(issue.message));
    } catch (error) {
        status.textContent = localizedError(error);
    } finally { db?.close(); button.disabled = false; }
};
