// Browser OAuth PKCE primitives. No token exchange, provider credentials or UI.
export const FLOW_TTL_MS = 10 * 60 * 1000;
const KEY = "mafiko.mobile.oauth.pending.v1";
type Pending = { state: string; verifier: string; redirect: string; createdAt: number };
type FlowStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
function base64url(bytes: Uint8Array): string {
    return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))
        .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomToken(): string {
    return base64url(crypto.getRandomValues(new Uint8Array(32)));
}
/** HTTPS, or the literal loopback address used by the PC launcher (RFC 8252). "localhost" is not accepted. */
/** Return address of the installed phone apps. Another app could claim it too; PKCE makes a stolen code useless. */
export const NATIVE_REDIRECT = "vn.kuvko.mafiko://signin";
export const isSafeRedirect = (url: URL): boolean => url.href === NATIVE_REDIRECT || url.protocol === "https:" || url.protocol === "http:" && url.hostname === "127.0.0.1";
function validRedirect(raw: string): URL {
    const url = new URL(raw);
    if (!isSafeRedirect(url) || url.username || url.password || url.search || url.hash)
        throw Error("OAuth redirect must be an exact HTTPS or loopback URL");
    return url;
}
export async function pkceChallenge(verifier: string): Promise<string> {
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw Error("Invalid PKCE verifier");
    return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}
export class MobileOAuthFlow {
    constructor(private readonly store: FlowStore, private readonly redirect: string,
        private readonly now: () => number = Date.now) {
        validRedirect(redirect);
    }
    async begin(): Promise<{ state: string; challenge: string; redirect: string }> {
        const flow: Pending = { state: randomToken(), verifier: randomToken(), redirect: this.redirect, createdAt: this.now() };
        // Persist before await so cancel or a second begin invalidates this flow.
        this.store.setItem(KEY, JSON.stringify(flow));
        try {
            const challenge = await pkceChallenge(flow.verifier);
            if (this.store.getItem(KEY) !== JSON.stringify(flow)) throw Error("OAuth flow superseded");
            return { state: flow.state, challenge, redirect: flow.redirect };
        } catch (error) {
            if (this.store.getItem(KEY) === JSON.stringify(flow)) this.cancel();
            throw error;
        }
    }
    cancel(): void { this.store.removeItem(KEY); }
    consume(callback: string): { code: string; verifier: string } {
        const raw = this.store.getItem(KEY);
        this.cancel(); // Consume even on invalid or denied callbacks.
        if (!raw) throw Error("No pending OAuth flow");
        const flow = JSON.parse(raw) as Pending;
        const url = new URL(callback);
        const redirect = validRedirect(this.redirect);
        const age = this.now() - flow.createdAt;
        if (flow.redirect !== this.redirect || url.origin !== redirect.origin || url.protocol !== redirect.protocol || url.host !== redirect.host ||
            url.pathname !== redirect.pathname || url.username || url.password || url.hash ||
            !Number.isFinite(age) || age < 0 || age >= FLOW_TTL_MS ||
            !/^[A-Za-z0-9_-]{43}$/.test(flow.state) || !/^[A-Za-z0-9_-]{43}$/.test(flow.verifier) ||
            url.searchParams.getAll("state").length !== 1 || url.searchParams.get("state") !== flow.state ||
            url.searchParams.has("error") || url.searchParams.has("error_description") ||
            url.searchParams.getAll("code").length !== 1) throw Error("Invalid OAuth callback");
        const code = url.searchParams.get("code");
        if (!code || code.length > 4096 || /[\s\x00-\x1f]/.test(code)) throw Error("Invalid authorization code");
        return { code, verifier: flow.verifier };
    }
}
