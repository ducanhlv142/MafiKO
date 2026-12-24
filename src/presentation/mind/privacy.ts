import { ask } from "../shared/ask.js";
import { mergeJournals, parseJournal, serializeJournal } from "../../domain/mind/journal.js";
import { MindStorageError } from "../../infrastructure/indexeddb/mind-repository.js";
import { isProtectedBackup, MAX_PROTECTED_BYTES, protectBackup, unlockBackup } from "../../storage/protected-backup.js";
import { h, localDate } from "../shared/dom.js";
import type { SectionView } from "./context";
import { clearScenario } from "./resilience.js";

function download(name: string, text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" })), link = h("a", { href: url, download: name });
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const secret = (label: string, id: string) => {
    const input = h("input", { type: "password", id, autocomplete: "off", maxlength: 1024 });
    return { input, row: h("label", {}, label, input) };
};

/** Shown instead of every section while an encrypted journal is locked. */
export const lockedView: SectionView = context => {
    const { say, repository } = context, passphrase = secret(say("Mật khẩu nhật ký", "Journal passphrase"), "mind-unlock-password"), submit = h("button", { type: "submit", id: "mind-unlock", text: say("Mở khóa", "Unlock") });
    const form = h("form", { class: "mind-form", id: "mind-unlock-form" }, passphrase.row, h("div", { class: "actions" }, submit));
    form.onsubmit = async event => {
        event.preventDefault(); submit.disabled = true; context.notify(say("Đang mở…", "Unlocking…"));
        const value = passphrase.input.value; passphrase.input.value = "";
        try { await repository.unlock(value); context.notify(""); context.refresh(); }
        catch { context.notify(say("Mật khẩu không đúng, hoặc nhật ký đã bị thay đổi.", "Wrong passphrase, or the journal was altered."), true); submit.disabled = false; }
    };
    return [h("section", { class: "mind-block" }, h("h2", { text: say("Nhật ký đang khóa", "The journal is locked") }), h("p", { class: "lead", text: say("Nội dung được mã hóa trên thiết bị này. Khóa chỉ tồn tại khi trang đang mở.", "The content is encrypted on this device. The key exists only while this page is open.") }), form)];
};

export const privacySection: SectionView = context => {
    const { say, repository } = context, encrypted = repository.encrypted;
    const run = async (button: HTMLButtonElement, action: () => Promise<string>) => {
        button.disabled = true; context.notify(say("Đang xử lý…", "Working…"));
        try { context.notify(await action()); }
        catch (error) {
            const code = error instanceof MindStorageError ? error.code : error instanceof Error ? error.message : "";
            context.notify(code === "PASSWORD" ? say("Mật khẩu cần từ 12 ký tự.", "The passphrase needs at least 12 characters.") : code === "MISMATCH" ? say("Hai lần nhập không khớp.", "The two entries do not match.")
                : code === "CONFLICT" ? say("Nhật ký vừa được sửa ở cửa sổ khác. Hãy thử lại.", "The journal changed in another window. Please try again.")
                : code === "AUTH" ? say("Mật khẩu của file không đúng.", "Wrong passphrase for this file.") : say("Không thực hiện được. Nhật ký hiện tại vẫn nguyên.", "That did not work. Your current journal is unchanged."), true);
        } finally { button.disabled = false; }
    };

    const first = secret(say("Đặt mật khẩu (từ 12 ký tự)", "Set a passphrase (12+ characters)"), "mind-password"), second = secret(say("Nhập lại", "Repeat"), "mind-password-repeat");
    const enable = h("button", { type: "submit", id: "mind-encrypt", text: say("Bật mã hóa", "Turn on encryption") });
    const lockForm = h("form", { class: "mind-form", id: "mind-encrypt-form" }, first.row, second.row, h("p", { class: "muted", text: say("Không thể lấy lại mật khẩu nếu quên. Nên xuất một bản sao trước.", "A forgotten passphrase cannot be recovered. Export a copy first.") }), h("div", { class: "actions" }, enable));
    lockForm.onsubmit = event => { event.preventDefault(); void run(enable, async () => {
        const [value, repeat] = [first.input.value, second.input.value]; first.input.value = second.input.value = "";
        if (value !== repeat) throw new Error("MISMATCH");
        await repository.enableEncryption(value); context.refresh(); return say("Đã mã hóa nhật ký.", "The journal is encrypted.");
    }); };
    const lock = h("button", { type: "button", id: "mind-lock", text: say("Khóa ngay", "Lock now") }), decrypt = h("button", { type: "button", class: "quiet", id: "mind-decrypt", text: say("Tắt mã hóa", "Turn off encryption") });
    lock.onclick = () => { repository.lock(); clearScenario(); context.refresh(); };
    decrypt.onclick = async () => { if (await ask({title:say("Bỏ mã hóa nhật ký?","Stop encrypting the journal?"),action:say("Bỏ mã hóa","Stop encrypting"),text:say("Ai dùng được trình duyệt này sẽ đọc được nhật ký.","Anyone who can use this browser will be able to read the journal."),cancel:say("Giữ mã hóa","Keep encryption"),danger:true})) void run(decrypt, async () => { await repository.disableEncryption(); context.refresh(); return say("Đã tắt mã hóa.", "Encryption is off."); }); };

    const exportPassword = secret(say("Mật khẩu cho file (bỏ trống nếu xuất không mã hóa)", "File passphrase (leave empty for an unencrypted export)"), "mind-export-password"), exportButton = h("button", { type: "submit", id: "mind-export", text: say("Xuất nhật ký", "Export journal") });
    const exportForm = h("form", { class: "mind-form", id: "mind-export-form" }, exportPassword.row, h("div", { class: "actions" }, exportButton));
    exportForm.onsubmit = event => { event.preventDefault(); void run(exportButton, async () => {
        const value = exportPassword.input.value; exportPassword.input.value = "";
        if (value && value.length < 12) throw new MindStorageError("PASSWORD");
        const text = serializeJournal(repository.journal, new Date().toISOString());
        download("mafiko-mind-" + localDate() + (value ? ".encrypted" : "") + ".json", value ? await protectBackup(text, value) : text);
        return say("Đã tạo file. Hãy cất ở nơi riêng tư.", "File created. Keep it somewhere private.");
    }); };

    const file = h("input", { type: "file", accept: ".json,application/json", id: "mind-import-file" }), importPassword = secret(say("Mật khẩu file, nếu có", "File passphrase, if any"), "mind-import-password"), importButton = h("button", { type: "submit", id: "mind-import", text: say("Gộp vào nhật ký", "Merge into journal") });
    const importForm = h("form", { class: "mind-form", id: "mind-import-form" }, h("label", {}, say("File nhật ký đã xuất", "Exported journal file"), file), importPassword.row, h("p", { class: "muted", text: say("Chỉ thêm và cập nhật, không ghi đè mục mới hơn. Mục đã xóa không quay lại.", "Adds and updates only; newer entries are kept and deleted ones stay deleted.") }), h("div", { class: "actions" }, importButton));
    importForm.onsubmit = event => { event.preventDefault(); void run(importButton, async () => {
        const chosen = file.files?.[0], value = importPassword.input.value; importPassword.input.value = "";
        if (!chosen || chosen.size > MAX_PROTECTED_BYTES) throw new Error("FILE");
        let text = await chosen.text();
        if (isProtectedBackup(text)) text = await unlockBackup(text, value).catch((error: unknown) => { throw new Error(error instanceof Error && error.message === "FORMAT" ? "FORMAT" : "AUTH"); });
        const incoming = parseJournal(text);
        await repository.change(journal => mergeJournals(journal, incoming)); context.refresh();
        return say("Đã gộp.", "Merged.");
    }); };

    const word = say("XOA", "DELETE"), confirmation = h("input", { type: "text", autocomplete: "off", id: "mind-erase-word" }), erase = h("button", { type: "submit", class: "danger", id: "mind-erase", text: say("Xóa toàn bộ nhật ký", "Delete the whole journal") });
    const eraseForm = h("form", { class: "mind-form", id: "mind-erase-form" }, h("p", { text: say("Xóa mọi cảm xúc, quyết định, giá trị và trang viết trên thiết bị này. Không thể hoàn tác. Sổ tài chính không bị ảnh hưởng.", "Deletes every feeling, decision, value and page on this device. This cannot be undone. Your ledger is not affected.") }), h("label", {}, say("Gõ XOA để xác nhận", "Type DELETE to confirm"), confirmation), h("div", { class: "actions" }, erase));
    eraseForm.onsubmit = event => { event.preventDefault(); if (confirmation.value.trim().toUpperCase() !== word) { context.notify(say("Chưa xóa. Gõ XOA để xác nhận.", "Nothing was deleted. Type DELETE to confirm."), true); return; } void run(erase, async () => { await repository.eraseAll(); clearScenario(); context.refresh(); return say("Đã xóa toàn bộ nhật ký.", "The whole journal was deleted."); }); };

    return [
        h("section", { class: "mind-block" }, h("h2", { text: say("Nhật ký này là của bạn", "This journal is yours") }), h("ul", { class: "promise-list" },
            h("li", { text: say("Nằm trong một cơ sở dữ liệu riêng trên trình duyệt này, tách khỏi sổ tài chính.", "Kept in its own database in this browser, apart from the ledger.") }),
            h("li", { text: say("Không đồng bộ, không phân tích, không gửi đi đâu. Bản sao lưu của sổ tài chính không chứa nhật ký.", "Never synced, analysed or sent. Ledger backups do not contain it.") }),
            h("li", { text: say("Ai dùng chung hồ sơ trình duyệt này đều có thể mở, trừ khi bạn bật mã hóa.", "Anyone using this browser profile can open it unless you turn on encryption.") }))),
        h("section", { class: "mind-block" }, h("h2", { text: say("Mã hóa trên thiết bị", "Encryption on this device") }), ...(encrypted ? [h("p", { text: say("Đang bật (AES-256-GCM). Mỗi lần mở trang cần mật khẩu.", "On (AES-256-GCM). The passphrase is needed each time a page opens.") }), h("div", { class: "actions" }, lock, decrypt)] : [lockForm])),
        h("section", { class: "mind-block" }, h("h2", { text: say("Xuất và nhập", "Export and import") }), exportForm, h("details", {}, h("summary", { text: say("Nhập từ file đã xuất", "Import from an exported file") }), importForm)),
        h("section", { class: "mind-block" }, h("h2", { text: say("Xóa", "Delete") }), eraseForm),
    ];
};
