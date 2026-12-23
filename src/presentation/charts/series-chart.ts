import { h, svg } from "../shared/dom.js";

/**
 * Dependency-free time chart for bars, lines and a low/high band. Drawn at the
 * container's real pixel width, so labels stay readable from 320px to 4K.
 * Reading a point works with mouse, touch and keyboard: the chart is exposed as a
 * slider whose value text is the full reading of the selected period.
 */
export interface ChartSeries { label: string; color: string; values: readonly (number | null)[]; kind: "bar" | "line"; dashed?: boolean; area?: boolean }
export interface ChartOptions {
    label: string;
    periods: readonly string[];
    series: readonly ChartSeries[];
    /** Shaded range between two sets of values, e.g. lowest and highest month. */
    band?: { label: string; color: string; low: readonly (number | null)[]; high: readonly (number | null)[] };
    /** A constant reference level: the still line. */
    still?: { label: string; value: number };
    format: (value: number) => string;
    compact: (value: number) => string;
    height?: number;
    /** Chart drawn over hero artwork: no grid, inherits the hero colours. */
    bare?: boolean;
    legend?: boolean;
    lineClass?: string;
}
const known = (value: number | null): value is number => value !== null;

function niceStep(span: number, count: number): number {
    const raw = span / count, power = 10 ** Math.floor(Math.log10(raw)), unit = raw / power;
    return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

export function mountSeriesChart(host: HTMLElement, options: ChartOptions): () => void {
    const { periods, series, band, still, format, compact, bare = false } = options;
    const count = periods.length;
    const root = h("div", { class: "chart" + (bare ? " chart-bare" : ""), tabindex: "0", role: "slider", "aria-label": options.label, "aria-orientation": "horizontal", "aria-valuemin": 1, "aria-valuemax": count });
    const plot = h("div", { class: "chart-plot" }), tip = h("div", { class: "chart-tip", "aria-hidden": "true" });
    tip.hidden = true;
    root.append(plot, tip);
    host.replaceChildren(root);
    if (options.legend !== false && (series.length > 1 || band || still)) {
        const legend = h("div", { class: "legend", "aria-hidden": "true" });
        const entry = (label: string, color: string, style: string) => { const node = h("span", { class: style, text: label }); node.style.setProperty("--swatch", color); legend.append(node); };
        for (const item of series) entry(item.label, item.color, item.kind === "bar" ? "legend-bar" : item.dashed ? "legend-dash" : "legend-line");
        if (band) entry(band.label, band.color, "legend-band");
        if (still) entry(still.label, bare ? "currentColor" : "var(--muted)", "legend-dash");
        host.append(legend);
    }

    const all = [...series.flatMap(item => item.values), ...(band ? [...band.low, ...band.high] : [])].filter(known);
    if (still) all.push(still.value);
    const hasBars = series.some(item => item.kind === "bar");
    let low = Math.min(...all), high = Math.max(...all);
    if (hasBars) { low = Math.min(0, low); high = Math.max(0, high); }
    if (low === high) { const pad = Math.abs(low) * .1 || 1; low -= pad; high += pad; }
    const step = niceStep(high - low, 3);
    const ticks: number[] = [];
    if (bare) { const pad = (high - low) * .12; low -= pad; high += pad; }
    else {
        low = Math.floor(low / step) * step; high = Math.ceil(high / step) * step;
        for (let value = low; value <= high + step / 2; value += step) ticks.push(value);
    }

    let selected = count - 1, width = 0, positions: number[] = [], cursor: SVGGElement | undefined, y = (_value: number) => 0;
    const height = options.height ?? 210;
    let first = true;

    function draw(): void {
        const available = Math.floor(plot.clientWidth);
        if (available < 40 || available === width) return;
        width = available;
        const labels = ticks.map(compact);
        const left = bare ? 0 : Math.min(width * .26, Math.max(...labels.map(text => text.length), 1) * 7 + 12);
        const right = bare ? 0 : 8, top = bare ? 6 : 12, bottom = bare ? 0 : 26, inner = height - top - bottom;
        y = value => top + (high - value) / (high - low) * inner;
        const slot = (width - left - right) / count;
        positions = periods.map((_, index) => bare && count > 1 ? index * width / (count - 1) : left + slot * (index + .5));
        const canvas = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true", focusable: "false", class: first ? "chart-first" : "" });
        for (const [index, value] of ticks.entries()) {
            const at = y(value), zero = Math.abs(value) < step / 1e6;
            canvas.append(svg("line", { x1: left, x2: width - right, y1: at, y2: at, class: zero ? "chart-zero" : "chart-grid" }),
                svg("text", { x: left - 8, y: at + 4, "text-anchor": "end", class: "chart-label" }, labels[index]));
        }
        const path = (values: readonly (number | null)[]) => values.reduce<string>((d, value, index) =>
            !known(value) ? d : d + (d === "" || !known(values[index - 1] ?? null) ? "M" : "L") + positions[index].toFixed(1) + " " + y(value).toFixed(1), "");
        if (band) {
            const points = periods.map((_, index) => [band.low[index], band.high[index], positions[index]] as const).filter((point): point is readonly [number, number, number] => known(point[0]) && known(point[1]));
            if (points.length > 1) {
                const upper = points.map(([, value, x], index) => (index ? "L" : "M") + x.toFixed(1) + " " + y(value).toFixed(1)).join("");
                const lower = [...points].reverse().map(([value, , x]) => "L" + x.toFixed(1) + " " + y(value).toFixed(1)).join("");
                canvas.append(svg("path", { d: upper + lower + "Z", fill: band.color, class: "chart-band" }));
            }
        }
        if (still) canvas.append(svg("line", { x1: left, x2: width - right, y1: y(still.value), y2: y(still.value), class: "chart-still" }));
        const bars = series.filter(item => item.kind === "bar"), barWidth = Math.min(26, slot * .74 / Math.max(1, bars.length));
        for (const [order, item] of bars.entries()) for (const [index, value] of item.values.entries()) {
            if (!known(value) || value === 0) continue;
            const from = Math.min(y(0), y(value)), size = Math.max(1, Math.abs(y(value) - y(0)));
            canvas.append(svg("rect", { x: positions[index] + (order - bars.length / 2) * barWidth + 1, y: from, width: Math.max(1, barWidth - 2), height: size, rx: Math.min(4, barWidth / 4), fill: item.color, class: "chart-bar" }));
        }
        for (const item of series.filter(entry => entry.kind === "line")) {
            const d = path(item.values);
            const drawn = item.values.map((value, index) => known(value) ? positions[index] : null).filter(known);
            if (item.area && drawn.length > 1) canvas.append(svg("path", { d: `${d}L${drawn[drawn.length - 1].toFixed(1)} ${height - bottom}L${drawn[0].toFixed(1)} ${height - bottom}Z`, fill: item.color, class: "chart-area" }));
            canvas.append(svg("path", { d, stroke: item.color, class: (item.dashed ? "chart-dashed" : "chart-line") + (options.lineClass ? " " + options.lineClass : ""), ...(item.dashed ? {} : { pathLength: 1 }) }));
            if (drawn.length === 1) canvas.append(svg("circle", { cx: drawn[0], cy: y(item.values.find(known)!), r: 4, fill: item.color }));
        }
        if (!bare) {
            const every = Math.ceil(count * 46 / (width - left - right));
            for (const [index, period] of periods.entries()) if ((count - 1 - index) % every === 0)
                canvas.append(svg("text", { x: positions[index], y: height - 7, "text-anchor": "middle", class: "chart-label" }, period));
        }
        cursor = svg("g", { class: "chart-cursor" });
        canvas.append(cursor);
        plot.replaceChildren(canvas);
        first = false;
        if (!tip.hidden) point();
    }
    const readings = () => [
        ...series.map(item => [item.label, item.values[selected], item.color] as const),
        ...(band ? [[band.label, null, band.color] as const] : []),
    ];
    function valueText(): string {
        const parts = series.filter(item => known(item.values[selected])).map(item => item.label + ": " + format(item.values[selected]!));
        if (band && known(band.low[selected]) && known(band.high[selected])) parts.push(band.label + ": " + format(band.low[selected]!) + " – " + format(band.high[selected]!));
        return periods[selected] + ". " + parts.join(", ");
    }
    function point(): void {
        root.setAttribute("aria-valuenow", String(selected + 1));
        root.setAttribute("aria-valuetext", valueText());
        if (!cursor || !positions.length) return;
        const x = positions[selected];
        cursor.replaceChildren(svg("line", { x1: x, x2: x, y1: 0, y2: height - (bare ? 0 : 26) }));
        for (const item of series) if (item.kind === "line" && known(item.values[selected])) cursor.append(svg("circle", { cx: x, cy: y(item.values[selected]!), r: 5, fill: item.color }));
        tip.replaceChildren(h("strong", { text: periods[selected] }));
        for (const [label, value, color] of readings()) {
            const text = known(value ?? null) ? format(value!) : band && label === band.label && known(band.low[selected]) && known(band.high[selected]) ? format(band.low[selected]!) + " – " + format(band.high[selected]!) : undefined;
            if (!text) continue;
            const mark = h("i"); mark.style.background = color;
            tip.append(h("span", {}, mark, label), h("b", { class: "private-amount", text }));
        }
        tip.hidden = false;
        const limit = root.clientWidth - tip.offsetWidth - 4;
        tip.style.left = Math.max(4, Math.min(limit, x < width / 2 ? x + 14 : x - tip.offsetWidth - 14)) + "px";
    }
    function nearest(event: PointerEvent): void {
        const x = event.clientX - plot.getBoundingClientRect().left;
        let best = 0;
        for (const [index, position] of positions.entries()) if (Math.abs(position - x) < Math.abs(positions[best] - x)) best = index;
        if (best === selected && !tip.hidden) return;
        selected = best; point();
    }
    const clear = () => { if (document.activeElement === root) return; tip.hidden = true; cursor?.replaceChildren(); };
    root.addEventListener("pointermove", nearest);
    root.addEventListener("pointerdown", nearest);
    root.addEventListener("pointerleave", clear);
    root.addEventListener("focus", () => { if (root.matches(":focus-visible")) point(); });
    root.addEventListener("blur", () => { tip.hidden = true; cursor?.replaceChildren(); });
    root.addEventListener("keydown", event => {
        const next = ({ ArrowLeft: selected - 1, ArrowDown: selected - 1, ArrowRight: selected + 1, ArrowUp: selected + 1, Home: 0, End: count - 1 } as Record<string, number>)[event.key];
        if (event.key === "Escape") { tip.hidden = true; cursor?.replaceChildren(); return; }
        if (next === undefined) return;
        event.preventDefault();
        selected = Math.max(0, Math.min(count - 1, next)); point();
    });
    root.setAttribute("aria-valuenow", String(count));
    root.setAttribute("aria-valuetext", valueText());
    plot.style.minHeight = height + "px";
    const observer = new ResizeObserver(draw);
    observer.observe(plot);
    draw();
    return () => observer.disconnect();
}
