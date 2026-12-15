import type {FinanceBackup} from "../../storage/backup";
import {inspectFinanceIntegrity} from "../../storage/integrity.js";
import {buildFinanceOverview} from "../../domain/finance/finance-overview.js";
import {minorToDecimalString} from "../../domain/finance/money.js";
export type AssistantTopic="overview"|"spending"|"planning";
export function createAssistantPrompt(snapshot:FinanceBackup,topic:AssistantTopic,language:"vi"|"en"):string{
    if(!["overview","spending","planning"].includes(topic))throw Error("Invalid topic");
    if(!inspectFinanceIntegrity(snapshot).ok)throw Error("Ledger integrity check failed");
    const overview=buildFinanceOverview(snapshot);
    const context={currencyTotals:overview.currencyTotals.map(t=>({currency:t.currency,assets:minorToDecimalString(t.assetsMinor,t.currency),liabilities:minorToDecimalString(t.liabilitiesMinor,t.currency),netWorth:minorToDecimalString(t.netWorthMinor,t.currency)})),counts:{accounts:snapshot.accounts.length,transactions:snapshot.transactions.length,budgets:snapshot.budgets.length,loans:snapshot.loans.length,savingsPlans:snapshot.savingsPlans.length,goals:snapshot.goals.length}};
    const tasks={overview:"Explain the overall financial position.",spending:"Explain what additional spending aggregates would be needed to assess spending patterns; do not infer spending from transaction counts.",planning:"Suggest general budgeting and emergency reserve planning questions."};
    return ["MafiKO — user-selected read-only finance context.", "Respond in "+(language==="en"?"English":"Vietnamese")+". "+tasks[topic],"Amounts are major currency units, never combine currencies without exchange rates. Use only supplied aggregates, distinguish missing information, do not invent individual transactions. Provide suggestions only; do not claim to modify the ledger. Avoid requesting identifiers or raw backups.",JSON.stringify(context,null,2)].join("\n\n");
}
