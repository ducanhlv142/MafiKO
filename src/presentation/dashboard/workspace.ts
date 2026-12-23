import { h, transition } from "../shared/dom.js";
import { isMotionReduced } from "../shared/theme.js";
import { uiIcon } from "../shared/ui-icons.js";
import { defaultLayout, essentialWidgets, layerOf, layers, moveWidget, placeBefore, readLayout, saveLayout, setHidden } from "./layout.js";
import type { DashboardLayout, Layer, WidgetId } from "./layout";
import type { DashKey } from "./words";

/** Layer tabs plus the arrangement mode. Works on the page's existing widget elements. */
export function mountWorkspace(tr: (key: DashKey) => string) {
    const tabs = [...document.querySelectorAll<HTMLButtonElement>(".dash-tabs [role=tab]")];
    const customize = document.querySelector<HTMLButtonElement>("#customize")!, tray = document.querySelector<HTMLElement>("#customize-tray")!, hiddenList = document.querySelector<HTMLElement>("#hidden-widgets")!;
    const widgets = new Map([...document.querySelectorAll<HTMLElement>("[data-widget]")].map(node => [node.dataset.widget as WidgetId, node]));
    let layout = readLayout(), editing = false, layer: Layer = "overview", dragged: WidgetId | undefined;

    function select(next: Layer, focus = false): void {
        const change = () => {
            layer = next;
            for (const tab of tabs) {
                const active = tab.dataset.layer === next;
                tab.setAttribute("aria-selected", String(active)); tab.tabIndex = active ? 0 : -1;
                document.getElementById("layer-" + tab.dataset.layer)!.hidden = !active;
                if (active && focus) tab.focus({ preventScroll: true });
            }
            if (editing) renderTray();
        };
        if (next === layer && tabs.some(tab => tab.getAttribute("aria-selected") === "true")) return;
        transition(change, isMotionReduced() || !tabs.some(tab => tab.hasAttribute("aria-selected")));
    }
    tabs.forEach((tab, index) => {
        tab.onclick = () => { select(tab.dataset.layer as Layer); history.replaceState(history.state, "", "#" + tab.dataset.layer); };
        tab.onkeydown = event => {
            const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (!step) return;
            event.preventDefault(); select(tabs[(index + step + tabs.length) % tabs.length].dataset.layer as Layer, true);
        };
    });
    const fromHash = () => { const value = location.hash.slice(1) as Layer; if (layers.includes(value)) select(value); };
    window.addEventListener("hashchange", fromHash);

    // ---- Arrangement ----
    const titleOf = (id: WidgetId) => tr(id);
    for (const [id, node] of widgets) {
        const tools = h("div", { class: "widget-tools" });
        const tool = (icon: string, label: DashKey, act: () => DashboardLayout) => {
            const button = h("button", { type: "button", class: "icon-button", "aria-label": tr(label) + ": " + titleOf(id), title: tr(label) }, uiIcon(icon));
            button.onclick = () => { apply(act()); button.focus({ preventScroll: true }); };
            tools.append(button);
        };
        tools.append(h("span", { class: "grip", "aria-hidden": "true" }, uiIcon("grip")));
        tool("up", "moveUp", () => moveWidget(layout, id, -1)); tool("arrowdown", "moveDown", () => moveWidget(layout, id, 1));
        if (!essentialWidgets.includes(id)) tool("hide", "hide", () => setHidden(layout, id, true));
        node.prepend(tools);
        node.addEventListener("dragstart", event => { if (!editing) return; dragged = id; event.dataTransfer?.setData("text/plain", id); node.classList.add("is-dragged"); });
        node.addEventListener("dragend", () => { dragged = undefined; node.classList.remove("is-dragged"); });
        node.addEventListener("dragover", event => { if (dragged && layerOf(dragged) === layerOf(id)) event.preventDefault(); });
        node.addEventListener("drop", event => { if (!dragged) return; event.preventDefault(); apply(placeBefore(layout, dragged, id)); });
        // Lets the browser animate each widget from its old place to its new one.
        node.style.setProperty("view-transition-name", "widget-" + id);
    }
    function arrange(): void {
        for (const name of layers) {
            const grid = document.querySelector<HTMLElement>(`[data-widgets="${name}"]`)!;
            let half: HTMLElement | undefined;
            for (const id of layout.order[name]) { const node = widgets.get(id)!; grid.append(node); node.hidden = layout.hidden.includes(id); node.draggable = editing;
                // A half-width widget without a neighbour takes the whole row instead of leaving a hole.
                node.classList.remove("is-alone");
                if (node.hidden) continue;
                if (node.classList.contains("wide")) { half?.classList.add("is-alone"); half = undefined; }
                else half = half ? undefined : node;
            }
            half?.classList.add("is-alone");
        }
    }
    function renderTray(): void {
        const hidden = layout.hidden.filter(id => layerOf(id) === layer);
        hiddenList.replaceChildren(...hidden.length ? hidden.map(id => {
            const button = h("button", { type: "button", "aria-label": tr("showWidget") + ": " + titleOf(id) }, uiIcon("plus"), titleOf(id));
            button.onclick = () => apply(setHidden(layout, id, false));
            return button;
        }) : [h("span", { class: "muted", text: tr("nothingHidden") })]);
    }
    function apply(next: DashboardLayout): void {
        if (next === layout) return;
        layout = next; saveLayout(layout);
        transition(() => { arrange(); renderTray(); }, isMotionReduced());
    }
    function setEditing(on: boolean): void {
        editing = on; document.body.classList.toggle("is-arranging", on); tray.hidden = !on;
        customize.setAttribute("aria-pressed", String(on));
        customize.replaceChildren(uiIcon(on ? "check" : "layout"), h("span", { text: tr(on ? "customizeDone" : "customize") }));
        customize.setAttribute("aria-label", tr(on ? "customizeDone" : "customize"));
        arrange(); renderTray();
    }
    customize.onclick = () => setEditing(!editing);
    document.querySelector<HTMLButtonElement>("#layout-reset")!.onclick = () => apply(defaultLayout());
    setEditing(false); select("overview"); fromHash();
    return { setEnabled: (enabled: boolean) => { customize.disabled = !enabled; } };
}
