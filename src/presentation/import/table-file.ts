import type { Cell, Table } from "./table-guess";

export interface TableSheet { name: string; table: Table }
export type TableFileProblem = "old-excel" | "pdf" | "unreadable" | "empty";
export class TableFileError extends Error { constructor(readonly code: TableFileProblem) { super(code); } }

/** Text split by the mark that divides the most rows evenly: comma, semicolon, tab or bar. */
export function readDelimited(content: string): Table {
    const text = content.replace(/^\uFEFF/, "").replace(/^sep=.\r?\n/i, "");
    let best: string[][] = [], top = 0;
    for (const mark of ["\t", ";", ",", "|"]) {
        const rows = split(text, mark), widths = new Map<number, number>();
        for (const row of rows) if (row.length > 1) widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
        const even = Math.max(0, ...widths.values()); if (even > top) { top = even; best = rows; }
    }
    return (top ? best : split(text, "\t")).map(row => row.map(cell => cell.trim() === "" ? null : cell.trim()));
}
/** Forgiving about stray quotes: a statement is read, never written back. */
function split(text: string, mark: string): string[][] {
    const rows: string[][] = []; let row: string[] = [], field = "", quoted = false;
    for (let index = 0; index < text.length; index++) {
        const char = text[index];
        if (quoted) { if (char !== '"') field += char; else if (text[index + 1] === '"') { field += '"'; index++; } else quoted = false; }
        else if (char === '"' && field.trim() === "") { quoted = true; field = ""; }
        else if (char === mark) { row.push(field); field = ""; }
        else if (char === "\n" || char === "\r") { if (char === "\r" && text[index + 1] === "\n") index++; row.push(field); rows.push(row); row = []; field = ""; }
        else field += char;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows;
}
export function decodeText(bytes: Uint8Array): string {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { return new TextDecoder("windows-1258").decode(bytes).normalize("NFC"); }
}

interface Rich { richText?: { text: string }[]; text?: unknown; result?: unknown; error?: unknown }
function plainCell(value: unknown): Cell {
    if (value === null || value === undefined) return null;
    if (typeof value === "number" || value instanceof Date) return value;
    if (typeof value === "string") return value.trim() === "" ? null : value.trim();
    if (typeof value === "boolean") return String(value);
    const rich = value as Rich;
    if (rich.richText) return plainCell(rich.richText.map(part => part.text).join(""));
    if (rich.error !== undefined) return null;
    return plainCell(rich.result ?? rich.text);
}
async function readWorkbook(buffer: ArrayBuffer): Promise<TableSheet[]> {
    const { ExcelJS } = globalThis as typeof globalThis & { ExcelJS: typeof import("exceljs") }, workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    return workbook.worksheets.filter(sheet => sheet.state === "visible").map(sheet => {
        const table: Table = [];
        sheet.eachRow({ includeEmpty: true }, (row, number) => {
            const cells: Cell[] = [];
            row.eachCell({ includeEmpty: true }, (cell, column) => { cells[column - 1] = cell.isMerged && cell.master !== cell ? null : plainCell(cell.value); });
            table[number - 1] = cells;
        });
        return { name: sheet.name, table: Array.from(table, row => Array.from(row ?? [], cell => cell ?? null)) };
    });
}
/** Some banks name a web page ".xls". Only its table text is read; nothing in it runs. */
function readWebTable(text: string): TableSheet[] {
    const page = new DOMParser().parseFromString(text, "text/html");
    return [...page.querySelectorAll("table")].filter(table => !table.querySelector("table")).map((table, index) => ({
        name: String(index + 1), table: [...table.rows].map(row => [...row.cells].flatMap(cell => [plainCell(cell.textContent), ...Array<Cell>(Math.min(cell.colSpan, 30) - 1).fill(null)])),
    }));
}

export async function readTableFile(buffer: ArrayBuffer): Promise<TableSheet[]> {
    const bytes = new Uint8Array(buffer), starts = (...values: number[]) => values.every((value, index) => bytes[index] === value);
    if (!bytes.length) throw new TableFileError("empty");
    if (starts(0x25, 0x50, 0x44, 0x46)) throw new TableFileError("pdf");
    if (starts(0xd0, 0xcf, 0x11, 0xe0)) throw new TableFileError("old-excel");
    let sheets: TableSheet[];
    try {
        if (starts(0x50, 0x4b)) sheets = await readWorkbook(buffer);
        else {
            const text = decodeText(bytes);
            sheets = /^\s*<(!doctype|html|table|\?xml|head|meta|style)/i.test(text) ? readWebTable(text) : [{ name: "", table: readDelimited(text) }];
        }
    } catch { throw new TableFileError("unreadable"); }
    sheets = sheets.filter(sheet => sheet.table.some(row => row.some(cell => cell !== null)));
    if (!sheets.length) throw new TableFileError("empty");
    return sheets;
}
