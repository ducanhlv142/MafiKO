/** Authored questions. Open, optional and free of right answers; the app never grades a reply. */
export interface Bilingual { vi: string; en: string }

export const pauseQuestions = [
    { id: "need", vi: "Mình thực sự cần điều này hay chỉ đang phản ứng với cảm xúc?", en: "Do I really need this, or am I reacting to a feeling?" },
    { id: "goal", vi: "Quyết định này phục vụ mục tiêu nào?", en: "Which goal does this decision serve?" },
    { id: "own", vi: "Đây có phải lựa chọn của mình hay do áp lực từ người khác?", en: "Is this my own choice, or pressure from someone else?" },
    { id: "later", vi: "Mình sẽ nhìn nhận quyết định này thế nào sau một tháng?", en: "How will I see this decision a month from now?" },
] as const satisfies readonly (Bilingual & { id: string })[];
export type PauseQuestionId = typeof pauseQuestions[number]["id"];

export const reflectionQuestions: readonly (Bilingual & { id: string })[] = [
    { id: "enough", vi: "Với bạn lúc này, thế nào là đủ?", en: "Right now, what does enough look like to you?" },
    { id: "proud", vi: "Khoản tiền nào gần đây khiến bạn thấy đáng, dù lớn hay nhỏ?", en: "Which recent spending felt worthwhile, large or small?" },
    { id: "same", vi: "Nếu số dư không đổi trong một năm, điều gì trong cuộc sống của bạn vẫn có thể tốt lên?", en: "If your balance stayed the same for a year, what in your life could still improve?" },
    { id: "whose", vi: "Mục tiêu tài chính nào thật sự là của bạn, và mục tiêu nào bạn mượn của người khác?", en: "Which money goals are truly yours, and which did you borrow from others?" },
    { id: "fear", vi: "Nỗi lo về tiền nào hay quay lại? Nó đang muốn bảo vệ điều gì?", en: "Which money worry keeps returning? What is it trying to protect?" },
    { id: "changed", vi: "Có điều gì về tiền mà bạn từng tin, nay đã nghĩ khác?", en: "What did you once believe about money that you see differently now?" },
    { id: "slow", vi: "Quyết định nào tốt hơn vì bạn đã chờ thêm một chút?", en: "Which decision turned out better because you waited a little?" },
    { id: "share", vi: "Bạn muốn tiền của mình giúp được ai, theo cách nào?", en: "Who would you like your money to help, and how?" },
];

export const scenarioReflections = {
    "income-drop": { vi: "Khoản nào bạn sẽ giữ lại đầu tiên, và vì sao?", en: "What would you protect first, and why?" },
    "expense-rise": { vi: "Phần tăng này nằm trong tầm kiểm soát của bạn đến đâu?", en: "How much of this increase is within your control?" },
    "income-loss": { vi: "Ai hoặc điều gì có thể hỗ trợ bạn trong ba tháng đầu?", en: "Who or what could support you in the first three months?" },
    "asset-shift": { vi: "Nếu con số này giảm, điều gì trong cuộc sống của bạn thực sự thay đổi?", en: "If this number fell, what in your life would actually change?" },
    "income-rise": { vi: "Bạn muốn mức sống tăng theo thu nhập đến đâu thì dừng?", en: "How far would you let your lifestyle rise with your income?" },
    "windfall": { vi: "Bạn muốn chờ bao lâu trước khi quyết định dùng khoản này?", en: "How long would you like to wait before deciding what to do with it?" },
} as const satisfies Record<string, Bilingual>;
