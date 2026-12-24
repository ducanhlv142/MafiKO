import { MobileSession, type VerifiedIdentity, type MobileSessionState } from "./mobile-session.js";
import { MobileOAuthFlow } from "./mobile-oauth-flow.js";
export type CloudFactor={id:string;label:string};
export type MfaSetupInput={name?:string;proofFactorId?:string;code?:string};
export type MfaRemovalInput={factorId:string;proofFactorId:string;code:string};
export type MfaRemovalResult={removed:boolean;sessionsRevoked:boolean};
export type MobileCredential={identity:VerifiedIdentity;accessToken:string;refreshToken?:string;email?:string;mfa?:{aal:"aal1"|"aal2";enrolled:boolean;total?:number;factors:CloudFactor[]}};
export type MobileAuthState=MobileSessionState|{status:"mfa-required";factors:CloudFactor[]};
export interface MobileAuthTransport {
    authorize(redirect: string, state: string, challenge: string): string;
    exchange(code: string, verifier: string, signal: AbortSignal): Promise<MobileCredential>;
    verifyMfa?(credential:MobileCredential,factorId:string,code:string,signal:AbortSignal):Promise<MobileCredential>;
    verifyCurrent?(credential:MobileCredential,signal:AbortSignal):Promise<void>;
    enrollMfa?(credential:MobileCredential,signal:AbortSignal,input?:MfaSetupInput):Promise<{id:string;setupKey:string;upgrade?:MobileCredential}>;
    listMfa?(credential:MobileCredential,signal:AbortSignal):Promise<NonNullable<MobileCredential["mfa"]>>;
    removeMfa?(credential:MobileCredential,input:MfaRemovalInput,signal:AbortSignal):Promise<MfaRemovalResult>;
    cancelMfa?(credential:MobileCredential,id:string,signal:AbortSignal):Promise<void>;
}
// One instance per document. Never store access tokens in browser storage.
export class MobileAuthController {
    private readonly session: MobileSession;
    private generation = 0;
    private credential?: MobileCredential;
    private pending?: MobileCredential;
    private enrollment?: {id:string;expiresAt:number;attempts:number};
    private mfaBusy=false;
    private pendingExpires=0;
    private active = new Set<AbortController>();
    constructor(private readonly flow: MobileOAuthFlow, private readonly transport: MobileAuthTransport,
        private readonly now: () => number = Date.now) { this.session = new MobileSession(now); }
    private clear(): void {
        this.generation++;
        this.credential = undefined;this.pending=undefined;this.enrollment=undefined;this.mfaBusy=false;
        this.session.signOut();
        for (const controller of this.active) controller.abort();
        this.active.clear();
    }
    get state(): MobileAuthState {
        if(this.pending){
            if(this.pending.identity.expiresAt<=this.now()||this.pendingExpires<=this.now()){this.clear();return {status:"expired"};}
            return {status:"mfa-required",factors:this.pending.mfa?.factors??[]};
        }
        const state = this.session.state;
        if (state.status === "expired" && this.credential) {
            this.credential = undefined;
            this.generation++;
            for (const controller of this.active) controller.abort();
            this.active.clear();
        }
        return state;
    }
    // Read once by the sign-in page, which seals it for this device.
    get verifiedCredential():MobileCredential|undefined{return this.state.status==="verified"?this.credential:undefined;}
    get mfaEnabled():boolean{return this.credential?.mfa?.enrolled===true;}
    get mfaFactors():CloudFactor[]{return this.state.status==="verified"?(this.credential?.mfa?.factors??[]).map(f=>({...f})):[];}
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
        let candidate: MobileCredential | undefined;
        const accepted = await this.session.authenticate({verify:async signal => {
            candidate = await this.transport.exchange(input.code,input.verifier,signal);
            if (!candidate.accessToken) throw Error("Missing token");
            if(candidate.mfa?.enrolled&&candidate.mfa.aal!=="aal2")throw Error("Second factor required");
            return candidate.identity;
        }});
        if(!accepted&&generation===this.generation&&candidate?.mfa?.enrolled&&candidate.mfa.aal!=="aal2"){
            this.pending=candidate;this.pendingExpires=this.now()+300000;return this.state.status==="mfa-required";
        }
        if (!accepted || generation !== this.generation || !candidate || this.state.status !== "verified") return false;
        this.credential = candidate;
        return true;
    }
    private async mfaOperation<T>(operation:(credential:MobileCredential,signal:AbortSignal)=>Promise<T>):Promise<T>{
        const state=this.state,credential=state.status==="mfa-required"?this.pending:this.credential;
        if(!credential||!(state.status==="verified"||state.status==="mfa-required")||this.mfaBusy||this.active.size)throw Error("Authentication unavailable");
        const generation=this.generation,abort=new AbortController();
        this.mfaBusy=true;this.active.add(abort);
        try{
            const result=await operation(credential,abort.signal);
            if(generation!==this.generation||abort.signal.aborted||credential.identity.expiresAt<=this.now()||state.status==="mfa-required"&&this.pendingExpires<=this.now())throw Error("Authentication changed");
            return result;
        }finally{this.active.delete(abort);if(generation===this.generation)this.mfaBusy=false;}
    }
    async startMfa(input:MfaSetupInput={}):Promise<{id:string;setupKey:string}>{
        if(this.state.status!=="verified"||this.enrollment||!this.transport.enrollMfa)throw Error("Setup unavailable");
        if(this.mfaEnabled&&(!input.proofFactorId||!this.mfaFactors.some(f=>f.id===input.proofFactorId)||!/^\d{6}$/.test(input.code??"")))throw Error("Authenticator proof required");
        const generation=this.generation;
        const result=await this.mfaOperation((credential,signal)=>this.transport.enrollMfa!(credential,signal,input));
        if(generation!==this.generation)throw Error("Authentication changed");
        if(result.upgrade){
            const upgraded=result.upgrade,old=this.credential;
            if(!old||old.identity.issuer!==upgraded.identity.issuer||old.identity.subject!==upgraded.identity.subject||upgraded.mfa?.aal!=="aal2"||!upgraded.mfa.factors.some(f=>f.id===input.proofFactorId))throw Error("Authenticator proof invalid");
            this.clear();const next=this.generation;
            if(!await this.session.authenticate({verify:async()=>upgraded.identity})||next!==this.generation)throw Error("Authentication changed");
            this.credential=upgraded;
        }
        this.enrollment={id:result.id,expiresAt:this.now()+300000,attempts:0};
        return {id:result.id,setupKey:result.setupKey};
    }
    async refreshMfa():Promise<void>{
        if(this.state.status!=="verified"||!this.transport.listMfa||this.enrollment)throw Error("MFA management unavailable");
        const generation=this.generation;
        const mfa=await this.mfaOperation((credential,signal)=>this.transport.listMfa!(credential,signal));
        if(generation!==this.generation||!this.credential)throw Error("Authentication changed");
        this.credential={...this.credential,mfa};
    }
    async removeMfa(input:MfaRemovalInput):Promise<MfaRemovalResult>{
        if(this.state.status!=="verified"||this.credential?.mfa?.aal!=="aal2"||this.enrollment||!this.transport.removeMfa)throw Error("MFA management unavailable");
        const factors=this.mfaFactors;
        if(factors.length<2||input.factorId===input.proofFactorId||!factors.some(f=>f.id===input.factorId)||!factors.some(f=>f.id===input.proofFactorId)||!/^\d{6}$/.test(input.code))throw Error("A different verified authenticator is required");
        const generation=this.generation;
        const result=await this.mfaOperation((credential,signal)=>this.transport.removeMfa!(credential,input,signal));
        if(generation!==this.generation)throw Error("Authentication changed");
        this.clear();return result;
    }
    async cancelMfa():Promise<void>{
        if(this.state.status!=="verified"||!this.enrollment||!this.transport.cancelMfa)throw Error("Setup unavailable");
        const id=this.enrollment.id;
        await this.mfaOperation((credential,signal)=>this.transport.cancelMfa!(credential,id,signal));this.enrollment=undefined;
    }
    async confirmMfa(id:string,code:string):Promise<boolean>{
        const state=this.state;
        if(!/^\d{6}$/.test(code)||!this.transport.verifyMfa)throw Error("Invalid code");
        if(state.status==="mfa-required"){
            if(!state.factors.some(f=>f.id===id))throw Error("Invalid factor");
        }else if(state.status!=="verified"||this.enrollment?.id!==id||this.enrollment.expiresAt<=this.now()||this.enrollment.attempts>=5)throw Error("Setup expired");
        else this.enrollment.attempts++;
        const generation=this.generation;
        const upgraded=await this.mfaOperation(async(credential,signal)=>{
            if(state.status==="verified"&&this.transport.verifyCurrent)await this.transport.verifyCurrent(credential,signal);
            const result=await this.transport.verifyMfa!(credential,id,code,signal);
            if(result.identity.subject!==credential.identity.subject||result.identity.issuer!==credential.identity.issuer||result.mfa?.aal!=="aal2"||!result.mfa.factors.some(f=>f.id===id))throw Error("Second factor not verified");
            return result;
        });
        if(generation!==this.generation)return false;
        this.clear();const next=this.generation;
        const accepted=await this.session.authenticate({verify:async()=>upgraded.identity});
        if(!accepted||next!==this.generation)return false;
        this.credential=upgraded;return true;
    }
    // Intended for cloud and local account ledger operations. Callers must honor cancellation;
    // abort cannot undo a request already accepted by a remote server.
    async withAuthorization<T>(operation:(identity:VerifiedIdentity,token:string,signal:AbortSignal)=>Promise<T>):Promise<T> {
        const state=this.state, credential=this.credential;
        if(this.mfaBusy||state.status!=="verified" || !credential || state.identity.subject!==credential.identity.subject ||
            state.identity.issuer!==credential.identity.issuer) throw Error("Sign-in required");
        const generation=this.generation, controller=new AbortController();
        this.active.add(controller);
        try {
            if(this.transport.verifyCurrent){
                try{await this.transport.verifyCurrent(credential,controller.signal);}
                catch(error){if(generation===this.generation)this.clear();throw error;}
            }
            if(this.state.status!=="verified"||generation!==this.generation||controller.signal.aborted)throw Error("Authorization changed");
            const result=await operation(state.identity,credential.accessToken,controller.signal);
            if(this.state.status!=="verified" || generation!==this.generation || controller.signal.aborted)
                throw Error("Authorization changed");
            return result;
        } finally { this.active.delete(controller); }
    }
}
