import type { ThemeId } from "./theme-catalog";

/**
 * Original decorative scenes, drawn as inline SVG so they inherit the active
 * theme's --s1…--s5 colours, need no network and can be paused by CSS. They are
 * never charts and carry no information (aria-hidden). All markup below is a
 * constant or produced from numeric constants; no user data reaches it.
 * Classes: s-drift, s-sway, s-glow, s-fall are animated in motion.css only.
 */
const W = 1200, H = 400;
const n = (value: number) => Number(value.toFixed(1));

// Small deterministic generator: scenes look the same on every load.
function sequence(seed: number): () => number {
    let state = seed;
    return () => (state = (state * 16807) % 2147483647) / 2147483647;
}
function stars(count: number, seed: number, maxY: number, color = "var(--s4)"): string {
    const next = sequence(seed);
    return Array.from({ length: count }, () => {
        const x = n(next() * W), y = n(next() * maxY), r = n(.6 + next() * 1.2), o = n(.25 + next() * .6);
        return `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" opacity="${o}"/>`;
    }).join("");
}
/** A smooth ridge or wave: midpoint-quadratic curve through evenly spaced points, closed to the floor. */
function ridge(points: readonly number[], fill: string, attributes = ""): string {
    const step = W / (points.length - 1);
    let d = `M0 ${H} L0 ${points[0]}`;
    for (let i = 0; i < points.length - 1; i++) {
        const x = i * step, mid = (points[i] + points[i + 1]) / 2;
        d += ` Q${n(x)} ${points[i]} ${n(x + step / 2)} ${n(mid)}`;
    }
    d += ` L${W} ${points[points.length - 1]} L${W} ${H} Z`;
    return `<path d="${d}" fill="${fill}" ${attributes}/>`;
}
function wave(y: number, amplitude: number, length: number, fill: string, opacity: number, cls: string): string {
    // Drawn one wavelength wider on both sides so horizontal drift never shows an edge.
    let d = `M${-length} ${H} L${-length} ${y}`;
    for (let x = -length; x < W + length; x += length)
        d += ` q${n(length / 4)} ${-amplitude} ${n(length / 2)} 0 t${n(length / 2)} 0`;
    return `<path class="${cls}" d="${d} L${W + length} ${H} Z" fill="${fill}" opacity="${opacity}"/>`;
}
function blossom(x: number, y: number, size: number, petal: string, heart: string, turn = 0): string {
    const petals = Array.from({ length: 5 }, (_, i) =>
        `<path d="M0 0C${-size * .62} ${-size * .35} ${-size * .5} ${-size * 1.05} ${-size * .1} ${-size} L0 ${-size * .86} L${size * .1} ${-size} C${size * .5} ${-size * 1.05} ${size * .62} ${-size * .35} 0 0Z" transform="rotate(${turn + i * 72})"/>`).join("");
    const stamens = Array.from({ length: 5 }, (_, i) => {
        const a = (turn + 36 + i * 72) * Math.PI / 180;
        return `<circle cx="${n(Math.sin(a) * size * .32)}" cy="${n(-Math.cos(a) * size * .32)}" r="${n(size * .06)}"/>`;
    }).join("");
    return `<g transform="translate(${x} ${y})"><g fill="${petal}">${petals}</g><g fill="${heart}"><circle r="${n(size * .15)}"/>${stamens}</g></g>`;
}
function bud(x: number, y: number, size: number, fill: string): string {
    return `<circle cx="${x}" cy="${y}" r="${size}" fill="${fill}"/>`;
}
function burst(x: number, y: number, radius: number, rays: number, color: string, delay: number): string {
    const lines = Array.from({ length: rays }, (_, i) => {
        const a = i / rays * Math.PI * 2, inner = radius * (i % 2 ? .35 : .22), outer = radius * (i % 2 ? .82 : 1);
        const ex = Math.cos(a) * outer, ey = Math.sin(a) * outer + outer * outer / radius * .1;
        return `<path d="M${n(x + Math.cos(a) * inner)} ${n(y + Math.sin(a) * inner)}L${n(x + ex)} ${n(y + ey)}"/><circle cx="${n(x + ex)}" cy="${n(y + ey)}" r="1.8" fill="${color}" stroke="none"/>`;
    }).join("");
    return `<g class="s-glow" style="animation-delay:${delay}s" stroke="${color}" stroke-width="1.6" stroke-linecap="round" opacity=".85">${lines}</g>`;
}
function lantern(x: number, y: number, scale: number, delay: number): string {
    return `<g transform="translate(${x} ${y}) scale(${scale})"><g class="s-sway" style="animation-delay:${delay}s"><path d="M0 -140V-34" stroke="var(--s4)" stroke-width="1.5" opacity=".7"/><rect x="-14" y="-36" width="28" height="8" rx="2" fill="var(--s1)"/><ellipse rx="40" ry="31" fill="var(--s5)"/><path d="M-20-27C-32-10-32 10-20 27M20-27C32-10 32 10 20 27M0-31V31" fill="none" stroke="var(--s4)" stroke-width="1.4" opacity=".55"/><rect x="-14" y="28" width="28" height="8" rx="2" fill="var(--s1)"/><path d="M-7 36v26M0 36v32M7 36v26" stroke="var(--s1)" stroke-width="2" stroke-linecap="round"/></g></g>`;
}
function falling(count: number, seed: number, shape: string): string {
    const next = sequence(seed);
    return Array.from({ length: count }, (_, i) => {
        const x = n(420 + next() * 760), y = n(60 + next() * 250), a = n(next() * 360), s = n(.6 + next() * .7);
        return `<g class="s-fall" style="animation-delay:${n(-i * 2.3)}s"><g transform="translate(${x} ${y}) rotate(${a}) scale(${s})">${shape}</g></g>`;
    }).join("");
}

const scenes: Record<ThemeId, () => string> = {
    // Contour lines of still water: one calm level, many ripples.
    classic: () => {
        const rings = Array.from({ length: 11 }, (_, i) => `<ellipse cx="905" cy="212" rx="${60 + i * 46}" ry="${15 + i * 13.5}" stroke-opacity="${n(.62 - i * .05)}"/>`).join("");
        return `<defs><radialGradient id="sc-a"><stop stop-color="var(--s2)" stop-opacity=".75"/><stop offset="1" stop-color="var(--s2)" stop-opacity="0"/></radialGradient></defs>
        <ellipse class="s-glow" cx="905" cy="170" rx="430" ry="240" fill="url(#sc-a)"/>
        <circle cx="905" cy="118" r="37" fill="var(--s4)" opacity=".92"/>
        <g class="s-drift" fill="none" stroke="var(--s3)" stroke-width="1.2">${rings}</g>
        <ellipse cx="905" cy="212" rx="38" ry="7" fill="var(--s4)" opacity=".5"/>`;
    },
    midnight: () => `<defs><radialGradient id="sc-b"><stop stop-color="var(--s4)" stop-opacity=".32"/><stop offset="1" stop-color="var(--s4)" stop-opacity="0"/></radialGradient></defs>
        ${stars(90, 11, 250)}<circle class="s-glow" cx="935" cy="112" r="150" fill="url(#sc-b)"/><circle cx="935" cy="112" r="42" fill="var(--s4)"/><g fill="var(--s5)" opacity=".22"><circle cx="922" cy="102" r="9"/><circle cx="948" cy="122" r="6"/><circle cx="941" cy="94" r="4"/></g>
        ${ridge([318, 262, 292, 214, 268, 182, 236, 206, 258], "var(--s1)")}${ridge([346, 318, 330, 276, 312, 262, 296, 252, 300], "var(--s2)")}${ridge([380, 366, 352, 362, 336, 350, 326, 344, 334], "var(--s3)")}`,
    aurora: () => {
        const curtain = (x: number, width: number, color: string, delay: number, opacity: number) =>
            `<path class="s-drift" style="animation-delay:${delay}s" d="M${x} 330 C${x - 60} 230 ${x + 70} 170 ${x + 10} 20 L${x + width} 0 C${x + width + 70} 150 ${x + width - 50} 230 ${x + width + 40} 330Z" fill="${color}" opacity="${opacity}" filter="url(#sc-blur)"/>`;
        return `<defs><filter id="sc-blur" x="-30%" y="-20%" width="160%" height="140%"><feGaussianBlur stdDeviation="22"/></filter></defs>
        ${stars(70, 23, 260)}${curtain(560, 150, "var(--s2)", -4, .5)}${curtain(700, 190, "var(--s1)", 0, .62)}${curtain(900, 130, "var(--s3)", -9, .5)}${curtain(1010, 160, "var(--s1)", -14, .42)}
        ${ridge([352, 336, 344, 306, 330, 296, 318, 290, 312], "var(--s5)")}`;
    },
    // Raked sand around two stones.
    zen: () => {
        const rake = Array.from({ length: 13 }, (_, i) => `<path d="M0 ${168 + i * 19}H1200"/>`).join("");
        const around = (x: number, y: number, rx: number, ry: number, count: number) => Array.from({ length: count }, (_, i) =>
            `<ellipse cx="${x}" cy="${y}" rx="${rx + i * 19}" ry="${ry + i * 9.5}" fill="${i === count - 1 ? "url(#sc-s)" : "none"}"/>`).reverse().join("");
        return `<defs><linearGradient id="sc-s" x2="0" y2="1"><stop stop-color="var(--hero-b)"/><stop offset="1" stop-color="var(--hero-b)"/></linearGradient></defs>
        <circle class="s-glow" cx="1010" cy="150" r="66" fill="none" stroke="var(--s2)" stroke-width="9" stroke-linecap="round" stroke-dasharray="372 60" transform="rotate(-62 1010 150)" opacity=".5"/>
        <g fill="none" stroke="var(--s1)" stroke-width="2.4">${rake}${around(880, 292, 88, 38, 6)}${around(1062, 330, 44, 18, 4)}</g>
        <path d="M806 300c0-38 34-72 78-70 42 2 72 36 70 68-2 20-30 28-74 28s-74-6-74-26z" fill="var(--s3)"/><path d="M826 282c8-24 30-40 58-40 16 0 30 6 42 16-24-6-44-6-62 2-16 6-28 14-38 22z" fill="var(--s4)" opacity=".55"/>
        <path d="M1028 334c0-18 16-32 36-32s36 12 36 30c0 12-14 16-36 16s-36-3-36-14z" fill="var(--s5)"/>`;
    },
    ocean: () => `<defs><radialGradient id="sc-c"><stop stop-color="var(--s4)" stop-opacity=".55"/><stop offset="1" stop-color="var(--s4)" stop-opacity="0"/></radialGradient></defs>
        <circle class="s-glow" cx="900" cy="190" r="230" fill="url(#sc-c)"/><circle cx="900" cy="190" r="52" fill="var(--s4)" opacity=".95"/>
        <g stroke="var(--s4)" stroke-linecap="round" stroke-width="3" opacity=".6"><path d="M838 236h124M858 250h84M874 264h52"/></g>
        ${wave(214, 14, 400, "var(--s1)", .8, "s-drift")}${wave(262, 20, 520, "var(--s2)", .92, "s-drift s-slow")}${wave(314, 22, 640, "var(--s3)", .96, "s-drift")}${wave(362, 16, 460, "var(--s5)", 1, "s-drift s-slow")}`,
    sakura: () => {
        const flowers: [number, number, number, number][] = [[742, 118, 27, 10], [806, 78, 32, 40], [868, 132, 36, 0], [932, 84, 30, 24], [978, 150, 38, 50], [1046, 102, 34, 12], [1098, 176, 40, 34], [1150, 116, 32, 5], [1004, 62, 24, 20], [1120, 60, 26, 60], [842, 40, 22, 15], [900, 188, 24, 32], [1040, 214, 28, 8]];
        return `<circle cx="1000" cy="130" r="250" fill="var(--s5)" opacity=".5"/>
        <g class="s-sway"><g fill="none" stroke="var(--s3)" stroke-linecap="round"><path d="M1210 22C1130 74 1060 118 980 118S800 92 700 146" stroke-width="10"/><path d="M1056 106c-30-28-64-44-104-46M944 122c-24 26-46 50-52 78M1096 86c6 44 14 72 34 106M868 106c-14-26-26-46-50-60" stroke-width="5"/></g>
        ${[[704, 146, 7], [776, 134, 6], [820, 46, 6], [952, 58, 7], [890, 204, 6], [1132, 196, 7], [1184, 68, 6]].map(([x, y, r]) => bud(x, y, r, "var(--s2)")).join("")}
        ${flowers.map(([x, y, s, t], i) => blossom(x, y, s, i % 3 ? "var(--s1)" : "var(--s2)", "var(--s4)", t)).join("")}</g>
        ${falling(9, 41, `<path d="M0 0C-7-4-7-13 0-14 7-13 7-4 0 0Z" fill="var(--s2)" opacity=".8"/>`)}`;
    },
    autumn: () => `<defs><radialGradient id="sc-d"><stop stop-color="var(--s4)" stop-opacity=".5"/><stop offset="1" stop-color="var(--s4)" stop-opacity="0"/></radialGradient></defs>
        <circle class="s-glow" cx="930" cy="130" r="220" fill="url(#sc-d)"/><circle cx="930" cy="130" r="46" fill="var(--s4)"/>
        ${ridge([300, 262, 284, 222, 246, 196, 226, 188, 214], "var(--s1)", 'opacity=".75"')}${ridge([334, 308, 318, 268, 290, 250, 282, 244, 268], "var(--s2)", 'opacity=".92"')}${ridge([372, 356, 344, 340, 322, 332, 308, 322, 306], "var(--s3)")}
        ${[[760, 330], [800, 322], [848, 330], [1010, 316], [1060, 310], [1116, 318], [1168, 308]].map(([x, y], i) => `<path d="M${x} ${y}c-13-6-17-26 0-44 17 18 13 38 0 44zM${x} ${y - 14}v24" fill="${i % 2 ? "var(--s1)" : "var(--s4)"}" stroke="var(--s5)" stroke-width="1.6"/>`).join("")}
        ${falling(8, 67, `<path d="M0 0C-9-5-10-15 0-22 10-15 9-5 0 0ZM0-18V6" fill="var(--s4)" stroke="var(--s3)" stroke-width="1" opacity=".85"/>`)}`,
    // The photographic banner bundled since v1.0.0-rc.1 is painted by dashboard.css.
    christmas: () => "",
    "new-year": () => {
        const next = sequence(97);
        const towers = Array.from({ length: 26 }, (_, i) => {
            const height = 26 + next() * 74, width = 30 + next() * 24, x = 380 + i * 33;
            return `<rect x="${n(x)}" y="${n(H - 34 - height)}" width="${n(width)}" height="${n(height + 40)}"/>`;
        }).join("");
        const lights = Array.from({ length: 64 }, () => `<rect x="${n(390 + next() * 800)}" y="${n(338 + next() * 50)}" width="3" height="4" opacity="${n(.3 + next() * .6)}"/>`).join("");
        return `${stars(50, 5, 220, "var(--s3)")}${burst(890, 126, 98, 28, "var(--s1)", 0)}${burst(1072, 92, 66, 22, "var(--s2)", -3)}${burst(726, 104, 52, 18, "var(--s3)", -6)}${burst(1140, 214, 40, 16, "var(--s1)", -4.5)}
        <g fill="var(--s4)">${towers}</g><g fill="var(--s1)">${lights}</g>`;
    },
    tet: () => {
        const flowers: [number, number, number, number, number][] = [[716, 214, 24, 12, 1], [770, 168, 30, 40, 0], [834, 204, 26, 5, 1], [866, 132, 34, 24, 0], [930, 172, 38, 52, 0], [962, 96, 28, 14, 1], [1020, 140, 40, 30, 0], [1082, 88, 32, 8, 0], [1112, 168, 34, 44, 1], [1166, 118, 38, 20, 0], [1000, 212, 24, 36, 1], [1068, 226, 28, 16, 0]];
        return `<g class="s-sway"><g fill="none" stroke="var(--s3)" stroke-linecap="round"><path d="M1212 232C1140 172 1070 170 1000 164S830 168 690 226" stroke-width="11"/><path d="M1012 164c-18-34-34-58-60-76M880 168c-10-22-16-34-20-48M1112 184c2-40-10-74-34-104M966 166c14 26 28 42 40 54M772 192c-4-14-4-22-4-34" stroke-width="5"/></g>
        ${[[694, 226, 7], [752, 150, 6], [948, 80, 7], [1044, 66, 6], [1188, 92, 6], [820, 226, 6]].map(([x, y, r]) => bud(x, y, r, "var(--s1)")).join("")}
        ${flowers.map(([x, y, s, t, pink]) => blossom(x, y, s, pink ? "var(--s2)" : "var(--s1)", pink ? "var(--s4)" : "var(--s5)", t)).join("")}</g>
        ${lantern(640, 118, 1, 0)}${lantern(566, 80, .68, -2)}
        ${falling(8, 29, `<path d="M0 0C-7-4-7-13 0-14 7-13 7-4 0 0Z" fill="var(--s1)" opacity=".85"/>`)}`;
    },
};

let instance = 0;
/** Replace the host's content with the decorative scene for a theme. */
export function mountScene(host: HTMLElement, theme: ThemeId): void {
    const body = scenes[theme]();
    host.setAttribute("aria-hidden", "true");
    host.dataset.scene = theme;
    if (!body) { host.replaceChildren(); return; }
    // Gradient and filter ids must stay unique when several scenes share a page.
    const suffix = "-" + ++instance;
    const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMaxYMax slice" focusable="false">${body.replace(/sc-[a-z]+/g, id => id + suffix)}</svg>`;
    const parsed = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
    host.replaceChildren(document.importNode(parsed, true));
}
