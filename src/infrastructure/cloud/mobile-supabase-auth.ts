import type { VerifiedIdentity } from "../../application/mobile-session.js";
// Mobile provider transport; callers must consume a correlated single-use callback first.
export interface MobileCloudConfig { url: string; key: string }
export class MobileSupabaseAuth {
    private readonly origin: string;
    private readonly key: string;
    constructor(config: MobileCloudConfig, private readonly fetcher: typeof fetch = fetch,
        private readonly now: () => number = Date.now) {
        if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(config.url) ||
            !/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(config.key)) throw Error("Invalid public cloud configuration");
        this.origin = new URL(config.url).origin;
        this.key = config.key;
    }
    authorize(redirect: string, state: string, challenge: string): string {
        const target = new URL(redirect);
        if (target.protocol !== "https:" || target.username || target.password || target.search || target.hash ||
            !/^[A-Za-z0-9_-]{43}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw Error("Invalid OAuth request");
        // Supabase owns upstream OAuth state. Correlate the application callback via redirect_to.
        target.searchParams.set("state", state);
        const url = new URL(this.origin + "/auth/v1/authorize");
        url.search = new URLSearchParams({ provider: "google", redirect_to: target.href,
            code_challenge: challenge, code_challenge_method: "s256" }).toString();
        return url.href;
    }
    private async request(path: "/token?grant_type=pkce" | "/user", signal: AbortSignal,
        input?: Record<string,string>, token?: string): Promise<Record<string,unknown>> {
        const response = await this.fetcher(this.origin + "/auth/v1" + path, {
            method: input ? "POST" : "GET",
            headers: { apikey: this.key, ...(input ? {"Content-Type":"application/json"} : {}),
                ...(token ? {Authorization:"Bearer "+token} : {}) },
            body: input ? JSON.stringify(input) : undefined, signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
            redirect: "error", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer"
        });
        if (!response.ok) { await response.body?.cancel(); throw Error("Cloud authentication failed"); }
        const reader = response.body?.getReader();
        if (!reader) throw Error("Empty authentication response");
        const decoder = new TextDecoder("utf-8",{fatal:true});
        let size=0, text="";
        try {
            while (true) {
                const {done,value}=await reader.read();
                if(done) break;
                size+=value.length;
                if(size>131072) { await reader.cancel(); throw Error("Authentication response too large"); }
                text+=decoder.decode(value,{stream:true});
            }
            text+=decoder.decode();
        } finally { reader.releaseLock(); }
        const parsed: unknown=JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error("Invalid authentication response");
        return parsed as Record<string,unknown>;
    }
    async exchange(code: string, verifier: string, signal: AbortSignal): Promise<{identity: VerifiedIdentity; accessToken: string}> {
        if (!code || code.length>4096 || /[\s\x00-\x1f]/.test(code) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw Error("Invalid authorization exchange");
        const started=this.now();
        const tokens=await this.request("/token?grant_type=pkce",signal,{auth_code:code,code_verifier:verifier});
        const access=tokens.access_token, lifetime=tokens.expires_in;
        if(typeof access!=="string" || !access || access.length>32768 || /[\s\x00-\x1f]/.test(access) ||
            typeof lifetime!=="number" || !Number.isFinite(lifetime) || lifetime<1 ||
            typeof tokens.token_type!=="string" || tokens.token_type.toLowerCase()!=="bearer") throw Error("Invalid cloud token");
        signal.throwIfAborted();
        const user=await this.request("/user",signal,undefined,access);
        signal.throwIfAborted();
        const metadata=user.app_metadata as Record<string,unknown> | undefined;
        const expiresAt=started+Math.min(lifetime*1000,3600000);
        if(typeof user.id!=="string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(user.id) ||
            (user.is_anonymous!==undefined && user.is_anonymous!==false) ||
            typeof user.email_confirmed_at!=="string" || !user.email_confirmed_at ||
            metadata?.provider!=="google" || expiresAt<=this.now()) throw Error("Unverified cloud identity");
        return {identity:Object.freeze({issuer:this.origin+"/auth/v1",subject:user.id,expiresAt}),accessToken:access};
    }
}
