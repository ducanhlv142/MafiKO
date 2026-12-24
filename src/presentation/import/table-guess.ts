/** Finds the header row and what each column of an unknown table means: bank statements, old spreadsheets, pasted cells. */
export type Cell = string | number | Date | null;
export type Table = Cell[][];
export type Role = "date" | "out" | "in" | "amount" | "kind" | "category" | "note";
export const ROLES: readonly Role[] = ["date", "out", "in", "amount", "kind", "category", "note"];
export type Columns = Record<Role, number>;
export type DateOrder = "dmy" | "mdy";
/** What a number without its own direction means: "in" reads plus as money in, "out" reads plus as spending. */
export type PlusMeans = "in" | "out";
export interface TableGuess { header: number; columns: Columns; order: DateOrder; plus: PlusMeans; score: number }

export const plainText = (value: Cell | undefined): string => value === null || value === undefined || value instanceof Date ? "" :
    String(value).normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ").trim();

const words: Record<Role, readonly string[]> = {
    date: ["ngay giao dich", "ngay gd", "ngay hach toan", "ngay", "thoi gian", "transaction date", "posting date", "date", "time"],
    out: ["so tien ghi no", "phat sinh no", "ghi no", "ps no", "no", "tien ra", "so tien rut", "rut", "chi", "tien chi", "chi phi", "debit", "withdrawal", "withdrawals", "money out", "paid out"],
    in: ["so tien ghi co", "phat sinh co", "ghi co", "ps co", "co", "tien vao", "so tien gui", "thu", "tien thu", "thu nhap", "credit", "deposit", "deposits", "money in", "paid in"],
    amount: ["so tien giao dich", "so tien gd", "so tien", "thanh tien", "gia tri", "amount", "value", "total"],
    kind: ["loai giao dich", "loai gd", "loai", "thu/chi", "thu chi", "type", "kind"],
    category: ["danh muc", "hang muc", "nhom", "phan loai", "muc chi", "category"],
    note: ["noi dung giao dich", "noi dung", "dien giai", "mo ta", "ghi chu", "chi tiet", "khoan chi", "description", "details", "narrative", "remark", "memo", "note"],
};
/** Columns that look like money or text but must never be read as such. */
const other = /so du|balance|\bstt\b|ma giao dich|ma gd|so tham chieu|\bref|\bid\b|so but toan|so tai khoan|account (no|number)/;

/** 3 for an exact name, 2 for a name inside a longer one ("Ngày/Date", "Số tiền (VND)"), 0 otherwise. */
function fit(title: string, role: Role): number {
    if (!title || title.length > 60 || other.test(title)) return 0;
    if (words[role].includes(title)) return 3;
    const parts = title.split(/[/()|\n,:-]+/).map(part => part.trim());
    if (parts.some(part => words[role].includes(part))) return 2.5;
    return words[role].some(word => word.length > 3 && new RegExp("(^|[^a-z])" + word + "([^a-z]|$)").test(title)) ? 2 : 0;
}
const none = (): Columns => ({ date: -1, out: -1, in: -1, amount: -1, kind: -1, category: -1, note: -1 });

function nameColumns(row: readonly Cell[]): { columns: Columns; score: number } {
    const columns = none(), taken = new Set<number>(); let score = 0;
    const titles = row.map(plainText), both = titles.some(title => fit(title, "out")) && titles.some(title => fit(title, "in"));
    // "Chi" alone names a list of expenses, but "Số tiền ghi nợ" must not be taken for a plain amount.
    for (const role of ROLES) {
        let best = -1, top = 0;
        titles.forEach((title, index) => {
            const value = taken.has(index) || (role === "amount" && (fit(title, "out") > 2 || fit(title, "in") > 2)) ? 0 : fit(title, role);
            if (value > top) { top = value; best = index; }
        });
        if (best < 0 || (role === "amount" && both)) continue;
        columns[role] = best; taken.add(best); score += top;
    }
    return { columns, score };
}

const time = /(^|[\sT,-])\d{1,2}:\d{2}(:\d{2})?(\.\d+)?(\s*[ap]\.?m\.?)?(Z|[+-]\d{2}:?\d{2})?/i;
const months: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const iso = (year: number, month: number, day: number): string | null => {
    if (year < 100) year += 2000;
    const date = new Date(Date.UTC(year, month - 1, day));
    return year >= 1970 && year <= 2200 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
};
const numbers = (value: string) => /^(\d{1,2})\s*[-/. ]\s*(\d{1,2})\s*[-/. ]\s*(\d{4}|\d{2})$/.exec(value);
const bare = (value: string) => value.replace(time, " ").replace(/^(thu \w+|chu nhat|[a-z]{3,9}day|t[2-7]|cn)[,\s]+/i, "").trim();

/** A calendar date as YYYY-MM-DD, or null when it cannot be read with certainty. */
export function readDate(value: Cell | undefined, order: DateOrder): string | null {
    if (value === null || value === undefined) return null;
    // Spreadsheets keep dates in UTC without a zone.
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : iso(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
    if (typeof value === "number") {
        if (value >= 19700101 && value <= 22001231) return readDate(String(value), order);
        return value > 25_569 && value < 80_000 ? readDate(new Date(Math.floor(value - 25_569) * 86_400_000), order) : null;
    }
    const text = bare(value.trim());
    let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(text);
    if (match) return iso(+match[1], +match[2], +match[3]);
    match = numbers(text);
    if (match) return order === "dmy" ? iso(+match[3], +match[2], +match[1]) : iso(+match[3], +match[1], +match[2]);
    match = /^(\d{1,2})[\s-]+([a-z]{3})[a-z]*[\s,-]+(\d{4}|\d{2})$/i.exec(text);
    if (match && months[match[2].toLowerCase()]) return iso(+match[3], months[match[2].toLowerCase()], +match[1]);
    match = /^([a-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})$/i.exec(text);
    if (match && months[match[1].toLowerCase()]) return iso(+match[3], months[match[1].toLowerCase()], +match[2]);
    match = /^(\d{1,2})\s+(?:thg|thang)\s*(\d{1,2}),?\s*(?:nam\s*)?(\d{4})$/.exec(plainText(text));
    return match ? iso(+match[3], +match[2], +match[1]) : null;
}
/** Day first, as in Vietnam, unless a value in the column can only be month first. */
export function dateOrder(values: readonly (Cell | undefined)[]): DateOrder {
    let day = 0, month = 0;
    for (const value of values) {
        const match = typeof value === "string" ? numbers(bare(value.trim())) : null;
        if (match && +match[1] > 12) day++; else if (match && +match[2] > 12) month++;
    }
    return month > 0 && day === 0 ? "mdy" : "dmy";
}
/** Whether swapping day and month could change what a column says. */
export const datesAreText = (values: readonly (Cell | undefined)[]): boolean => values.some(value => typeof value === "string" && numbers(bare(value.trim())) !== null);

const looksNumeric = (value: Cell | undefined): boolean => typeof value === "number" ? value !== 0 :
    typeof value === "string" && /\d/.test(value) && /^[-+(]?\s*[\d.,\s]+\)?\s*(k|tr|đ|₫|d|vnd|vnđ|usd|\$|dr|cr)?\.?$/i.test(value.trim());

export function guessTable(table: Table): TableGuess {
    let header = -1, columns = none(), score = 0;
    for (const [index, row] of table.slice(0, 40).entries()) {
        const named = nameColumns(row), money = named.columns.amount >= 0 || named.columns.out >= 0 || named.columns.in >= 0;
        const useful = Object.values(named.columns).filter(column => column >= 0).length;
        if (useful >= 2 && (named.columns.date >= 0 || money) && named.score > score) ({ columns, score } = named, header = index);
    }
    // What the names do not say, the cells usually do.
    const body = table.slice(header + 1, header + 201), width = Math.max(0, ...body.map(row => row.length));
    const used = () => new Set(Object.values(columns)), share = (column: number, test: (value: Cell | undefined) => boolean) => body.filter(row => test(row[column])).length;
    const pick = (test: (value: Cell | undefined) => boolean): number => {
        const taken = used(); let best = -1, top = 0;
        for (let column = 0; column < width; column++) {
            if (taken.has(column) || (header >= 0 && other.test(plainText(table[header][column])))) continue;
            const count = share(column, test); if (count > top) { top = count; best = column; }
        }
        return best;
    };
    if (columns.date < 0) columns.date = pick(value => (value instanceof Date || typeof value === "string") && (readDate(value, "dmy") ?? readDate(value, "mdy")) !== null);
    if (columns.amount < 0 && columns.out < 0 && columns.in < 0) columns.amount = pick(looksNumeric);
    if (columns.note < 0) columns.note = pick(value => typeof value === "string" && /\p{L}{2}/u.test(value));
    const amounts = columns.amount < 0 ? [] : body.map(row => row[columns.amount]);
    const negative = amounts.some(value => typeof value === "number" ? value < 0 : typeof value === "string" && /^\s*[-(−]|-\s*$/.test(value));
    return { header, columns, score, order: dateOrder(body.map(row => row[columns.date])), plus: negative ? "in" : "out" };
}
