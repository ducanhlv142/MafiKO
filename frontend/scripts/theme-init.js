// Apply the saved appearance before styles paint. No financial data is read.
// Classic script by design: it must finish before the first paint, so it cannot
// import the theme registry. tests/unit/appearance.test.mjs runs both resolvers
// side by side and fails when they disagree.
(function () {
  const root = document.documentElement, data = root.dataset;
  function read(key) { try { return localStorage.getItem("mafiko.preferences." + key); } catch { return null; } }
  const theme = read("theme");
  if (theme === "light" || theme === "dark") data.theme = theme;
  let dark = theme === "dark";
  if (theme !== "light" && theme !== "dark") { try { dark = matchMedia("(prefers-color-scheme: dark)").matches; } catch { /* light */ } }
  data.mode = dark ? "dark" : "light";
  // First day of Tết (month*100+day, UTC+7), 2026–2060, from lunar-calendar.ts.
  const TET = [217,206,126,213,202,123,211,131,219,208,128,215,204,124,212,201,122,210,130,217,206,126,214,202,123,211,201,218,208,128,215,204,124,212,202];
  function automatic() {
    const now = new Date(), key = (now.getMonth() + 1) * 100 + now.getDate();
    if (key >= 1215 && key <= 1226) return "christmas";
    if (key >= 1227 || key <= 105) return "new-year";
    const first = TET[now.getFullYear() - 2026];
    if (first) {
      const start = Date.UTC(now.getFullYear(), Math.floor(first / 100) - 1, first % 100) / 86400000;
      const offset = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000 - start;
      if (offset >= -8 && offset <= 6) return "tet";
    }
    if (key >= 320 && key <= 420) return "sakura";
    if (key >= 601 && key <= 831) return "ocean";
    if (key >= 915 && key <= 1115) return "autumn";
    return "classic";
  }
  const names = ["classic", "midnight", "aurora", "zen", "ocean", "sakura", "autumn", "christmas", "new-year", "tet"];
  const saved = read("season"), season = names.includes(saved) ? saved : automatic();
  if (season !== "classic") data.season = season;
  if (read("decor") === "off") data.decor = "off";
  if (read("motion") === "reduced") data.motion = "reduced";
  if (read("calm") === "on") data.calm = "on";
})();
/* The browser may skip the animation between two pages, for example when the next page asks
   for reduced motion. Navigation still works, so a skipped animation is not an error. */
if (typeof window !== "undefined" && window.addEventListener) for (const type of ["pageswap", "pagereveal"]) window.addEventListener(type, event => {
    const change = event.viewTransition; if (!change) return;
    for (const step of [change.ready, change.finished, change.updateCallbackDone]) step?.catch(() => {});
});
