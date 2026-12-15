import { sameRecordSet } from "../domain/finance/record-metadata.js";
import type { FinanceBackup } from "./backup";
import { BACKUP_STORES } from "./backup.js";
import { DomainError } from "../domain/finance/errors.js";

export function assertImportSnapshot(current: FinanceBackup, expected: FinanceBackup, format: "CSV" | "Excel" | "JSON"): void {
    for (const key of BACKUP_STORES) {
        if (!sameRecordSet(current[key], expected[key])) {
            throw new DomainError("RECORD_CONFLICT", "Dữ liệu sổ đã thay đổi. Hãy chọn lại file " + format + ".");
        }
    }
}
