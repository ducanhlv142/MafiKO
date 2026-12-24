import { ask } from "../shared/ask.js";
import { loadCloudConfig } from "../../infrastructure/cloud/cloud-config.js";
import { ACTIVE_KEY, activeId, activeProfile, clearSelection, isAccountActive, readActive } from "../../storage/active-account.js";
import { h } from "../shared/dom.js";
import { uiIcon } from "../shared/ui-icons.js";
import { workspaceHref } from "../shared/workspace-mode.js";
import type { FinanceBackup } from "../../storage/backup";
import type { SyncRunner, SyncState } from "./sync-runner";

const EVERY = 60_000;
/** Account button, sync status and sign-out. Finance pages work the same with or without it. */
export function mountAccountMenu(language: "vi" | "en"): HTMLButtonElement {
    const say = (vi: string, en: string) => language === "en" ? en : vi, profile = activeProfile();
    const trigger = h("button", { type: "button", id: "app-account", class: "account-trigger", "aria-haspopup": "dialog", "aria-controls": "account-dialog", "aria-expanded": "false" },
        isAccountActive ? h("span", { class: "account-letter", "aria-hidden": "true", text: (profile?.label ?? "?").slice(0, 1).toUpperCase() }) : uiIcon("user"), h("span", { class: "account-dot", "aria-hidden": "true" }));
    const dialog = h("dialog", { id: "account-dialog", class: "language-dialog account-dialog", "aria-labelledby": "account-title" });
    const close = h("button", { type: "button", class: "icon-button language-close", "aria-label": say("Đóng", "Close") }, uiIcon("close"));
    const body = h("div", { class: "account-body" });
    dialog.append(h("h2", { id: "account-title", text: say("Tài khoản", "Account") }), close, body);
    document.body.append(dialog);
    close.onclick = () => dialog.close();
    trigger.onclick = () => { dialog.showModal(); trigger.setAttribute("aria-expanded", "true"); void draw(); };
    dialog.addEventListener("close", () => { trigger.setAttribute("aria-expanded", "false"); trigger.focus(); });

    // Another tab signed out or switched account: this page must not keep showing the old ledger.
    window.addEventListener("storage", event => { if ((event.key === ACTIVE_KEY || event.key === null) && (readActive() ?? "guest") !== activeId) location.reload(); });

    let runner: SyncRunner | undefined, edited = false;
    const news = isAccountActive ? new BroadcastChannel("mafiko-ledger-" + activeId) : undefined;
    document.addEventListener("input", event => { if (!dialog.contains(event.target as Node)) edited = true; }, true);
    function reloadLedger(): void {
        // Never throw away something the person is typing.
        if (!edited && !document.querySelector("dialog[open]")) { location.reload(); return; }
        if (document.getElementById("account-news")) return;
        const reload = h("button", { type: "button", text: say("Tải lại trang", "Reload page") });
        reload.onclick = () => location.reload();
        document.querySelector("main")?.prepend(h("aside", { id: "account-news", class: "account-news", role: "status" }, h("p", { text: say("Sổ vừa có thay đổi từ thiết bị khác. Trang này đang hiện dữ liệu cũ.", "The ledger changed on another device. This page shows older data.") }), reload));
    }
    news?.addEventListener("message", reloadLedger);

    const time = (at?: string) => at ? new Date(at).toLocaleString(language === "en" ? "en-GB" : "vi-VN", { dateStyle: "short", timeStyle: "short" }) : "";
    function words(state: SyncState): string {
        const last = runner?.syncedAt ? say(" Lần cuối: ", " Last: ") + time(runner.syncedAt) + "." : "";
        return {
            waiting: say("Đang chuẩn bị…", "Preparing…"), syncing: say("Đang đồng bộ…", "Syncing…"),
            synced: say("Đã đồng bộ.", "Synced.") + last,
            offline: say("Đang ngoại tuyến. Sổ vẫn được lưu trên máy này và sẽ đồng bộ khi có mạng.", "Offline. The ledger is saved on this device and will sync when connected.") + last,
            conflict: say("Hai thiết bị đã sửa cùng một mục. Chưa có gì bị ghi đè; hãy chọn bản muốn giữ.", "Two devices changed the same item. Nothing was overwritten; choose the version to keep."),
            "sign-in": say("Phiên Google đã hết. Sổ trên máy vẫn dùng được; đăng nhập lại để đồng bộ.", "The Google session ended. The ledger on this device still works; sign in again to sync.") + last,
            passphrase: say("Chưa đồng bộ vì máy này chưa có mật khẩu mở sổ.", "Not syncing: this device does not have the ledger passphrase."),
            "wrong-passphrase": say("Mật khẩu mở sổ không đúng với bản trên cloud. Chưa có gì bị thay đổi.", "The ledger passphrase does not match the cloud copy. Nothing was changed."),
            "too-large": say("Sổ quá lớn để đồng bộ. Sổ trên máy vẫn an toàn; hãy xuất bản sao lưu.", "The ledger is too large to sync. It is safe on this device; export a backup."),
            error: say("Chưa đồng bộ được. Sổ trên máy không bị ảnh hưởng.", "Could not sync. The ledger on this device is not affected.") + last,
        }[state];
    }
    const urgent = new Set<SyncState>(["conflict", "sign-in", "passphrase", "wrong-passphrase", "too-large", "error"]);
    function refresh(): void {
        const label = isAccountActive ? say("Tài khoản ", "Account ") + (profile?.label ?? "") : say("Tài khoản: đang dùng không đăng nhập", "Account: not signed in");
        trigger.setAttribute("aria-label", label + (runner && urgent.has(runner.state) ? say(", cần chú ý", ", needs attention") : "")); trigger.title = label;
        trigger.dataset.state = runner ? urgent.has(runner.state) ? "attention" : runner.state : "";
        if (dialog.open && !body.contains(document.activeElement?.closest("form") ?? null)) void draw();
    }
    function download(envelope: string, name: string): void {
        const url = URL.createObjectURL(new Blob([envelope], { type: "application/json" })), link = h("a", { href: url, download: name });
        document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
    const button = (id: string, text: string, action: () => void, primary = false) => { const node = h("button", { type: "button", id, class: primary ? "primary" : undefined, text }); node.onclick = action; return node; };
    const go = () => location.assign("/welcome.html");
    async function draw(): Promise<void> {
        const nodes: Node[] = [];
        if (!isAccountActive) {
            const config = await loadCloudConfig();
            nodes.push(h("p", { text: say("Bạn đang dùng không đăng nhập. Sổ chỉ nằm trong trình duyệt này.", "You are not signed in. The ledger is only in this browser.") }));
            if (config) nodes.push(button("account-sign-in", say("Đăng nhập với Google", "Sign in with Google"), go, true), h("p", { class: "muted", text: say("Sau khi đăng nhập, bạn có thể đưa sổ này vào tài khoản. Sổ hiện tại vẫn được giữ nguyên.", "After signing in you can copy this ledger into the account. The current one is kept.") }));
            if (config && location.hostname === "127.0.0.1") nodes.push(h("a", { class: "muted", href: workspaceHref("/index.html", true), text: say("Mở sổ SQLite có mật khẩu riêng trên PC này", "Open the password-protected SQLite ledger on this PC") }));
            else nodes.push(h("p", { class: "muted", id: "account-unconfigured", text: say("Đăng nhập Google chưa được chủ ứng dụng cấu hình. Xem docs/CAU-HINH-GOOGLE.md trong dự án.", "Google sign-in has not been set up by the app owner. See docs/CAU-HINH-GOOGLE.md in the project.") }));
            body.replaceChildren(...nodes); return;
        }
        nodes.push(h("p", { class: "account-name", text: profile?.label ?? say("Tài khoản Google", "Google account") }));
        if (!runner) nodes.push(h("p", { id: "account-status", role: "status", text: say("Đồng bộ chưa sẵn sàng. Sổ trên máy vẫn dùng bình thường.", "Sync is not available. The ledger on this device works normally.") }));
        else {
            const state = runner.state, active = runner;
            nodes.push(h("p", { id: "account-status", role: "status", "data-state": state, text: words(state) }));
            if (state === "conflict" && active.conflict) {
                const count = (ledger: FinanceBackup) => ledger.transactions.length + say(" giao dịch", " transactions") + (ledger.recordHistory.length ? say(", sửa lần cuối ", ", last change ") + time(ledger.recordHistory.reduce((last, entry) => entry.at > last ? entry.at : last, "")) : "");
                const choose = async (keep: "device" | "cloud") => { if (await ask({title:keep==="device"?say("Giữ bản trên máy này?","Keep the version on this device?"):say("Giữ bản trên cloud?","Keep the cloud version?"),text:say("Bản còn lại được cất dưới dạng mã hóa, tải về lúc nào cũng được.","The other version is kept encrypted and can be downloaded at any time."),action:say("Giữ bản này","Keep this version")})) void active.resolve(keep); };
                nodes.push(h("div", { class: "account-choice" }, button("account-keep-device", say("Giữ bản trên máy này", "Keep this device") + " · " + count(active.conflict.device), () => choose("device")), button("account-keep-cloud", say("Giữ bản trên cloud", "Keep the cloud") + " · " + count(active.conflict.cloud), () => choose("cloud"))));
            }
            if (state === "passphrase" || state === "wrong-passphrase") nodes.push(button("account-passphrase", say("Nhập mật khẩu mở sổ", "Enter ledger passphrase"), go, true));
            if (state === "sign-in") nodes.push(button("account-again", say("Đăng nhập lại", "Sign in again"), go, true));
            nodes.push(button("account-sync", say("Đồng bộ ngay", "Sync now"), () => void active.run()));
            const discarded = await active.vault.readDiscarded();
            if (discarded) nodes.push(button("account-discarded", say("Tải bản đã không chọn ngày ", "Download the version not kept on ") + time(discarded.at), () => download(discarded.envelope, "MafiKO-ban-khong-chon.json")));
        }
        if (location.protocol === "https:") {
            const security = h("a", { href: "/mobile-cloud.html", text: say("Quản lý xác thực hai lớp", "Manage two-step verification") });
            security.onclick = () => sessionStorage.setItem("mafiko.cloud.view", "security");
            nodes.push(security);
        }
        nodes.push(h("p", { class: "muted", text: say("MafiKO Mind không được đồng bộ; nhật ký chỉ nằm trên máy này. Người dùng chung trình duyệt này vẫn có thể xem dữ liệu đã lưu.", "MafiKO Mind is not synced; the journal stays on this device. Anyone sharing this browser can still read saved data.") }),
            button("account-sign-out", say("Đăng xuất / đổi tài khoản", "Sign out / switch account"), () => void signOut()));
        body.replaceChildren(...nodes);
    }
    async function signOut(): Promise<void> {
        if (runner) await runner.run();
        const safe = runner?.state === "synced";
        if (!await ask(safe?{title:say("Đăng xuất khỏi máy này?","Sign out on this device?"),text:say("Sổ đã đồng bộ xong.","The ledger is synced."),action:say("Đăng xuất","Sign out")}:{title:say("Đăng xuất khi chưa đồng bộ?","Sign out before syncing?"),text:say("Có thay đổi chưa lên cloud. Chúng vẫn nằm trên máy này, nhưng máy khác sẽ không thấy.","Some changes have not reached the cloud. They stay on this device, but other devices will not see them."),action:say("Vẫn đăng xuất","Sign out anyway"),cancel:say("Ở lại","Stay"),danger:true})) return;
        await runner?.signOut().catch(() => {});
        clearSelection();
        location.assign("/welcome.html");
    }
    async function start(): Promise<void> {
        const config = await loadCloudConfig();
        // One way in: with Google available, the older entries move into this dialog.
        if (config) for (const link of document.querySelectorAll<HTMLElement>("#dashboard-account-link, #workspace-switch, .dashboard-context a[href='/mobile-cloud.html']")) link.hidden = true;
        if (!config || !profile) { refresh(); return; }
        const { SyncRunner } = await import("./sync-runner.js");
        const created = new SyncRunner(profile, config, refresh, () => { news?.postMessage("changed"); reloadLedger(); });
        runner = created;
        const run = () => { if (!document.hidden && created.state !== "conflict") void created.run(); };
        run(); setInterval(run, EVERY);
        window.addEventListener("online", run); document.addEventListener("visibilitychange", run);
    }
    refresh();
    window.addEventListener("mafiko:ready", () => setTimeout(() => void start().catch(error => console.warn("MafiKO account:", error)), 800), { once: true });
    return trigger;
}
