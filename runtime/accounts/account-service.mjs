import {randomBytes,createHash,timingSafeEqual} from "node:crypto";
import {homedir} from "node:os";
import {join} from "node:path";
import {openIdentityStore,AccountError} from "./identity-store.mjs";
export {AccountError};
const COOKIE="mafiko_account_session",LIFETIME=8*60*60*1000;
const token=()=>randomBytes(32).toString("base64url");
const valid=v=>typeof v==="string"&&/^[a-zA-Z0-9_-]{43}$/.test(v);
const hash=v=>createHash("sha256").update(v).digest("hex");
const ownerKey=user=>JSON.stringify([user.issuer??"mafiko:local",user.id]);
const IDLE=30*60*1000;
export function accountCookie(header){
    const values=typeof header==="string"?header.split(";").map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+"=")):[];
    const value=values.length===1?values[0].slice(COOKIE.length+1):undefined;
    return valid(value)?value:undefined;
}
export function setAccountCookie(value){
    return COOKIE+"="+(value??"")+"; Path=/api/v1/account; HttpOnly; SameSite=Strict; Max-Age="+(value?LIFETIME/1000:0);
}
export function createAccountService({dir=join(homedir(),".mafiko","accounts"),now=Date.now}={}){
    let store,identityDb,closed=false,inFlight=0,attempts=[];
    const sessions=new Map(),mfaOwners=new Set();
    function clearEnrollment(s){s.mfaPending?.secret.fill(0);delete s.mfaPending;s.mfaEpoch=(s.mfaEpoch??0)+1;}
    function drop(key){const s=sessions.get(key);if(s){sessions.delete(key);clearEnrollment(s);s.vaultKey?.fill(0);delete s.vaultKey;s.cloud?.controller.abort();if(s.cloud)s.cloud.accessToken=undefined;}}
    const prune=()=>{const time=now();for(const [id,s] of sessions)if(s.expiresAt<=time||s.lastUsedAt+IDLE<=time||s.user.provider==="local"&&identityDb?.credentialStamp(s.user.id)!==s.credentialStamp)drop(id);};
    const sweep=setInterval(()=>{const time=now();for(const [key,s] of sessions){if(s.expiresAt<=time||s.lastUsedAt+IDLE<=time)drop(key);else if(s.mfaPending?.expiresAt<=time)clearEnrollment(s);}},5000);sweep.unref();
    const get=id=>{
        prune();if(!valid(id))return undefined;
        const key=hash(id),session=sessions.get(key);
        if(session?.user.provider==="local"&&identityDb?.credentialStamp(session.user.id)!==session.credentialStamp){drop(key);return undefined;}
        return session;
    };
    const view=s=>s?.cloud?.pending?{active:false,mfaRequired:true,csrf:s.csrf,factors:s.cloud.mfa.factors,expiresAt:s.expiresAt}:s?{active:true,user:{...s.user},csrf:s.csrf,expiresAt:s.expiresAt,...(s.cloud?.mfa?{factors:s.cloud.mfa.factors,mfaSetupPending:!!s.cloud.enrollment}:{}),idleExpiresAt:Math.min(s.expiresAt,s.lastUsedAt+IDLE)}:{active:false};
    function create(user,previous,lifetime=LIFETIME,accessToken,mfa){
        prune();
        if(valid(previous))drop(hash(previous));
        if(sessions.size>=64)throw new AccountError(429,"SESSION_LIMIT");
        const {credentialStamp,...profile}=user;
        const id=token(),s={user:profile,credentialStamp,csrf:token(),expiresAt:now()+lifetime,lastUsedAt:now(),sessionRef:randomBytes(16).toString("hex")};
        if(accessToken!==undefined)s.cloud={accessToken,controller:new AbortController(),busy:false,mfa,pending:mfa?.enrolled&&mfa.aal!=="aal2"};
        if(s.cloud?.pending)s.expiresAt=Math.min(s.expiresAt,now()+300000);
        sessions.set(hash(id),s);return {id,session:view(s)};
    }
    async function limited(fn){
        if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");
        const time=now();attempts=attempts.filter(t=>t>time-60000);
        if(attempts.length>=20||inFlight>=2)throw new AccountError(429,"TRY_LATER");
        attempts.push(time);inFlight++;
        try{
            if(!store)store=openIdentityStore(dir,{now}).then(db=>{identityDb=db;return db;}).catch(error=>{store=undefined;throw error;});
            return await fn(await store);
        }finally{inFlight--;}
    }
    async function authenticate(operation,input,previous){
        return limited(async identity=>{
            const user=await identity[operation](input.handle,input.password,input.code);
            if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");
            if(identity.credentialStamp(user.id)!==user.credentialStamp)throw new AccountError(401,"LOGIN_FAILED");
            return create(user,previous);
        });
    }
    function authorize(id,csrf,allowPending=false){
        const session=get(id);
        if(!session)throw new AccountError(401,"ACCOUNT_REQUIRED");
        if(!valid(csrf)||!timingSafeEqual(Buffer.from(csrf),Buffer.from(session.csrf)))throw new AccountError(403,"CSRF_INVALID");
        if(session.cloud?.pending&&!allowPending)throw new AccountError(403,"CLOUD_MFA_REQUIRED");
        session.lastUsedAt=now();return session;
    }
    function localSession(id,csrf){
        const s=authorize(id,csrf);
        if(s.user.provider!=="local")throw new AccountError(403,"PROVIDER_MANAGED");
        return s;
    }
    function assertCurrent(id,session){
        if(closed||get(id)!==session)throw new AccountError(401,"ACCOUNT_REQUIRED");
    }
    function revokeOwner(user,except){
        for(const [key,s] of sessions)if(ownerKey(s.user)===ownerKey(user)&&key!==except)drop(key);
    }
    async function cloudMfaOperation(id,csrf,operation){
        const session=authorize(id,csrf,true),cloud=session.cloud;
        if(!cloud?.accessToken||!cloud.mfa)throw new AccountError(403,"CLOUD_REAUTH_REQUIRED");
        const owner=ownerKey(session.user);
        if(cloud.busy||mfaOwners.has(owner))throw new AccountError(429,"TRY_LATER");
        mfaOwners.add(owner);
        const assertCurrent=()=>{assertCurrentSession();};
        function assertCurrentSession(){if(get(id)!==session||cloud.controller.signal.aborted)throw new AccountError(401,"ACCOUNT_REQUIRED");}
        cloud.busy=true;
        try{return await operation(session,cloud,{issuer:session.user.issuer,subject:session.user.id,accessToken:cloud.accessToken,signal:cloud.controller.signal,assertCurrent});}
        finally{cloud.busy=false;mfaOwners.delete(owner);}
    }
    return {
        async verifyCloudAccount(id,csrf,provider){
            const session=authorize(id,csrf);
            if(session.cloud){
                if(!provider)throw new AccountError(403,"CLOUD_REAUTH_REQUIRED");
                await this.withCloudAccess(id,csrf,a=>provider.verifyCurrent(a));
            }
        },
        async cloudMfaStart(id,csrf,provider,input={}){
            return cloudMfaOperation(id,csrf,async(s,c,a)=>{
                if(c.pending)throw new AccountError(403,"CLOUD_MFA_REQUIRED");
                if(c.enrollment)throw new AccountError(409,"MFA_SETUP_IN_PROGRESS");
                const {id:factorId,setupKey,upgrade}=await provider.enrollMfa(a,input);a.assertCurrent();
                let current=s,sessionId;
                if(upgrade){
                    // New bearer remains server-only; rotate CSRF/cookie before
                    // attaching the enrollment to the upgraded session.
                    const created=create({...upgrade.user,mfaEnabled:true},id,upgrade.lifetime,upgrade.accessToken,upgrade.mfa);
                    current=get(created.id);sessionId=created.id;
                }
                current.cloud.enrollment={id:factorId,expiresAt:now()+300000,attempts:0};
                return {id:sessionId,session:view(current),enrollment:{id:factorId,setupKey,expiresAt:current.cloud.enrollment.expiresAt}};
            });
        },
        async cloudMfaCancel(id,csrf,provider){
            return cloudMfaOperation(id,csrf,async(s,c,a)=>{
                if(c.pending||!c.enrollment)throw new AccountError(409,"MFA_SETUP_EXPIRED");
                await provider.cancelMfa(a,c.enrollment.id);a.assertCurrent();delete c.enrollment;return view(s);
            });
        },
        async cloudMfaConfirm(id,csrf,input,provider){
            return cloudMfaOperation(id,csrf,async(s,c,a)=>{
                if(c.pending){
                    if(!c.mfa.factors.some(f=>f.id===input.factorId))throw new AccountError(400,"MFA_INVALID");
                }else{
                    const e=c.enrollment;
                    if(!e||e.id!==input.factorId||e.expiresAt<=now()||e.attempts>=5)throw new AccountError(409,"MFA_SETUP_EXPIRED");
                    e.attempts++;
                    await provider.verifyCurrent(a);
                }
                const result=await provider.verifyMfa(a,input.factorId,input.code);a.assertCurrent();
                if(c.pending)drop(hash(id));else revokeOwner(s.user);
                return create({...result.user,mfaEnabled:true},undefined,result.lifetime,result.accessToken,result.mfa);
            });
        },
        async cloudMfaDevices(id,csrf,provider){
            return cloudMfaOperation(id,csrf,async(s,c,a)=>{
                if(c.pending)throw new AccountError(403,"CLOUD_MFA_REQUIRED");
                c.mfa=await provider.verifyCurrent(a);a.assertCurrent();
                s.user.mfaEnabled=c.mfa.enrolled;
                return view(s);
            });
        },
        async cloudMfaRemove(id,csrf,input,provider){
            return cloudMfaOperation(id,csrf,async(s,c,a)=>{
                if(c.pending||c.mfa.aal!=="aal2")throw new AccountError(403,"CLOUD_MFA_REQUIRED");
                if(c.enrollment)throw new AccountError(409,"MFA_SETUP_IN_PROGRESS");
                const result=await provider.removeMfa(a,input);
                // Even if provider deletion was ambiguous, close local sessions;
                // require a fresh login to determine the actual provider state.
                revokeOwner(s.user);
                return {...result,session:{active:false}};
            });
        },
        status:id=>view(get(id)),
        // Tokens never enter a session view, browser response, backup or database.
        async withCloudAccess(id,csrf,operation){
            const session=authorize(id,csrf),cloud=session.cloud;
            if(!cloud?.accessToken||session.user.provider==="local"||!session.user.issuer)throw new AccountError(403,"CLOUD_REAUTH_REQUIRED");
            if(cloud.busy)throw new AccountError(429,"TRY_LATER");
            const assertCurrent=()=>{
                if(get(id)!==session||cloud.controller.signal.aborted)throw new AccountError(401,"ACCOUNT_REQUIRED");
            };
            cloud.busy=true;
            try{
                const result=await operation({issuer:session.user.issuer,subject:session.user.id,accessToken:cloud.accessToken,signal:cloud.controller.signal,assertCurrent});
                assertCurrent();return result;
            }catch(error){
                assertCurrent();
                if(error instanceof AccountError&&error.status===401)drop(hash(id));
                throw error;
            }finally{cloud.busy=false;}
        },
        // Future ledger APIs must derive ownership exclusively from this verified session.
        requireOwner(id,csrf){const s=authorize(id,csrf);return {issuer:s.user.issuer??"mafiko:local",subject:s.user.id,...(s.vaultKey?{vaultKey:s.vaultKey}:{})};},
        setVaultKey(id,csrf,key){const s=authorize(id,csrf);s.vaultKey?.fill(0);s.vaultKey=key;},
        listSessions(id,csrf){
            const current=authorize(id,csrf);
            return [...sessions.values()].filter(s=>ownerKey(s.user)===ownerKey(current.user)).map(s=>({ref:s.sessionRef,current:s===current,expiresAt:s.expiresAt,idleExpiresAt:Math.min(s.expiresAt,s.lastUsedAt+IDLE)}));
        },
        revokeOthers(id,csrf){const current=authorize(id,csrf);revokeOwner(current.user,hash(id));return view(current);},
        revokeSession(id,csrf,ref){
            const current=authorize(id,csrf);
            if(typeof ref!=="string"||! /^[a-f0-9]{32}$/.test(ref)||ref===current.sessionRef)throw new AccountError(400,"INVALID_SESSION");
            const target=[...sessions].find(([,s])=>s.sessionRef===ref&&ownerKey(s.user)===ownerKey(current.user));
            if(!target)throw new AccountError(404,"SESSION_NOT_FOUND");
            drop(target[0]);return view(current);
        },
        async startMfa(id,csrf,input){
            const session=localSession(id,csrf);
            return limited(async identity=>{
                assertCurrent(id,session);
                clearEnrollment(session);
                const epoch=session.mfaEpoch;
                const {setupKey,...pending}=await identity.prepareMfa(session.user.id,session.user.handle,input.password,session.credentialStamp);
                try{
                    assertCurrent(id,session);
                    if(session.mfaEpoch!==epoch)throw new AccountError(409,"MFA_SETUP_EXPIRED");
                }catch(error){pending.secret.fill(0);throw error;}
                session.mfaPending={...pending,id:token(),expiresAt:now()+300000,attempts:0};
                return {session:view(session),enrollment:{id:session.mfaPending.id,setupKey,expiresAt:session.mfaPending.expiresAt}};
            });
        },
        async confirmMfa(id,csrf,input){
            const session=localSession(id,csrf);
            return limited(async identity=>{
                assertCurrent(id,session);
                const pending=session.mfaPending;
                if(!pending||pending.expiresAt<=now()||pending.attempts>=5){clearEnrollment(session);throw new AccountError(409,"MFA_SETUP_EXPIRED");}
                if(!valid(input.enrollmentId)||pending.id!==input.enrollmentId)throw new AccountError(409,"MFA_SETUP_EXPIRED");
                pending.attempts++;
                let result;
                try{result=identity.enableMfa(session.user.id,session.user.handle,pending,input.code);}
                catch(error){if(pending.attempts>=5||error.code==="CREDENTIAL_CONFLICT")clearEnrollment(session);throw error;}
                clearEnrollment(session);
                revokeOwner(session.user);
                return {...create(result.user),recoveryCodes:result.codes};
            });
        },
        cancelMfa(id,csrf){const session=localSession(id,csrf);clearEnrollment(session);return view(session);},
        async disableMfa(id,csrf,input){
            const session=localSession(id,csrf);
            return limited(async identity=>{
                await identity.disableMfa(session.user.id,session.user.handle,input.password,input.code,session.credentialStamp,()=>assertCurrent(id,session));
                revokeOwner(session.user);
                return {active:false};
            });
        },
        async changePassword(id,csrf,input){
            const session=localSession(id,csrf);
            return limited(async identity=>{
                await identity.changePassword(session.user.id,session.user.handle,input.currentPassword,input.newPassword,input.code,session.credentialStamp,()=>assertCurrent(id,session));
                revokeOwner(session.user);
                // Password changes always require a new login, even in the initiating browser.
                return {active:false};
            });
        },
        acceptVerified(verified,previous){if(closed)throw new AccountError(503,"ACCOUNT_UNAVAILABLE");return create({...verified.user,...(verified.mfa?{mfaEnabled:verified.mfa.enrolled}:{})},previous,verified.lifetime,verified.accessToken,verified.mfa);},
        register:(input,previous)=>authenticate("register",input,previous),
        login:(input,previous)=>authenticate("login",input,previous),
        logout(id,csrf){
            authorize(id,csrf,true);drop(hash(id));
        },
        async close(){closed=true;clearInterval(sweep);for(const key of sessions.keys())drop(key);if(store){const opened=await store.catch(()=>undefined);while(inFlight)await new Promise(r=>setTimeout(r,10));opened?.close();}}
    };
}
