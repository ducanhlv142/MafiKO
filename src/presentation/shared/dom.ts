/** Small DOM helpers shared by newer views. Text is always set through textContent. */
type Attributes = Record<string, string | number | boolean | undefined>;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: (Node | string | undefined | false)[]): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
        if (value === undefined || value === false) continue;
        if (name === "class") node.className = String(value);
        else if (name === "text") node.textContent = String(value);
        else node.setAttribute(name, value === true ? "" : String(value));
    }
    node.append(...children.filter((child): child is Node | string => child !== undefined && child !== false));
    return node;
}
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: (Node | string)[]): SVGElementTagNameMap[K] {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) if (value !== undefined && value !== false) node.setAttribute(name, String(value));
    node.append(...children);
    return node;
}
export function localDate(date = new Date()): string {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}
/** Animate a DOM change with the View Transitions API when available and wanted. */
export function transition(update: () => void, reduced: boolean): void {
    const start = (document as Document & { startViewTransition?: (callback: () => void) => { finished: Promise<void>; ready: Promise<void> } }).startViewTransition;
    if (reduced || document.hidden || typeof start !== "function") { update(); return; }
    const running = start.call(document, update);
    // A second change may skip the first animation; the DOM update itself still ran.
    running.ready.catch(() => {}); running.finished.catch(() => {});
}
