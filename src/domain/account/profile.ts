/** A person who signed in on this device. Identity comes from the provider, never from the label. */
export interface AccountProfile { id: string; issuer: string; subject: string; label: string }
export const GUEST = "guest";
const PROFILE_ID = /^[a-f0-9]{32}$/;
export const isProfileId = (value: unknown): value is string => typeof value === "string" && PROFILE_ID.test(value);

/** Stable, non-reversible key for one identity at one provider. */
export async function profileId(issuer: string, subject: string): Promise<string> {
    if (!issuer || !subject) throw Error("Invalid identity");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(["mafiko-profile", issuer, subject])));
    return Array.from(new Uint8Array(digest).subarray(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
}
/** The guest keeps the original database names, so an existing ledger is never moved. */
export function profileDatabase(base: "mafiko" | "mafiko-mind", id: string): string {
    if (id === GUEST) return base;
    if (!isProfileId(id)) throw Error("Invalid profile");
    return base + "-account-" + id;
}
export function parseProfiles(text: string | null): AccountProfile[] {
    try {
        const value: unknown = JSON.parse(text ?? "[]");
        if (!Array.isArray(value)) return [];
        return value.filter((item): item is AccountProfile => isProfileId(item?.id) && typeof item.issuer === "string" && typeof item.subject === "string" && typeof item.label === "string")
            .map(({ id, issuer, subject, label }) => ({ id, issuer, subject, label: label.slice(0, 254) }));
    } catch { return []; }
}
