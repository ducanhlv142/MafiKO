import { buildDashboard, dashboardCurrencies } from "../application/queries/dashboard.js";
import type { DashboardSnapshot } from "../application/queries/dashboard";
import { planningBasis } from "../application/queries/planning.js";
import type { SupportedCurrencyCode } from "../domain/finance/currency";
import { readDashboardSnapshot } from "../infrastructure/indexeddb/finance-query.js";
import { MindRepository, MindStorageError } from "../infrastructure/indexeddb/mind-repository.js";
import { companionSection } from "../presentation/mind/companion.js";
import type { FinanceView, MindContext, SectionView } from "../presentation/mind/context";
import { decisionsSection } from "../presentation/mind/decisions.js";
import { lockedView, privacySection } from "../presentation/mind/privacy.js";
import { reflectionSection } from "../presentation/mind/reflection.js";
import { resilienceSection } from "../presentation/mind/resilience.js";
import { todaySection } from "../presentation/mind/today.js";
import { valuesSection } from "../presentation/mind/values.js";
import { h, localDate, transition } from "../presentation/shared/dom.js";
import { currentLanguage } from "../presentation/shared/localization.js";
import { isMotionReduced } from "../presentation/shared/theme.js";
import { isSharedWorkspace } from "../presentation/shared/workspace-mode.js";
import { mindName } from "./active-account.js";
import { openDatabase } from "./database.js";

/**
 * Controller for mind.html. The journal has its own repository; the ledger is only
 * read, and never in account mode, where the browser ledger is not the active one.
 */
const language = currentLanguage(), say = (vi: string, en: string) => language === "en" ? en : vi;
const sections: Record<string, { label: string; view: SectionView }> = {
    today: { label: say("Hôm nay", "Today"), view: todaySection },
    decisions: { label: say("Quyết định", "Decisions"), view: decisionsSection },
    values: { label: say("Giá trị", "Values"), view: valuesSection },
    resilience: { label: say("Sức bền", "Resilience"), view: resilienceSection },
    reflection: { label: say("Phản tư", "Reflection"), view: reflectionSection },
    companion: { label: say("Đồng hành AI", "AI companion"), view: companionSection },
    privacy: { label: say("Riêng tư", "Privacy"), view: privacySection },
};
const nav = document.getElementById("mind-nav")!, body = document.getElementById("mind-body")!, status = document.getElementById("mind-status")!;
document.getElementById("mind-title")!.textContent = "MafiKO Mind";
document.getElementById("mind-tagline")!.textContent = say("Tâm bất biến giữa dòng đời vạn biến.", "A steady mind amid ten thousand changes.");
const shared = isSharedWorkspace(location.search), repository = new MindRepository(mindName());
let snapshot: DashboardSnapshot | undefined, currency: SupportedCurrencyCode | undefined, active = "";

function financeView(): FinanceView | undefined {
    if (!snapshot) return undefined;
    const currencies = dashboardCurrencies(snapshot);
    if (!currencies.length) return undefined;
    const code = currency && currencies.includes(currency) ? currency : currencies.includes("VND") ? "VND" : currencies[0], asOf = localDate();
    const data = buildDashboard(snapshot, { currency: code, asOf, month: asOf.slice(0, 7), trendMonths: 12 }), { history, stability } = planningBasis(snapshot, code, asOf);
    return { snapshot, currency: code, currencies, data, history, stability };
}
function notify(text: string, error = false): void { status.textContent = text; status.dataset.state = error ? "error" : "ready"; }
const context: MindContext = {
    language, say, repository, finance: undefined, notify,
    async save(update, done) {
        try { await repository.change(update); draw(); notify(done); return true; }
        catch (error) {
            const conflict = error instanceof MindStorageError && error.code === "CONFLICT";
            notify(conflict ? say("Nhật ký vừa được sửa ở cửa sổ khác. Hãy bấm lưu lần nữa.", "The journal was changed in another window. Please save again.")
                : say("Chưa lưu được. Nội dung bạn viết vẫn còn trên màn hình.", "Could not save. What you wrote is still on screen."), true);
            return false;
        }
    },
    refresh: () => draw(),
    setCurrency(code) { currency = code; context.finance = financeView(); draw(); },
};
function draw(): void {
    const locked = !repository.available;
    body.replaceChildren(...(locked ? lockedView : sections[active].view)(context));
    for (const link of nav.querySelectorAll("a")) { if (link.dataset.section === active) link.setAttribute("aria-current", "true"); else link.removeAttribute("aria-current"); }
}
function open(name: string, animate = true): void {
    const next = Object.hasOwn(sections, name) ? name : "today";
    if (next === active) return;
    transition(() => { active = next; notify(""); draw(); }, !animate || isMotionReduced());
    const link = nav.querySelector<HTMLElement>(`[data-section="${next}"]`);
    if (link) nav.scrollTo({ left: link.offsetLeft - nav.clientWidth / 2 + link.offsetWidth / 2, behavior: isMotionReduced() ? "instant" : "smooth" });
}
for (const [name, section] of Object.entries(sections)) nav.append(h("a", { href: "#" + name, "data-section": name, text: section.label }));
window.addEventListener("hashchange", () => { open(location.hash.slice(1)); if (scrollY > body.offsetTop) nav.scrollIntoView({ block: "start" }); });

if (!shared) {
    let db: IDBDatabase | undefined;
    try { db = await openDatabase(); snapshot = await readDashboardSnapshot(db); context.finance = financeView(); }
    catch { /* The journal stays usable without the ledger; finance views show their empty state. */ }
    finally { db?.close(); }
}
try { await repository.load(); }
catch { notify(say("Không đọc được nhật ký. Không có gì bị xóa; sổ tài chính không bị ảnh hưởng.", "The journal could not be read. Nothing was deleted and the ledger is not affected."), true); }
if (repository.available || repository.encrypted) open(location.hash.slice(1), false);
else body.replaceChildren();
