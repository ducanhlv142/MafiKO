import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { themes } from "../../src/presentation/themes/theme-catalog.js";

const read = name => readFileSync(new URL("../../frontend/styles/" + name, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = read("themes.css"), shell = read("app-shell.css");
const declarations = body => Object.fromEntries([...body.matchAll(/--([\w-]+):([^;]+);/g)].map(match => [match[1], match[2].trim()]));
const block = (source, selector) => {
    const start = source.indexOf(selector + "{");
    if (start < 0) throw new Error("Missing block " + selector);
    return declarations(source.slice(start + selector.length + 1, source.indexOf("}", start)));
};
const palettes = themes.flatMap(({ id }) => {
    const light = block(css, `[data-season="${id}"]`), dark = block(css, `[data-season="${id}"][data-mode="dark"]`);
    return [{ id, mode: "light", own: light, all: { ...light, ...block(shell, ":root") } }, { id, mode: "dark", own: dark, all: { ...light, ...dark, ...block(shell, ':root[data-mode="dark"]') } }];
});
function luminance(hex) {
    const value = hex.length === 4 ? [...hex.slice(1)].map(c => c + c).join("") : hex.slice(1);
    const [r, g, b] = [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16) / 255).map(c => c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };

describe("Theme engine palettes", () => {
    it.each(palettes)("$id / $mode keeps WCAG AA contrast, including financial states", ({ all }) => {
        const failures = [];
        const check = (front, back, minimum) => { const ratio = contrast(all[front], all[back]); if (!(ratio >= minimum)) failures.push(`${front} on ${back}: ${ratio.toFixed(2)}`); };
        for (const back of ["bg", "surface", "surface-alt", "surface-raised"])
            for (const front of ["ink", "muted", "accent", "mind", "positive", "negative", "warning"]) check(front, back, 4.5);
        check("ink", "accent-soft", 4.5); check("accent", "accent-soft", 4.5); check("ink", "mind-soft", 4.5); check("mind", "mind-soft", 4.5);
        check("ink", "warning-soft", 4.5); check("warning", "warning-soft", 4.5); check("negative", "warning-soft", 4.5); check("negative", "negative-soft", 4.5);
        check("accent-ink", "accent", 4.5); check("accent-ink", "accent-hover", 4.5); check("bg", "mind", 4.5);
        for (const back of ["hero-a", "hero-b"]) { check("hero-ink", back, 4.5); check("hero-muted", back, 4.5); check("hero-line", back, 3); }
        for (const front of ["chart-income", "chart-expense", "chart-worth", "focus"]) { check(front, "surface", 3); check(front, "bg", 3); }
        expect(failures).toEqual([]);
    });
    it("never lets a theme redefine financial meaning", () => {
        for (const { own } of palettes) for (const token of ["positive", "negative", "warning"]) expect(own).not.toHaveProperty(token);
        expect(css).not.toMatch(/--(positive|negative|warning)(-soft)?:/);
    });
    it("registers exactly the themes that have palettes", () => {
        const styled = new Set([...css.matchAll(/\[data-season="([a-z-]+)"\]/g)].map(match => match[1]));
        expect([...styled].sort()).toEqual(themes.map(theme => theme.id).sort());
    });
});
