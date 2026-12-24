import { h } from "./dom.js";

let bar: HTMLElement | undefined, timer: number | undefined;
export interface ToastAction { text: string; act(): void }

/** True when a line of text can actually be read: not above the fold, below it, or behind the phone's tab bar. */
export function onScreen(node: Element): boolean {
    const box = node.getBoundingClientRect(), top = document.querySelector("#app-header")?.getBoundingClientRect().bottom ?? 0, tabs = document.querySelector("#mobile-tabs")?.getBoundingClientRect();
    return box.height > 0 && box.top >= top - 4 && box.bottom <= (tabs && tabs.height > 0 ? tabs.top : innerHeight);
}
/**
 * A short copy of a result written somewhere off screen. The line itself stays where it is
 * and is what screen readers announce, so the copy is hidden from them unless it can be acted on.
 */
export function toast(text: string, action?: ToastAction): void {
    clearTimeout(timer); bar?.remove();
    const button = action && h("button", { type: "button", text: action.text });
    bar = h("div", { id: "toast", class: "toast", "aria-hidden": action ? undefined : "true" }, h("span", { text }), button);
    if (button) button.onclick = () => { hideToast(); action!.act(); };
    document.body.append(bar); timer = window.setTimeout(hideToast, action ? 9000 : 5000);
}
export function hideToast(): void { clearTimeout(timer); bar?.remove(); bar = undefined; }

/** Watches the status lines of a page, so saving on a long page never looks like nothing happened. */
export function mountToast(page: HTMLElement): void {
    let acted = -Infinity;
    // Only results of something the person just did are worth floating; loading a page is not.
    for (const type of ["submit", "click", "change"]) document.addEventListener(type, event => { if (event.isTrusted) acted = performance.now(); }, true);
    new MutationObserver(records => {
        const lines = new Set(records.map(record => (record.target instanceof Element ? record.target : record.target.parentElement)?.closest("[role=status]")));
        for (const node of lines) {
            const text = node?.textContent?.trim();
            if (!node || !text || performance.now() - acted > 15_000 || node.closest("dialog,#boot-status,.pwa-panel,[data-quiet]")) continue;
            // Wait for the page to settle: a redraw in the same step may move the line.
            window.setTimeout(() => { if (node.isConnected && node.textContent?.trim() === text && node.getClientRects().length && !onScreen(node)) toast(text); }, 60);
        }
    }).observe(page, { subtree: true, childList: true, characterData: true });
}
