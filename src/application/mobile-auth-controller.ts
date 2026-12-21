import { MobileSession, type VerifiedIdentity, type MobileSessionState } from "./mobile-session.js";
import { MobileOAuthFlow } from "./mobile-oauth-flow.js";
export interface MobileAuthTransport {
    authorize(redirect: string, state: string, challenge: string): string;
    exchange(code: string, verifier: string, signal: AbortSignal): Promise<{identity: VerifiedIdentity; accessToken: string}>;
}
// One instance per document. Never store access tokens in browser storage.
export class MobileAuthController {
    private readonly session: MobileSession;
    private generation = 0;
    private credential?: {identity: VerifiedIdentity; accessToken: string};
    private active = new Set<AbortController>();
    constructor(private readonly flow: MobileOAuthFlow, private readonly transport: MobileAuthTransport,
        now: () => number = Date.now) { this.session = new MobileSession(now); }
    private clear(): void {
        this.generation++;
        this.credential = undefined;
        this.session.signOut();
        for (const controller of this.active) controller.abort();
        this.active.clear();
    }
    get state(): MobileSessionState {
        const state = this.session.state;
        if (state.status === "expired" && this.credential) {
            this.credential = undefined;
            this.generation++;
            for (const controller of this.active) controller.abort();
            this.active.clear();
        }
        return state;
    }
    signOut(): void { this.clear(); this.flow.cancel(); }
    async startGoogle(): Promise<string> {
        this.signOut();
        const generation = this.generation;
        const pending = await this.flow.begin();
        if (generation !== this.generation) throw Error("Sign-in superseded");
        try { return this.transport.authorize(pending.redirect,pending.state,pending.challenge); }
        catch(error) { this.flow.cancel(); throw error; }
    }
    async finishGoogle(callback: string, scrubCallback: () => void): Promise<boolean> {
        this.clear();
        const generation = this.generation;
        let input: {code:string;verifier:string};
        try { input = this.flow.consume(callback); }
        catch { scrubCallback(); return false; }
        // The UI must remove the authorization code from the address bar before network I/O.
        scrubCallback();
        if (generation !== this.generation) return false;
        let candidate: {identity:VerifiedIdentity;accessToken:string} | undefined;
        const accepted = await this.session.authenticate({verify:async signal => {
            candidate = await this.transport.exchange(input.code,input.verifier,signal);
            if (!candidate.accessToken) throw Error("Missing token");
            return candidate.identity;
        }});
        if (!accepted || generation !== this.generation || !candidate || this.state.status !== "verified") return false;
        this.credential = candidate;
        return true;
    }
    // Intended for the future cloud transport only. Callers must honor cancellation;
    // abort cannot undo a request already accepted by a remote server.
    async withAuthorization<T>(operation:(identity:VerifiedIdentity,token:string,signal:AbortSignal)=>Promise<T>):Promise<T> {
        const state=this.state, credential=this.credential;
        if(state.status!=="verified" || !credential || state.identity.subject!==credential.identity.subject ||
            state.identity.issuer!==credential.identity.issuer) throw Error("Sign-in required");
        const generation=this.generation, controller=new AbortController();
        this.active.add(controller);
        try {
            const result=await operation(state.identity,credential.accessToken,controller.signal);
            if(this.state.status!=="verified" || generation!==this.generation || controller.signal.aborted)
                throw Error("Authorization changed");
            return result;
        } finally { this.active.delete(controller); }
    }
}
