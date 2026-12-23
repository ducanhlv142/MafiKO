import type { Emotion, LifeValue } from "../../domain/mind/journal";
import type { Bilingual } from "../../domain/mind/prompts";
import type { ScenarioKind } from "../../domain/planning/scenarios";
import { svg } from "../shared/dom.js";

export const emotionNames: Record<Emotion, Bilingual> = {
    calm: { vi: "Bình tĩnh", en: "Calm" },
    anxious: { vi: "Lo lắng", en: "Anxious" },
    excited: { vi: "Hưng phấn", en: "Excited" },
    fomo: { vi: "Sợ bỏ lỡ cơ hội", en: "Afraid of missing out" },
    stressed: { vi: "Căng thẳng", en: "Stressed" },
    proving: { vi: "Muốn chứng minh bản thân", en: "Wanting to prove myself" },
    unsure: { vi: "Chưa xác định được", en: "Not sure yet" },
};
export const valueNames: Record<LifeValue, Bilingual> = {
    freedom: { vi: "Tự do", en: "Freedom" },
    family: { vi: "Gia đình", en: "Family" },
    health: { vi: "Sức khỏe", en: "Health" },
    knowledge: { vi: "Tri thức", en: "Knowledge" },
    experience: { vi: "Trải nghiệm", en: "Experience" },
    creativity: { vi: "Sáng tạo", en: "Creativity" },
    safety: { vi: "An toàn", en: "Safety" },
    community: { vi: "Đóng góp cho cộng đồng", en: "Community" },
};
export const scenarioNames: Record<ScenarioKind, Bilingual> = {
    "income-drop": { vi: "Thu nhập giảm", en: "Income falls" },
    "expense-rise": { vi: "Chi phí tăng", en: "Expenses rise" },
    "income-loss": { vi: "Mất nguồn thu nhập", en: "Income stops" },
    "asset-shift": { vi: "Tài sản giảm giá", en: "Assets lose value" },
    "income-rise": { vi: "Thu nhập tăng đột ngột", en: "Income jumps" },
    "windfall": { vi: "Nhận một khoản tiền lớn", en: "A large sum arrives" },
};

// Every feeling is the same line in a different state; none is drawn as a "bad" face.
const lines: Record<Emotion, string> = {
    calm: "M2 14h36",
    anxious: "M2 14l4-5 4 9 4-10 4 11 4-9 4 8 4-7 4 6 4-3",
    excited: "M2 20C8 20 8 6 14 6s6 14 12 14S32 6 38 6",
    fomo: "M2 21c10 0 16-3 21-8s7-8 13-9m-7 0h7v6",
    stressed: "M2 14l2-7 3 14 3-14 3 14 3-14 3 14 3-14 3 14 3-14 3 14 3-14 2 7",
    proving: "M2 22h9v-6h9v-6h9V4h9",
    unsure: "M2 14h3m5-2h3m5 5h3m5-6h3m5 4h3",
};
export function emotionLine(emotion: Emotion): SVGSVGElement {
    return svg("svg", {
        viewBox: "0 0 40 28", class: "emotion-line", fill: "none", stroke: "currentColor", "stroke-width": 2,
        "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false",
    }, svg("path", { d: lines[emotion] }));
}
export const pick = (text: Bilingual, language: "vi" | "en") => language === "en" ? text.en : text.vi;
