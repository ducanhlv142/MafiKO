import {randomBytes,createHash,timingSafeEqual} from "node:crypto";

export const COOKIE="mafiko_runtime_session";
export const SESSION_IDLE_MS=15*60*1000;
export const SESSION_ABSOLUTE_MS=8*60*60*1000;
const token=()=>randomBytes(32).toString("base64url");
const valid=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{43}$/.test(value);
const digest=value=>createHash("sha256").update(value).digest();
const key=value=>digest(value).toString("hex");
export class SessionError extends Error {
    constructor(code){super(code);this.code=code;}
}
export function readSessionCookie(header){
    if(typeof header!=="string")return undefined;
    const matches=header.split(";").map(part=>part.trim()).filter(part=>part.startsWith(COOKIE+"="));
    if(matches.length!==1)return undefined;
    const value=matches[0].slice(COOKIE.length+1);
    return valid(value)?value:undefined;
}
// Loopback HTTP: deliberately omit Secure (not portable on 127.0.0.1 HTTP).
// No Domain attribute; never share across hostnames. Session ID is not exposed to JS.
export function sessionCookie(value){
    return COOKIE+"="+(value??"")+"; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age="+(value?SESSION_ABSOLUTE_MS/1000:0);
}
export function createSessionStore({now=Date.now,maxSessions=64,idleMs=SESSION_IDLE_MS,absoluteMs=SESSION_ABSOLUTE_MS}={}){
    const sessions=new Map();
    const expired=(session,time)=>time>=session.expiresAt||time>=session.lastUsedAt+idleMs;
    function prune(time){for(const [id,session] of sessions)if(expired(session,time))sessions.delete(id);}
    function locate(value){
        if(!valid(value))return undefined;
        const time=now(),id=key(value),session=sessions.get(id);
        if(!session)return undefined;
        if(expired(session,time)){sessions.delete(id);return undefined;}
        return session;
    }
    function view(session){
        return {active:true,kind:"local-capability",scopes:[...session.scopes],expiresAt:session.expiresAt,idleExpiresAt:Math.min(session.expiresAt,session.lastUsedAt+idleMs),csrf:session.csrf};
    }
    return Object.freeze({
        open(previous){
            const time=now();prune(time);
            if(valid(previous))sessions.delete(key(previous));
            if(sessions.size>=maxSessions)throw new SessionError("SESSION_LIMIT");
            const id=token(),session={scopes:Object.freeze(["runtime:diagnostic"]),csrf:token(),expiresAt:time+absoluteMs,lastUsedAt:time};
            sessions.set(key(id),session);
            return {id,session:view(session)};
        },
        status(value){const session=locate(value);return session?view(session):{active:false};},
        authorize(value,csrf,scope){
            const session=locate(value);
            if(!session)throw new SessionError("SESSION_REQUIRED");
            if(!valid(csrf)||!timingSafeEqual(digest(csrf),digest(session.csrf)))throw new SessionError("CSRF_INVALID");
            if(!session.scopes.includes(scope))throw new SessionError("SCOPE_DENIED");
            session.lastUsedAt=now();
            return view(session);
        },
        close(value,csrf){
            const session=locate(value);
            if(!session)throw new SessionError("SESSION_REQUIRED");
            if(!valid(csrf)||!timingSafeEqual(digest(csrf),digest(session.csrf)))throw new SessionError("CSRF_INVALID");
            sessions.delete(key(value));
        }
    });
}
