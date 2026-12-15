import type { GoalMutationCommand } from "../application/commands/goal-mutation";
import { assertGoals } from "../domain/finance/goal.js";
import { DomainError } from "../domain/finance/errors.js";
import { stampCreatedRecord, stampUpdatedRecord, sameRecordState } from "../domain/finance/record-metadata.js";
import { BACKUP_STORES, requestBackup } from "./backup.js";
import { addWithHistory, updateWithHistory, deleteWithHistory, latestHistory } from "./record-history.js";

export function mutateGoal(db: IDBDatabase, command: GoalMutationCommand): Promise<void> {
    const input = structuredClone(command);
    return new Promise((resolve, reject) => {
        const tx = db.transaction([...BACKUP_STORES], "readwrite");
        const request = requestBackup(tx);
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("Không lưu được mục tiêu."));
        request.last.onsuccess = () => {
            try {
                const snapshot = request.read();
                const id = input.type === "goal.save" ? input.goal.id : input.expected.id;
                const current = snapshot.goals.find(g => g.id === id);
                if (!sameRecordState(current, input.expected)) throw new DomainError("RECORD_CONFLICT");
                if (input.type === "goal.delete") {
                    if (!current) throw new DomainError("RECORD_NOT_FOUND");
                    deleteWithHistory(tx, "goals", current);
                    return;
                }
                const now = new Date().toISOString();
                if (!current && latestHistory(snapshot.recordHistory).has(JSON.stringify(["goals", id])))
                    throw new DomainError("RECORD_CONFLICT");
                const next = current ? stampUpdatedRecord(current, input.goal, now) : stampCreatedRecord(input.goal, now);
                assertGoals([...snapshot.goals.filter(g => g.id !== id), next], snapshot.accounts, snapshot.savingsPlans);
                if (current) updateWithHistory(tx, "goals", current, next);
                else addWithHistory(tx, "goals", next);
            } catch (error) { failure = error; tx.abort(); }
        };
    });
}
