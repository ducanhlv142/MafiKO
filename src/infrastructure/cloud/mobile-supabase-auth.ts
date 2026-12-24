import { isSafeRedirect } from "../../application/mobile-oauth-flow.js";
import type { MobileCredential, MfaSetupInput, MfaRemovalInput, MfaRemovalResult } from "../../application/mobile-auth-controller.js";
const validRefresh=(value:unknown):value is string=>typeof value==="string"&&/^[A-Za-z0-9._~-]{8,4096}$/.test(value);
const uuid=(value:unknown):value is string=>typeof value==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
/** rejected: the provider refused the credential. Otherwise the provider could not be reached. */
export class CloudAuthError extends Error {
    constructor(readonly rejected: boolean) { super("Cloud authentication failed"); this.name = "CloudAuthError"; }
}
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
        if (!isSafeRedirect(target) || target.username || target.password || target.search || target.hash ||
            !/^[A-Za-z0-9_-]{43}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw Error("Invalid OAuth request");
        // Supabase owns upstream OAuth state. Correlate the application callback via redirect_to.
        target.searchParams.set("state", state);
        const url = new URL(this.origin + "/auth/v1/authorize");
        url.search = new URLSearchParams({ provider: "google", redirect_to: target.href,
            code_challenge: challenge, code_challenge_method: "s256", prompt: "select_account" }).toString();
        return url.href;
    }
    private async request(path: string, signal: AbortSignal,
        input?: Record<string,string>, token?: string,method?:string): Promise<Record<string,unknown>> {
        const response = await this.fetcher.call(globalThis, this.origin + "/auth/v1" + path, {
            method: method??(input ? "POST" : "GET"),
            headers: { apikey: this.key, ...(input ? {"Content-Type":"application/json"} : {}),
                ...(token ? {Authorization:"Bearer "+token} : {}) },
            body: input ? JSON.stringify(input) : undefined, signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
            redirect: "error", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer"
        }).catch(() => { signal.throwIfAborted(); throw new CloudAuthError(false); });
        if (!response.ok) { await response.body?.cancel(); throw new CloudAuthError(response.status === 400 || response.status === 401 || response.status === 403); }
        if(response.status===204)return {};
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
    async exchange(code: string, verifier: string, signal: AbortSignal): Promise<MobileCredential> {
        if (!code || code.length>4096 || /[\s\x00-\x1f]/.test(code) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw Error("Invalid authorization exchange");
        const started=this.now();
        const tokens=await this.request("/token?grant_type=pkce",signal,{auth_code:code,code_verifier:verifier});
        return this.verified(tokens,started,signal);
    }
    /** Refresh tokens are single use: the caller must store the new one before using the result. */
    async refresh(refreshToken: string, signal: AbortSignal): Promise<MobileCredential> {
        if (!validRefresh(refreshToken)) throw new CloudAuthError(true);
        const started=this.now();
        const tokens=await this.request("/token?grant_type=refresh_token",signal,{refresh_token:refreshToken});
        if (!validRefresh(tokens.refresh_token)) throw Error("Invalid cloud token");
        return this.verified(tokens,started,signal);
    }
    /** Ends only this device's session. Best effort: signing out must also work offline. */
    async revoke(accessToken: string, signal: AbortSignal): Promise<void> { await this.request("/logout?scope=local",signal,undefined,accessToken,"POST"); }
    private mfa(user:Record<string,unknown>,access:string):NonNullable<MobileCredential["mfa"]>{
        const raw=user.factors===undefined?[]:user.factors;
        if(!Array.isArray(raw)||raw.some(f=>!uuid(f?.id)||!["verified","unverified"].includes(f.status)||typeof f.factor_type!=="string"))throw Error("Invalid MFA factors");
        const enrolled=raw.filter(f=>f.status==="verified");
        let aal:"aal1"|"aal2"="aal1";
        if(access.split(".").length===3){
            const encoded=access.split(".")[1].replace(/-/g,"+").replace(/_/g,"/");
            const claims=JSON.parse(atob(encoded));
            if(claims?.sub!==user.id||claims.iss!==this.origin+"/auth/v1"||!Number.isFinite(claims.exp)||claims.exp*1000<=this.now()||!["aal1","aal2",undefined].includes(claims.aal))throw Error("Invalid verified token claims");
            if(claims.aal==="aal2")aal="aal2";
        }
        return {aal,enrolled:enrolled.length>0,total:raw.length,factors:enrolled.filter(f=>f.factor_type==="totp").map(f=>({id:f.id,label:typeof f.friendly_name==="string"?f.friendly_name.slice(0,100):"Authenticator"}))};
    }
    private async verified(tokens:Record<string,unknown>,started:number,signal:AbortSignal):Promise<MobileCredential>{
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
        return {identity:Object.freeze({issuer:this.origin+"/auth/v1",subject:user.id,expiresAt}),accessToken:access,mfa:this.mfa(user,access),
            ...(validRefresh(tokens.refresh_token)?{refreshToken:tokens.refresh_token}:{}),
            ...(typeof user.email==="string"&&user.email.length<=254?{email:user.email}:{})};
    }
    private async current(credential:MobileCredential,signal:AbortSignal){
        const user=await this.request("/user",signal,undefined,credential.accessToken);
        if(user.id!==credential.identity.subject||(user.is_anonymous!==undefined&&user.is_anonymous!==false)||!user.email_confirmed_at||credential.identity.issuer!==this.origin+"/auth/v1")throw Error("Cloud identity changed");
        return {user,mfa:this.mfa(user,credential.accessToken)};
    }
    async verifyCurrent(credential:MobileCredential,signal:AbortSignal){
        const {mfa}=await this.current(credential,signal);
        if(mfa.enrolled&&mfa.aal!=="aal2")throw Error("Second factor required");
    }
    async listMfa(credential:MobileCredential,signal:AbortSignal){
        const {mfa}=await this.current(credential,signal);
        if(mfa.enrolled&&mfa.aal!=="aal2")throw Error("Second factor required");
        return mfa;
    }
    private assertProof(mfa:NonNullable<MobileCredential["mfa"]>,proofId:unknown){
        if(mfa.aal!=="aal2"||!uuid(proofId)||!mfa.factors.some(f=>f.id===proofId))throw Error("Authenticator proof required");
    }
    private assertRemoval(mfa:NonNullable<MobileCredential["mfa"]>,input:MfaRemovalInput){
        this.assertProof(mfa,input.proofFactorId);
        if(mfa.factors.length<2||!uuid(input.factorId)||input.factorId===input.proofFactorId||!mfa.factors.some(f=>f.id===input.factorId))throw Error("A different verified authenticator is required");
    }
    async enrollMfa(credential:MobileCredential,signal:AbortSignal,input:MfaSetupInput={}){
        const name=input.name===undefined?"MafiKO":input.name.trim();
        if(!name||name.length>48||/[\x00-\x1f\x7f]/.test(name))throw Error("Invalid authenticator name");
        const mfa=await this.listMfa(credential,signal);
        if((mfa.total??0)>=10)throw Error("Authenticator limit reached");
        let upgrade:MobileCredential|undefined;
        if(mfa.enrolled){
            this.assertProof(mfa,input.proofFactorId);
            if(!input.proofFactorId||!input.code)throw Error("Authenticator proof required");
            upgrade=await this.verifyMfa(credential,input.proofFactorId,input.code,signal);
            const current=await this.listMfa(upgrade,signal);
            this.assertProof(current,input.proofFactorId);
            if((current.total??0)>=10)throw Error("Authenticator limit reached");
        }else if(input.proofFactorId!==undefined||input.code!==undefined)throw Error("Invalid setup");
        const result=await this.request("/factors",signal,{factor_type:"totp",issuer:"MafiKO",friendly_name:name},upgrade?.accessToken??credential.accessToken);
        const secret=(result.totp as Record<string,unknown>|undefined)?.secret;
        if(!uuid(result.id)||typeof secret!=="string"||! /^[A-Z2-7]{16,128}$/.test(secret))throw Error("Invalid setup");
        return {id:result.id,setupKey:secret,...(upgrade?{upgrade}:{})};
    }
    async removeMfa(credential:MobileCredential,input:MfaRemovalInput,signal:AbortSignal):Promise<MfaRemovalResult>{
        this.assertRemoval(await this.listMfa(credential,signal),input);
        const upgraded=await this.verifyMfa(credential,input.proofFactorId,input.code,signal);
        this.assertRemoval(await this.listMfa(upgraded,signal),input);
        signal.throwIfAborted();
        try{
            const result=await this.request("/factors/"+input.factorId,signal,undefined,upgraded.accessToken,"DELETE");
            if(result.id!==input.factorId)throw Error("Unconfirmed removal");
        }catch{return {removed:false,sessionsRevoked:false};}
        try{
            await this.request("/logout?scope=global",signal,undefined,upgraded.accessToken,"POST");
            return {removed:true,sessionsRevoked:true};
        }catch{return {removed:true,sessionsRevoked:false};}
    }
    async cancelMfa(credential:MobileCredential,id:string,signal:AbortSignal){
        const {user,mfa}=await this.current(credential,signal);
        if(mfa.enrolled&&mfa.aal!=="aal2")throw Error("Second factor required");
        if(!uuid(id)||!Array.isArray(user.factors)||!user.factors.some(f=>f.id===id&&f.status==="unverified"))throw Error("Invalid factor");
        await this.request("/factors/"+id,signal,undefined,credential.accessToken,"DELETE");
    }
    async verifyMfa(credential:MobileCredential,factorId:string,code:string,signal:AbortSignal):Promise<MobileCredential>{
        if(!uuid(factorId)||!/^\d{6}$/.test(code))throw Error("Invalid code");
        const path="/factors/"+factorId,challenge=await this.request(path+"/challenge",signal,{},credential.accessToken);
        if(!uuid(challenge.id))throw Error("Invalid challenge");
        const started=this.now(),tokens=await this.request(path+"/verify",signal,{challenge_id:challenge.id,code},credential.accessToken);
        const result=await this.verified(tokens,started,signal);
        if(result.identity.subject!==credential.identity.subject||result.identity.issuer!==credential.identity.issuer||result.mfa?.aal!=="aal2"||!result.mfa.factors.some(f=>f.id===factorId))throw Error("Second factor not verified");
        return result;
    }
}
