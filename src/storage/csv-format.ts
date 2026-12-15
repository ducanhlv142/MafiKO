// CSV v1/v2 used integer minor units and did not carry record IDs.
// The v3 header is the version discriminator; amounts are decimal strings.
export const CSV_V1_HEADER = [
    "Ngày", "Loại", "Tài khoản nguồn", "Tài khoản đích",
    "Danh mục", "Số tiền", "Tiền tệ", "Nội dung",
] as const;

export const CSV_V2_HEADER = [...CSV_V1_HEADER, "ID danh mục"] as const;
export const CSV_V3_HEADER = [
    ...CSV_V2_HEADER,
    "ID giao dịch (CSV v3)",
    "ID tài khoản nguồn",
    "ID tài khoản đích",
] as const;

export const CSV_V4_HEADER = [...CSV_V3_HEADER.slice(0,9), "ID giao dịch (CSV v4)",
    "ID tài khoản nguồn", "ID tài khoản đích", "ID khoản chi gốc", "Phân bổ (minor units JSON)"] as const;

export function matchesCsvHeader(actual: string[] | undefined, expected: readonly string[]): boolean {
    return actual !== undefined && actual.length === expected.length &&
        expected.every((value, index) => actual[index] === value);
}

function needsEscape(value: string): boolean {
    return value.startsWith("'") || /^\s*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value);
}

// Escape literal apostrophes as well as formula-like text, so v3 is reversible.
export function encodeCsvText(value: string): string {
    return needsEscape(value) ? "'" + value : value;
}

export function decodeCsvText(value: string): string {
    if (value.startsWith("'") && needsEscape(value.slice(1))) {
        return value.slice(1);
    }
    return value;
}

export function quoteCsvCell(value: string): string {
    return '"' + value.replaceAll('"', '""') + '"';
}
