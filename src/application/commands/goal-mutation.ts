import type { FinancialGoal } from "../../domain/finance/goal";
export type GoalMutationCommand =
    | { type: "goal.save"; goal: FinancialGoal; expected?: FinancialGoal }
    | { type: "goal.delete"; expected: FinancialGoal };
