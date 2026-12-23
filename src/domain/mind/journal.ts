import type { PauseQuestionId } from "./prompts";
import { pauseQuestions } from "./prompts.js";
import { isISODate } from "../finance/validation.js";

/**
 * MafiKO Mind journal: what the person chose to write about their own decisions.
 * Kept apart from the ledger (own database, own export, own encryption). It may
 * hold the id of a transaction, never a copy of financial data. There is no
 * score, diagnosis or inferred trait anywhere in this model, by design.
 */
export const JOURNAL_FORMAT = 1;
export const emotions = ["calm", "anxious", "excited", "fomo", "stressed", "proving", "unsure"] as const;
export type Emotion = typeof emotions[number];
export const lifeValues = ["freedom", "family", "health", "knowledge", "experience", "creativity", "safety", "community"] as const;
export type LifeValue = typeof lifeValues[number];
export const checkInPhases = ["before", "after", "general"] as const;
export const decisionStatuses = ["considering", "done", "declined"] as const;
export type DecisionStatus = typeof decisionStatuses[number];

export interface CheckIn {
    id: string;
    at: string;
    phase: typeof checkInPhases[number];
    emotion: Emotion;
    note: string;
    transactionId?: string;
}
export interface Decision {
    id: string;
    at: string;
    updatedAt: string;
    title: string;
    reason: string;
    emotion: Emotion;
    options: string;
    risks: string;
    values: LifeValue[];
    important: boolean;
    status: DecisionStatus;
    /** End of the waiting time the person chose. Informational: nothing is ever blocked. */
    pauseUntil?: string;
    answers: Partial<Record<PauseQuestionId, string>>;
    decidedAt?: string;
    reviewOn?: string;
    outcome: string;
    lesson: string;
    reviewedAt?: string;
}
export interface Reflection { id: string; at: string; updatedAt: string; promptId?: string; text: string }
export interface ValueChoice { value: LifeValue; categoryIds: string[] }
export interface MindJournal {
    formatVersion: typeof JOURNAL_FORMAT;
    checkIns: CheckIn[];
    decisions: Decision[];
    reflections: Reflection[];
    /** Ordered by personal importance. */
    values: ValueChoice[];
    longTermFocus: string;
    independence?: { targetMonths: number; meaning: string };
    /** Deleted ids, so merging an older export cannot bring an entry back. */
    removed: string[];
}
export class JournalError extends Error {
    constructor(readonly code: "INVALID" | "NOT_FOUND" | "LIMIT") { super("JOURNAL_" + code); this.name = "JournalError"; }
}
export const LIMITS = { title: 160, text: 4000, reflection: 12000, focus: 240, entries: 5000 } as const;
export const emptyJournal = (): MindJournal => ({
    formatVersion: JOURNAL_FORMAT, checkIns: [], decisions: [], reflections: [], values: [], longTermFocus: "", removed: [],
});

// ---- Validation: every read, import and write passes through here ----
type Unknown = Record<string, unknown>;
const isRecord = (value: unknown): value is Unknown => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number, required = false): value is string =>
    typeof value === "string" && value.length <= max && (!required || value.trim() !== "");
const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;
const isInstant = (value: unknown): value is string =>
    typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const includes = (list: readonly string[], value: unknown) => typeof value === "string" && list.includes(value);
const questionIds: readonly string[] = pauseQuestions.map(question => question.id);

const isCheckIn = (v: unknown) => isRecord(v) && isId(v.id) && isInstant(v.at) && includes(checkInPhases, v.phase) &&
    includes(emotions, v.emotion) && isText(v.note, LIMITS.text) && optional(v.transactionId, isId);
const isDecision = (v: unknown) => isRecord(v) && isId(v.id) && isInstant(v.at) && isInstant(v.updatedAt) &&
    isText(v.title, LIMITS.title, true) && [v.reason, v.options, v.risks, v.outcome, v.lesson].every(text => isText(text, LIMITS.text)) &&
    includes(emotions, v.emotion) && includes(decisionStatuses, v.status) && typeof v.important === "boolean" &&
    Array.isArray(v.values) && v.values.every(value => includes(lifeValues, value)) && new Set(v.values).size === v.values.length &&
    isRecord(v.answers) && Object.entries(v.answers).every(([key, answer]) => questionIds.includes(key) && isText(answer, LIMITS.text)) &&
    optional(v.pauseUntil, isInstant) && optional(v.decidedAt, isInstant) && optional(v.reviewedAt, isInstant) && optional(v.reviewOn, isISODate) &&
    (v.status === "considering") === (v.decidedAt === undefined);
const isReflection = (v: unknown) => isRecord(v) && isId(v.id) && isInstant(v.at) && isInstant(v.updatedAt) &&
    isText(v.text, LIMITS.reflection, true) && optional(v.promptId, isId);

export function assertJournal(value: unknown): asserts value is MindJournal {
    const fail = (): never => { throw new JournalError("INVALID"); };
    if (!isRecord(value) || value.formatVersion !== JOURNAL_FORMAT) return fail();
    const ids = new Set<string>();
    for (const [list, check] of [[value.checkIns, isCheckIn], [value.decisions, isDecision], [value.reflections, isReflection]] as const) {
        if (!Array.isArray(list) || list.length > LIMITS.entries) return fail();
        for (const entry of list) {
            if (!check(entry) || ids.has(entry.id)) return fail();
            ids.add(entry.id);
        }
    }
    if (!Array.isArray(value.removed) || value.removed.length > LIMITS.entries * 3 || value.removed.some(id => !isId(id) || ids.has(id))) return fail();
    if (!Array.isArray(value.values) || !isText(value.longTermFocus, LIMITS.focus)) return fail();
    const chosen = new Set<unknown>(), categories = new Set<string>();
    for (const item of value.values) {
        if (!isRecord(item) || !includes(lifeValues, item.value) || chosen.has(item.value) || !Array.isArray(item.categoryIds)) return fail();
        chosen.add(item.value);
        // One category supports one value, so shares never count money twice.
        for (const id of item.categoryIds) { if (!isId(id) || categories.has(id)) return fail(); categories.add(id); }
    }
    const goal = value.independence;
    if (goal !== undefined && (!isRecord(goal) || !isText(goal.meaning, LIMITS.focus) || typeof goal.targetMonths !== "number" ||
        !Number.isInteger(goal.targetMonths) || goal.targetMonths < 1 || goal.targetMonths > 1200)) return fail();
}

// ---- Changes: pure functions returning a new journal ----
export interface ChangeContext { id: string; at: string }
function checked(journal: MindJournal): MindJournal {
    if ([journal.checkIns, journal.decisions, journal.reflections].some(list => list.length > LIMITS.entries)) throw new JournalError("LIMIT");
    assertJournal(journal);
    return journal;
}
function findDecision(journal: MindJournal, id: string): Decision {
    const found = journal.decisions.find(decision => decision.id === id);
    if (!found) throw new JournalError("NOT_FOUND");
    return found;
}
const replaceDecision = (journal: MindJournal, next: Decision) =>
    checked({ ...journal, decisions: journal.decisions.map(decision => decision.id === next.id ? next : decision) });

export const addCheckIn = (journal: MindJournal, draft: Omit<CheckIn, "id" | "at">, context: ChangeContext) =>
    checked({ ...journal, checkIns: [...journal.checkIns, { ...draft, note: draft.note.trim(), ...context }] });

export type DecisionDraft = Pick<Decision, "title" | "reason" | "emotion" | "options" | "risks" | "values" | "important" | "answers" | "pauseUntil" | "reviewOn">;
export const addDecision = (journal: MindJournal, draft: DecisionDraft, { id, at }: ChangeContext) =>
    checked({ ...journal, decisions: [...journal.decisions, { ...draft, title: draft.title.trim(), id, at, updatedAt: at, status: "considering", outcome: "", lesson: "" }] });
export const updateDecision = (journal: MindJournal, id: string, changes: Partial<DecisionDraft>, at: string) =>
    replaceDecision(journal, { ...findDecision(journal, id), ...changes, updatedAt: at });
/** Choosing is always possible, including while a pause is still running. */
export function settleDecision(journal: MindJournal, id: string, status: DecisionStatus, at: string): MindJournal {
    const { decidedAt: _previous, ...rest } = findDecision(journal, id);
    return replaceDecision(journal, { ...rest, status, updatedAt: at, ...(status === "considering" ? {} : { decidedAt: at }) });
}
export function reviewDecision(journal: MindJournal, id: string, outcome: string, lesson: string, at: string): MindJournal {
    const current = findDecision(journal, id);
    if (current.status === "considering") throw new JournalError("INVALID");
    return replaceDecision(journal, { ...current, outcome: outcome.trim(), lesson: lesson.trim(), reviewedAt: at, updatedAt: at });
}
export const addReflection = (journal: MindJournal, draft: { text: string; promptId?: string }, { id, at }: ChangeContext) =>
    checked({ ...journal, reflections: [...journal.reflections, { ...draft, text: draft.text.trim(), id, at, updatedAt: at }] });
export function removeEntry(journal: MindJournal, id: string): MindJournal {
    const known = [...journal.checkIns, ...journal.decisions, ...journal.reflections].some(entry => entry.id === id);
    if (!known) throw new JournalError("NOT_FOUND");
    const keep = <T extends { id: string }>(list: T[]) => list.filter(entry => entry.id !== id);
    return checked({
        ...journal, checkIns: keep(journal.checkIns), decisions: keep(journal.decisions), reflections: keep(journal.reflections),
        removed: [...journal.removed, id],
    });
}
export const setValues = (journal: MindJournal, values: ValueChoice[]) => checked({ ...journal, values });
export const setFocus = (journal: MindJournal, longTermFocus: string) => checked({ ...journal, longTermFocus: longTermFocus.trim() });
export function setIndependence(journal: MindJournal, goal: MindJournal["independence"]): MindJournal {
    const { independence: _previous, ...rest } = journal;
    return checked(goal ? { ...rest, independence: goal } : rest);
}

/** Lossless union by id for imports. The later edit wins; deletions on either side stay deleted. */
export function mergeJournals(current: MindJournal, incoming: MindJournal): MindJournal {
    assertJournal(current);
    assertJournal(incoming);
    const removed = [...new Set([...current.removed, ...incoming.removed])], gone = new Set(removed);
    const stamp = (entry: { at: string; updatedAt?: string }) => Date.parse(entry.updatedAt ?? entry.at);
    function union<T extends { id: string; at: string; updatedAt?: string }>(own: T[], other: T[]): T[] {
        const merged = new Map(own.map(entry => [entry.id, entry]));
        for (const entry of other) {
            const existing = merged.get(entry.id);
            if (!existing || stamp(entry) > stamp(existing)) merged.set(entry.id, entry);
        }
        return [...merged.values()].filter(entry => !gone.has(entry.id)).sort((x, y) => x.at.localeCompare(y.at) || x.id.localeCompare(y.id));
    }
    const independence = current.independence ?? incoming.independence;
    return checked({
        formatVersion: JOURNAL_FORMAT, removed,
        checkIns: union(current.checkIns, incoming.checkIns),
        decisions: union(current.decisions, incoming.decisions),
        reflections: union(current.reflections, incoming.reflections),
        values: current.values.length ? current.values : incoming.values,
        longTermFocus: current.longTermFocus || incoming.longTermFocus,
        ...(independence ? { independence } : {}),
    });
}

// ---- Portable format ----
const EXPORT_APP = "MafiKO-Mind";
export function serializeJournal(journal: MindJournal, exportedAt: string): string {
    assertJournal(journal);
    return JSON.stringify({ app: EXPORT_APP, exportedAt, journal }, null, 2);
}
export function parseJournal(text: string): MindJournal {
    let value: unknown;
    try { value = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new JournalError("INVALID"); }
    if (!isRecord(value) || value.app !== EXPORT_APP) throw new JournalError("INVALID");
    assertJournal(value.journal);
    return value.journal;
}
