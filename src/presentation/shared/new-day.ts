import { localDate } from "./dom.js";

/**
 * An installed app can stay open for days, while "today" and the latest allowed date were set
 * when the page loaded. Calls back once the person returns on a later day.
 */
export function onNewDay(act: (today: string, before: string) => void, now: () => string = localDate): () => void {
    let known = now();
    const check = () => { if (document.visibilityState !== "visible") return; const today = now(); if (today === known) return; const before = known; known = today; act(today, before); };
    document.addEventListener("visibilitychange", check); window.addEventListener("focus", check);
    const timer = window.setInterval(check, 60_000);
    return () => { document.removeEventListener("visibilitychange", check); window.removeEventListener("focus", check); clearInterval(timer); };
}
