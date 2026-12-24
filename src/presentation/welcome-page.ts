import { MobileAuthController } from "../application/mobile-auth-controller.js";
import type { MobileCredential } from "../application/mobile-auth-controller";
import { MobileOAuthFlow, NATIVE_REDIRECT } from "../application/mobile-oauth-flow.js";
import { isUntouched } from "../application/account/ledger-sync.js";
import { GUEST, profileId } from "../domain/account/profile.js";
import type { AccountProfile } from "../domain/account/profile";
import { loadCloudConfig } from "../infrastructure/cloud/cloud-config.js";
import { createEncryptedLedgerTransport, decodeCloudSnapshot } from "../infrastructure/cloud/encrypted-ledger.js";
import type { EncryptedCloudSnapshot } from "../infrastructure/cloud/encrypted-ledger";
import { MobileSupabaseAuth } from "../infrastructure/cloud/mobile-supabase-auth.js";
import { AccountVault } from "../infrastructure/indexeddb/account-vault.js";
import { copyJournal } from "../infrastructure/indexeddb/mind-repository.js";
import { ledgerFile } from "../storage/account-ledger.js";
import { ledgerName, mindName, rememberProfile, selectProfile } from "../storage/active-account.js";
import type { FinanceBackup } from "../storage/backup";
import { h } from "./shared/dom.js";
import { currentLanguage } from "./shared/localization.js";

/** First visit, Google sign-in, ledger passphrase and moving an existing ledger into the account. */
const language = currentLanguage(), say = (vi: string, en: string) => language === "en" ? en : vi;
const stage = document.getElementById("welcome-stage")!, status = document.getElementById("welcome-status")!;
document.documentElement.lang = language;
document.getElementById("welcome-tagline")!.textContent = say("Làm chủ tiền bạc. Làm chủ chính mình.", "Master your money. Master yourself.");
/** Set by the installed phone app, where Google must open in the system browser. */
const native = (window as { mafikoSignIn?: { open(url: string): void; onReturn(done: (url: string) => void): void } }).mafikoSignIn;
const page = location.origin + "/welcome.html", redirect = native ? NATIVE_REDIRECT : page, incoming = location.href, returned = new URL(incoming).search !== "";
// Remove the one-time code from the address bar before anything else runs.
if (location.search || location.hash) history.replaceState(null, "", page);

function note(text = "", error = false): void { status.textContent = text; status.dataset.state = error ? "error" : ""; }
function show(title: string, ...nodes: (Node | string | false | undefined)[]): void {
    const heading = h("h1", { tabindex: -1, text: title });
    stage.replaceChildren(heading, ...nodes.filter((node): node is Node | string => !!node));
    document.body.dataset.boot = "ready"; heading.focus({ preventScroll: true });
}
const text = (value: string, cls?: string) => h("p", { text: value, class: cls });
function button(id: string, label: string, action: () => void, primary = false): HTMLButtonElement {
    const node = h("button", { type: "button", id, class: primary ? "primary" : undefined, text: label }); node.onclick = action; return node;
}
function field(id: string, label: string, attributes: Record<string, string | number | boolean>): [HTMLElement, HTMLInputElement] {
    const input = h("input", { id, required: true, ...attributes });
    return [h("p", { class: "welcome-field" }, h("label", { for: id, text: label }), input), input];
}
function check(id: string, label: string, checked = false): [HTMLElement, HTMLInputElement] {
    const input = h("input", { type: "checkbox", id, checked });
    return [h("label", { class: "welcome-check", for: id }, input, h("span", { text: label })), input];
}
function form(submit: string, action: () => Promise<void>, ...nodes: Node[]): HTMLFormElement {
    const send = h("button", { type: "submit", text: submit }), node = h("form", {}, ...nodes, send);
    node.onsubmit = event => {
        event.preventDefault(); if (send.disabled) return;
        send.disabled = true;
        void action().catch(() => note(say("Chưa làm được. Không có dữ liệu nào bị mất; hãy thử lại.", "That did not work. Nothing was lost; please try again."), true)).finally(() => { send.disabled = false; });
    };
    return node;
}
const openApp = () => location.replace("/index.html");
const asGuest = () => { selectProfile(GUEST); openApp(); };
const guestLedger = ledgerFile(ledgerName(GUEST));

const config = await loadCloudConfig();
let controller: MobileAuthController | undefined;
try { if (config) controller = new MobileAuthController(new MobileOAuthFlow(native ? localStorage : sessionStorage, redirect), new MobileSupabaseAuth(config)); } catch { /* Neither HTTPS, the PC launcher nor the phone app. */ }

async function choose(message?: string): Promise<void> {
    const kept = !isUntouched(await guestLedger.read());
    const google = button("welcome-google", say("Tiếp tục với Google", "Continue with Google"), () => {
        google.disabled = true; note(say("Đang mở Google…", "Opening Google…"));
        controller!.startGoogle().then(url => { if (native) { native.open(url); google.disabled = false; note(say("Đăng nhập trong trình duyệt vừa mở, rồi quay lại đây.", "Sign in with the browser that opened, then return here.")); } else location.assign(url); }).catch(() => { google.disabled = false; note(say("Không mở được Google. Kiểm tra mạng rồi thử lại.", "Could not open Google. Check the connection and try again."), true); });
    }, true);
    google.disabled = !controller;
    show(say("Chào mừng đến MafiKO", "Welcome to MafiKO"),
        text(say("Đăng nhập để mỗi người có một sổ riêng, dùng được trên nhiều thiết bị.", "Sign in so each person has their own ledger, on every device.")),
        google, !controller && text(say("Đăng nhập Google chưa được cấu hình cho bản cài này.", "Google sign-in is not set up for this installation."), "muted"),
        button("welcome-guest", kept ? say("Dùng tiếp sổ trên máy này", "Continue with the ledger on this device") : say("Dùng thử không đăng nhập", "Try without signing in"), asGuest),
        text(kept ? say("Sổ bạn đang có vẫn còn nguyên. Khi đăng nhập, bạn có thể đưa nó vào tài khoản.", "Your existing ledger is untouched. You can copy it into your account when you sign in.") : say("Không đăng nhập thì sổ chỉ nằm trong trình duyệt này. Đăng nhập sau lúc nào cũng được.", "Without signing in, the ledger stays in this browser. You can sign in later."), "muted"));
    note(message, !!message);
}
function secondFactor(factors: { id: string; label: string }[]): void {
    const select = h("select", { id: "welcome-factor" }, ...factors.map(factor => h("option", { value: factor.id, text: factor.label })));
    const [codeRow, code] = field("welcome-code", say("Mã 6 số", "Six-digit code"), { inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, pattern: "[0-9]{6}" });
    show(say("Xác thực hai lớp", "Two-step verification"), form(say("Xác nhận", "Verify"), async () => {
        const value = code.value; code.value = "";
        if (await controller!.confirmMfa(select.value, value).catch(() => false)) await signedIn(controller!.verifiedCredential!);
        else if (controller!.state.status === "mfa-required") note(say("Mã không đúng.", "Incorrect code."), true);
        else await choose(say("Hết thời gian xác thực. Hãy đăng nhập lại.", "Verification timed out. Please sign in again."));
    }, h("p", { class: "welcome-field" }, h("label", { for: "welcome-factor", text: say("Thiết bị xác thực", "Authenticator") }), select), codeRow));
    note();
}
async function signedIn(credential: MobileCredential): Promise<void> {
    note(say("Đang mở sổ của bạn…", "Opening your ledger…"));
    const { issuer, subject, expiresAt } = credential.identity, id = await profileId(issuer, subject);
    const profile: AccountProfile = { id, issuer, subject, label: credential.email ?? "Google" };
    const vault = new AccountVault(id), ledger = ledgerFile(ledgerName(id));
    await vault.changeSecrets({ refreshToken: credential.refreshToken, access: { token: credential.accessToken, expiresAt } });
    const open = () => { rememberProfile(profile); selectProfile(id); openApp(); };
    let sealed: EncryptedCloudSnapshot | null;
    try { sealed = await createEncryptedLedgerTransport({ url: config!.url, publishableKey: config!.key }).readSealed(credential.accessToken, subject, AbortSignal.timeout(30_000)); }
    catch {
        show(say("Chưa đọc được sổ trên cloud", "The cloud ledger could not be read"), text(say("Bạn vẫn mở được sổ của tài khoản trên máy này. MafiKO sẽ thử đồng bộ lại sau.", "You can still open this account's ledger on this device. MafiKO will try to sync later.")), button("welcome-open", say("Mở MafiKO", "Open MafiKO"), open, true));
        note(); return;
    }
    const current = await ledger.read(), guest = await guestLedger.read();
    const importable = !sealed && isUntouched(current) && !isUntouched(guest);
    sealed ? enterPassphrase(profile, vault, sealed, open) : createPassphrase(vault, importable ? { guest, current, ledger, id } : undefined, open);
}
function enterPassphrase(profile: AccountProfile, vault: AccountVault, sealed: EncryptedCloudSnapshot, open: () => void): void {
    const [row, input] = field("welcome-passphrase", say("Mật khẩu mở sổ", "Ledger passphrase"), { type: "password", autocomplete: "current-password", minlength: 12, maxlength: 1024 });
    show(say("Mở sổ của bạn", "Open your ledger"), text(profile.label, "account-name"),
        text(say("Nhập mật khẩu mở sổ bạn đã đặt trên thiết bị đầu tiên. Đây không phải mật khẩu Google.", "Enter the ledger passphrase you set on your first device. It is not your Google password.")),
        form(say("Mở sổ", "Open ledger"), async () => {
            note(say("Đang giải mã…", "Decrypting…"));
            try { await decodeCloudSnapshot(sealed, input.value); }
            catch (error) {
                if ((error as Error).name === "BackupProtectionError") { note(say("Mật khẩu mở sổ không đúng.", "That ledger passphrase is not correct."), true); input.select(); return; }
                throw error;
            }
            await vault.changeSecrets({ passphrase: input.value }); open();
        }, row), button("welcome-later", say("Để sau, mở sổ trên máy này", "Later, open the ledger on this device"), open));
    note();
}
type Import = { guest: FinanceBackup; current: FinanceBackup; ledger: ReturnType<typeof ledgerFile>; id: string };
function createPassphrase(vault: AccountVault, source: Import | undefined, open: () => void): void {
    const secret = { type: "password", autocomplete: "new-password", minlength: 12, maxlength: 1024 };
    const [firstRow, first] = field("welcome-passphrase", say("Mật khẩu mở sổ (ít nhất 12 ký tự)", "Ledger passphrase (at least 12 characters)"), secret), [againRow, again] = field("welcome-repeat", say("Nhập lại", "Repeat"), secret);
    const [ackRow, ack] = check("welcome-ack", say("Tôi đã cất mật khẩu này. Quên thì không ai mở lại được bản trên cloud.", "I have stored this passphrase. If it is lost, nobody can open the cloud copy.")); ack.required = true;
    const [importRow, wanted] = check("welcome-import", source ? say("Đưa sổ đang có trên máy này vào tài khoản", "Copy the ledger on this device into the account") + " (" + source.guest.accounts.length + say(" ví, ", " wallets, ") + source.guest.transactions.length + say(" giao dịch)", " transactions)") : "", true);
    const [mindRow, mind] = check("welcome-import-mind", say("Kèm nhật ký MafiKO Mind (chỉ chép trên máy này, không lên cloud)", "Include the MafiKO Mind journal (copied on this device only, never to the cloud)"), true);
    const bringIn = async () => {
        if (!source || !wanted.checked) return;
        await source.ledger.replace(source.guest, source.current);
        if (mind.checked) await copyJournal(mindName(GUEST), mindName(source.id));
    };
    const imports = source ? [h("fieldset", {}, h("legend", { text: say("Sổ đang có", "Existing ledger") }), importRow, mindRow, text(say("Bản gốc vẫn được giữ nguyên.", "The original is kept."), "muted"))] : [];
    show(say("Đặt mật khẩu mở sổ", "Set a ledger passphrase"), text(say("Sổ được khóa bằng mật khẩu này trước khi rời khỏi máy, nên Google, Supabase và người làm ứng dụng đều không đọc được. Dùng mật khẩu khác với mật khẩu Google.", "Your ledger is locked with this passphrase before it leaves the device, so Google, Supabase and the app's maker cannot read it. Do not reuse your Google password.")),
        form(say("Lưu và mở MafiKO", "Save and open MafiKO"), async () => {
            if (first.value !== again.value) { note(say("Hai lần nhập chưa giống nhau.", "The two entries do not match."), true); again.select(); return; }
            note(say("Đang chuẩn bị sổ…", "Preparing the ledger…"));
            await bringIn(); await vault.changeSecrets({ passphrase: first.value }); open();
        }, firstRow, againRow, ackRow, ...imports),
        button("welcome-later", say("Để sau, chưa đồng bộ", "Later, do not sync yet"), () => void bringIn().then(open).catch(() => note(say("Chưa chép được sổ. Bản gốc vẫn còn nguyên.", "The ledger could not be copied. The original is unchanged."), true))));
    note();
}

async function finish(url: string): Promise<void> {
    show(say("Đang xác minh với Google…", "Verifying with Google…"));
    const accepted = await controller!.finishGoogle(url, () => {}), state = controller!.state;
    if (accepted && state.status === "mfa-required") secondFactor(state.factors);
    else if (accepted && controller!.verifiedCredential) await signedIn(controller!.verifiedCredential).catch(() => choose(say("Chưa mở được sổ của tài khoản. Hãy thử lại.", "The account ledger could not be opened. Please try again.")));
    else await choose(say("Đăng nhập không thành công. Hãy thử lại.", "Sign-in did not work. Please try again."));
}
if (controller && returned) await finish(incoming); else await choose();
// The phone may have closed the app meanwhile; it then hands over the address on the next start.
if (controller) native?.onReturn(url => void finish(url));
