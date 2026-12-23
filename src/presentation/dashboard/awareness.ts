import type { DashboardSnapshot, buildDashboard } from "../../application/queries/dashboard";
import { addCheckIn, emotions } from "../../domain/mind/journal.js";
import type { MindJournal } from "../../domain/mind/journal";
import { allocateToValues, MIN_CHECKINS, needsReview, pauseState, summarizeEmotions } from "../../domain/mind/insights.js";
import type { Stability } from "../../domain/planning/cash-flow";
import { MindRepository } from "../../infrastructure/indexeddb/mind-repository.js";
import { h, localDate } from "../shared/dom.js";
import { formatDisplayMoney } from "../shared/localization.js";
import { emotionLine, emotionNames, pick, valueNames } from "../mind/mind-words.js";
import type { DashKey } from "./words";

type Data = ReturnType<typeof buildDashboard>;
/** Third dashboard layer. Reads the separate Mind journal; the ledger snapshot is passed in, never stored. */
export function mountAwareness(language: "vi" | "en", _tr: (key: DashKey) => string, onJournal: (journal: MindJournal | undefined) => void) {
    const say = (vi: string, en: string) => language === "en" ? en : vi;
    const repository = new MindRepository();
    const slot = (id: string) => document.getElementById("aware-" + id)!;
    const link = (hash: string, text: string) => h("a", { href: "./mind.html#" + hash, text });
    let latest: { snapshot: DashboardSnapshot; data: Data; stability: Stability | null } | undefined;
    const message = h("p", { role: "status", id: "checkin-status" });

    const choices = h("div", { class: "emotion-row" });
    for (const emotion of emotions) {
        const button = h("button", { type: "button", class: "emotion-button", "data-emotion": emotion }, emotionLine(emotion), h("span", { text: pick(emotionNames[emotion], language) }));
        button.onclick = async () => {
            for (const other of choices.querySelectorAll("button")) other.disabled = true;
            try {
                await repository.change(journal => addCheckIn(journal, { phase: "general", emotion, note: "" }, { id: crypto.randomUUID(), at: new Date().toISOString() }));
                message.textContent = say("Đã ghi: ", "Noted: ") + pick(emotionNames[emotion], language) + ".";
                draw();
            } catch { message.textContent = say("Chưa lưu được. Hãy thử lại.", "Could not save. Please try again."); }
            finally { for (const other of choices.querySelectorAll("button")) other.disabled = false; }
        };
        choices.append(button);
    }
    function draw(): void {
        const open = repository.available;
        onJournal(open ? repository.journal : undefined);
        if (!open) {
            slot("checkin").replaceChildren(h("p", {}, say("Nhật ký đang được khóa bằng mật khẩu. ", "The journal is locked with a passphrase. "), link("privacy", say("Mở khóa trong MafiKO Mind", "Unlock it in MafiKO Mind"))));
            for (const id of ["decisions", "feelings", "values", "independence"]) slot(id).replaceChildren(h("p", { class: "empty-note", text: say("Đang khóa.", "Locked.") }));
            return;
        }
        const journal = repository.journal;
        slot("checkin").replaceChildren(choices, message, h("p", { class: "muted" }, say("Chỉ một chạm, không cần giải thích. ", "One tap, no explanation needed. "), link("today", say("Viết thêm", "Write more"))));

        // Open decisions: waiting, ready to revisit, or due for a look back.
        const now = new Date(), today = localDate(now);
        const items = journal.decisions.filter(decision => decision.status === "considering" || needsReview(decision, today)).slice(-4).reverse();
        slot("decisions").replaceChildren(...items.length ? [h("ul", { class: "plain-list" }, ...items.map(decision => {
            const state = pauseState(decision, now);
            const text = decision.status !== "considering" ? say("Đến lúc nhìn lại", "Time to look back")
                : state === "waiting" ? say("Đang suy nghĩ đến ", "Thinking it over until ") + new Intl.DateTimeFormat(language === "en" ? "en-US" : "vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(decision.pauseUntil!))
                : state === "elapsed" ? say("Đã hết thời gian suy nghĩ", "Thinking time is over") : say("Đang cân nhắc", "Considering");
            return h("li", {}, link("decisions", decision.title), h("small", { text: text }));
        }))] : [h("p", { class: "empty-note", text: say("Không có quyết định nào đang mở.", "No open decisions.") }), link("decisions", say("Ghi một quyết định", "Write down a decision"))]);

        const summaries = latest ? summarizeEmotions(journal, latest.snapshot.transactions, latest.snapshot.accounts) : [];
        const total = journal.checkIns.length;
        if (total < MIN_CHECKINS) slot("feelings").replaceChildren(h("p", { class: "empty-note", text: say(`Cần ít nhất ${MIN_CHECKINS} lần ghi để so sánh. Hiện có ${total}.`, `Needs at least ${MIN_CHECKINS} check-ins to compare. You have ${total}.`) }));
        else slot("feelings").replaceChildren(h("ul", { class: "plain-list" }, ...summaries.slice(0, 5).map(item => h("li", { class: "emotion-line-row" }, emotionLine(item.emotion),
            h("span", { text: pick(emotionNames[item.emotion], language) + " · " + item.count + " " + say("lần", item.count === 1 ? "time" : "times") }),
            h("small", { class: "num private-amount", text: item.spending.map(entry => formatDisplayMoney(entry.amountMinor, entry.currency, language)).join(" + ") })))),
            h("p", { class: "muted", text: say("Số tiền lấy từ giao dịch bạn tự liên kết. Đi cùng nhau không có nghĩa là nguyên nhân.", "Amounts come from transactions you linked. Appearing together does not mean one caused the other.") }));

        if (!journal.values.length || !latest) slot("values").replaceChildren(h("p", { class: "empty-note", text: say("Chưa chọn giá trị nào.", "No values chosen yet.") }), link("values", say("Chọn điều bạn coi trọng", "Choose what matters to you")));
        else {
            const allocation = allocateToValues(journal, latest.data.categories), percent = new Intl.NumberFormat(language === "en" ? "en-US" : "vi-VN", { maximumFractionDigits: 0 });
            slot("values").replaceChildren(...allocation.shares.map(share => {
                const fill = h("i"); fill.style.width = share.percent + "%";
                return h("div", { class: "entry" }, h("div", {}, h("span", { text: pick(valueNames[share.value], language) }), h("strong", { class: "num", text: percent.format(share.percent) + "%" })), h("span", { class: "track is-mind", "aria-hidden": "true" }, fill));
            }), h("p", { class: "muted", text: say("Phần chi tháng này gắn với từng giá trị. Không có tỷ lệ nào là đúng hay sai.", "Share of this month's expenses linked to each value. No share is right or wrong.") }));
        }

        const goal = journal.independence, covered = latest?.stability?.monthsCovered ?? null;
        if (!goal) slot("independence").replaceChildren(h("p", { class: "empty-note", text: say("Bạn muốn có thể sống thoải mái bao nhiêu tháng mà không cần thu nhập?", "How many months would you like to be able to live without income?") }), link("values", say("Đặt mục tiêu của riêng bạn", "Set your own goal")));
        else {
            const fill = h("i"); fill.style.width = Math.min(100, (covered ?? 0) / goal.targetMonths * 100) + "%";
            slot("independence").replaceChildren(h("p", { class: "big-line" }, h("strong", { class: "num", text: covered === null ? "—" : new Intl.NumberFormat(language === "en" ? "en-US" : "vi-VN").format(covered) }), " / " + goal.targetMonths + " " + say("tháng", "months")),
                h("span", { class: "track is-mind", "aria-hidden": "true" }, fill), ...(goal.meaning ? [h("p", { text: goal.meaning })] : []),
                h("p", { class: "muted", text: covered === null ? say("Cần ít nhất 3 tháng trọn vẹn có chi phí để tính.", "Needs 3 complete months with expenses.") : say("Tiền sẵn có chia cho chi phí trung bình tháng.", "Available money divided by average monthly expenses.") }));
        }
    }
    const reload = async () => { try { await repository.load(); draw(); } catch { onJournal(undefined); slot("checkin").replaceChildren(h("p", { role: "status", text: say("Không đọc được nhật ký. Sổ tài chính không bị ảnh hưởng.", "The journal could not be read. Your ledger is not affected.") })); } };
    void reload();
    window.addEventListener("focus", () => void reload());
    return { update(snapshot: DashboardSnapshot, data: Data, stability: Stability | null) { latest = { snapshot, data, stability }; if (repository.available) draw(); } };
}
