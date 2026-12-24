import type { CategoryRecord } from "../../domain/finance/category-catalog";

export interface CategoryChoice { id: string; name: string; path: string; depth: number; archived: boolean; parentId?: string }
/** One line of the picker. A group opens its children; "whole" chooses the group itself. */
export interface ChoiceRow { choice: CategoryChoice; level: number; group?: number; whole?: boolean }

const compare = (a: CategoryRecord, b: CategoryRecord) => a.name.localeCompare(b.name, "vi") || a.id.localeCompare(b.id);

/** Offered categories in tree order. A child whose parent is not offered moves up to the nearest one that is. */
export function arrangeChoices(records: readonly CategoryRecord[], offered: ReadonlySet<string>): CategoryChoice[] {
    const byId = new Map(records.map(record => [record.id, record])), children = new Map<string | undefined, CategoryRecord[]>();
    for (const record of records) if (offered.has(record.id)) {
        let parent = record.parentId; const seen = new Set<string>();
        while (parent !== undefined && !offered.has(parent)) {
            if (seen.has(parent)) { parent = undefined; break; }
            seen.add(parent); parent = byId.get(parent)?.parentId;
        }
        children.set(parent, [...children.get(parent) ?? [], record]);
    }
    const result: CategoryChoice[] = [];
    const visit = (parent: CategoryChoice | undefined) => {
        for (const record of (children.get(parent?.id) ?? []).sort(compare)) {
            const choice: CategoryChoice = { id: record.id, name: record.name, path: parent ? parent.path + " / " + record.name : record.name, depth: parent ? parent.depth + 1 : 0, archived: Boolean(record.archived), ...(parent ? { parentId: parent.id } : {}) };
            result.push(choice); visit(choice);
        }
    };
    visit(undefined);
    return result;
}
/** Main categories, plus the children of every open group. */
export function visibleChoices(choices: readonly CategoryChoice[], expanded: ReadonlySet<string>): ChoiceRow[] {
    const count = new Map<string, number>();
    for (const { parentId } of choices) if (parentId !== undefined) count.set(parentId, (count.get(parentId) ?? 0) + 1);
    const shown = new Set<string>(), rows: ChoiceRow[] = [];
    for (const choice of choices) {
        if (choice.parentId !== undefined && !(shown.has(choice.parentId) && expanded.has(choice.parentId))) continue;
        shown.add(choice.id);
        const group = count.get(choice.id);
        rows.push({ choice, level: choice.depth, ...(group ? { group } : {}) });
        if (group && expanded.has(choice.id)) rows.push({ choice, level: choice.depth + 1, whole: true });
    }
    return rows;
}
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
/** Matches with or without Vietnamese accents. Names that match come before parents that match. */
export function searchChoices(choices: readonly CategoryChoice[], query: string): ChoiceRow[] {
    const wanted = plain(query.trim()), found = choices.filter(choice => plain(choice.path).includes(wanted));
    const own = (choice: CategoryChoice) => plain(choice.name).includes(wanted) ? 0 : 1;
    return found.map((choice, index) => ({ choice, index })).sort((a, b) => own(a.choice) - own(b.choice) || a.index - b.index).map(({ choice }) => ({ choice, level: 0 }));
}
