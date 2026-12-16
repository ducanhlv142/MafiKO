// Provider-neutral, memory-only session boundary. No OAuth transport or UI here.
export type VerifiedIdentity = Readonly<{ issuer: string; subject: string; expiresAt: number }>;
export type MobileSessionState =
    | { status: "signed-out" | "authenticating" | "expired" }
    | { status: "verified"; identity: VerifiedIdentity };
export interface MobileIdentityAdapter {
    verify(signal: AbortSignal): Promise<VerifiedIdentity>;
}
export class MobileSession {
    private generation = 0;
    private controller?: AbortController;
    private current: MobileSessionState = { status: "signed-out" };
    constructor(private readonly now: () => number = Date.now) {}
    get state(): MobileSessionState {
        if (this.current.status === "verified" && this.current.identity.expiresAt <= this.now()) {
            this.invalidate("expired");
        }
        return this.current;
    }
    private invalidate(status: "signed-out" | "expired" | "authenticating"): void {
        this.generation++;
        const old = this.controller;
        this.controller = undefined;
        this.current = { status };
        old?.abort();
    }
    signOut(): void { this.invalidate("signed-out"); }
    async authenticate(adapter: MobileIdentityAdapter): Promise<boolean> {
        this.invalidate("authenticating");
        const generation = this.generation;
        const controller = new AbortController();
        this.controller = controller;
        try {
            const identity = await adapter.verify(controller.signal);
            if (generation !== this.generation || controller.signal.aborted) return false;
            const { issuer, subject, expiresAt } = identity;
            const url = new URL(issuer);
            if (url.protocol !== "https:" || (url.origin !== issuer && url.origin + "/auth/v1" !== issuer) || !subject.trim() ||
                !Number.isFinite(expiresAt) || expiresAt <= this.now()) {
                throw new Error("Invalid verified identity");
            }
            this.current = Object.freeze({ status: "verified", identity: Object.freeze({ issuer, subject, expiresAt }) });
            return true;
        } catch {
            if (generation === this.generation) this.invalidate("signed-out");
            return false;
        } finally {
            if (generation === this.generation) this.controller = undefined;
        }
    }
}
