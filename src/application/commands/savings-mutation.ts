import type { SavingsPlan, SavingsMovement } from "../../domain/finance/savings";
export type SavingsContext = { plan: SavingsPlan; movements: readonly SavingsMovement[] };
export type SavingsChange =
    | { kind: "updatePlan"; next: SavingsPlan }
    | { kind: "deletePlan" }
    | { kind: "addMovement"; movement: SavingsMovement }
    | { kind: "updateMovement"; expected: SavingsMovement; next: SavingsMovement }
    | { kind: "deleteMovement"; expected: SavingsMovement }
    | { kind: "renew"; withdrawal: SavingsMovement; next: SavingsPlan };
export type SavingsMutationCommand =
    | { type: "savings.create"; plan: SavingsPlan; maxDate: string }
    | { type: "savings.mutate"; expected: SavingsContext; change: SavingsChange; maxDate: string };
