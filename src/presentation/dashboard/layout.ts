/** Personal arrangement of dashboard widgets. A display preference: ids only, no financial data. */
export const LAYOUT_KEY = "mafiko.preferences.dashboard";
export const layers = ["overview", "intelligence", "awareness"] as const;
export type Layer = typeof layers[number];
export const defaultWidgets = {
    overview: ["flow", "goals", "budgets", "due"],
    intelligence: ["trend", "projection", "stability", "spending", "allocation", "indicators"],
    awareness: ["checkin", "decisions", "feelings", "values", "independence"],
} as const satisfies Record<Layer, readonly string[]>;
export type WidgetId = typeof defaultWidgets[Layer][number];
/** The due list can be moved but not hidden: it carries obligations. */
export const essentialWidgets: readonly WidgetId[] = ["due"];
export interface DashboardLayout { order: Record<Layer, WidgetId[]>; hidden: WidgetId[] }

export const defaultLayout = (): DashboardLayout => ({
    order: { overview: [...defaultWidgets.overview], intelligence: [...defaultWidgets.intelligence], awareness: [...defaultWidgets.awareness] },
    hidden: ["indicators"],
});
/** Accepts anything stored by any version: unknown ids are dropped, new widgets appear at the end. */
export function normalizeLayout(value: unknown): DashboardLayout {
    const fallback = defaultLayout();
    if (typeof value !== "object" || value === null) return fallback;
    const { order, hidden } = value as { order?: Record<string, unknown>; hidden?: unknown };
    const result = { order: {} as Record<Layer, WidgetId[]>, hidden: [] as WidgetId[] };
    for (const layer of layers) {
        const allowed: readonly WidgetId[] = defaultWidgets[layer], saved = order?.[layer];
        const kept = Array.isArray(saved) ? [...new Set(saved.filter((id): id is WidgetId => allowed.includes(id)))] : [];
        result.order[layer] = [...kept, ...allowed.filter(id => !kept.includes(id))];
    }
    const every = layers.flatMap(layer => result.order[layer]);
    result.hidden = Array.isArray(hidden) ? [...new Set(hidden.filter((id): id is WidgetId => every.includes(id) && !essentialWidgets.includes(id)))] : fallback.hidden;
    return result;
}
export const layerOf = (id: WidgetId): Layer => layers.find(layer => (defaultWidgets[layer] as readonly string[]).includes(id))!;

/** Move among visible neighbours, so hidden widgets never swallow a step. */
export function moveWidget(layout: DashboardLayout, id: WidgetId, step: -1 | 1): DashboardLayout {
    const layer = layerOf(id), list = [...layout.order[layer]], from = list.indexOf(id);
    let to = from + step;
    while (list[to] !== undefined && layout.hidden.includes(list[to])) to += step;
    if (list[to] === undefined) return layout;
    list.splice(from, 1); list.splice(to, 0, id);
    return { ...layout, order: { ...layout.order, [layer]: list } };
}
/** Drop one widget in front of another in the same layer. */
export function placeBefore(layout: DashboardLayout, id: WidgetId, target: WidgetId): DashboardLayout {
    const layer = layerOf(id);
    if (id === target || layerOf(target) !== layer) return layout;
    const list = layout.order[layer].filter(item => item !== id);
    const down = layout.order[layer].indexOf(id) < layout.order[layer].indexOf(target);
    list.splice(list.indexOf(target) + (down ? 1 : 0), 0, id);
    return { ...layout, order: { ...layout.order, [layer]: list } };
}
export function setHidden(layout: DashboardLayout, id: WidgetId, hide: boolean): DashboardLayout {
    if (hide && essentialWidgets.includes(id)) return layout;
    const hidden = layout.hidden.filter(item => item !== id);
    return { ...layout, hidden: hide ? [...hidden, id] : hidden };
}
export function readLayout(): DashboardLayout {
    try { return normalizeLayout(JSON.parse(globalThis.localStorage?.getItem(LAYOUT_KEY) ?? "null")); } catch { return defaultLayout(); }
}
export function saveLayout(layout: DashboardLayout): void {
    try { globalThis.localStorage?.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch { /* arrangement lasts for this page only */ }
}
