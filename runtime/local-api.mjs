import {createHash} from "node:crypto";
import {MAX_SYNC_ENVELOPE} from "./accounts/cloud-sync.mjs";
import {MAX_LEDGER_BYTES} from "./finance/ledger-store.mjs";
import {flowCookie,setFlowCookie} from "./accounts/cloud-auth.mjs";
import {AccountError,accountCookie,setAccountCookie} from "./accounts/account-service.mjs";
import {SessionError,readSessionCookie,sessionCookie} from "./sessions.mjs";
import {API_VERSION,listProviders,probeProvider,ProviderUnavailable} from "./providers.mjs";
const MAX_BODY=1024;
class ApiError extends Error{
    constructor(status,code){super(code);this.status=status;this.code=code;}
}
function reply(res,status,body,head=false){
    const bytes=Buffer.from(JSON.stringify(body));
    res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Content-Length":bytes.length});
    res.end(head?undefined:bytes);
}
function rejectRequest(req,status,code){req.resume();throw new ApiError(status,code);}
async function body(req,max=MAX_BODY){
    if(req.headers["content-type"]?.toLowerCase().trim()!=="application/json")rejectRequest(req,415,"UNSUPPORTED_MEDIA_TYPE");
    if(req.headers["content-encoding"]!==undefined)rejectRequest(req,415,"UNSUPPORTED_ENCODING");
    const length=req.headers["content-length"];
    if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>max))rejectRequest(req,413,"BODY_TOO_LARGE");
    // Require a known bounded length. No chunked uploads or unbounded stream buffering.
    if(length===undefined||req.headers["transfer-encoding"]!==undefined)rejectRequest(req,411,"LENGTH_REQUIRED");
    let size=0;const parts=[];
    for await(const chunk of req){
        size+=chunk.length;if(size>max)throw new ApiError(413,"BODY_TOO_LARGE");
        parts.push(chunk);
    }
    if(size!==Number(length))throw new ApiError(400,"INVALID_BODY");
    try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)));}
    catch{throw new ApiError(400,"INVALID_JSON");}
}
export async function handleLocalApi(req,res,url,canonical,sessions,ai,accounts,cloud,ledgers,captcha){
    try{
        if(req.socket.remoteAddress!=="127.0.0.1"&&req.socket.remoteAddress!=="::ffff:127.0.0.1")rejectRequest(req,403,"LOOPBACK_REQUIRED");
        if(req.headers["x-mafiko-client"]!=="1"||req.headers["sec-fetch-site"]&&req.headers["sec-fetch-site"]!=="same-origin")rejectRequest(req,403,"CLIENT_REQUIRED");
        if(url.search)rejectRequest(req,400,"QUERY_NOT_ALLOWED");
        const method=req.method,path=url.pathname,head=method==="HEAD";
        if(path==="/api/v1/health"||path==="/api/v1/providers"){
            if(method!=="GET"&&!head){res.setHeader("Allow","GET, HEAD");rejectRequest(req,405,"METHOD_NOT_ALLOWED");}
            if(req.headers["transfer-encoding"]||Number(req.headers["content-length"]??0)!==0)rejectRequest(req,400,"BODY_NOT_ALLOWED");
            return reply(res,200,path.endsWith("/health")?{apiVersion:API_VERSION,service:"mafiko-local",state:"ready",ledgerLocation:"browser",externalAiEnabled:false}:{apiVersion:API_VERSION,providers:listProviders()},head);
        }
        if(path.startsWith("/api/v1/account/")){
            if(!accounts)rejectRequest(req,404,"ACCOUNT_DISABLED");
            const id=accountCookie(req.headers.cookie);
            if(path==="/api/v1/account/status"){
                if(method!=="GET")rejectRequest(req,405,"METHOD_NOT_ALLOWED");
                if(req.headers["transfer-encoding"]||Number(req.headers["content-length"]??0)!==0)rejectRequest(req,400,"BODY_NOT_ALLOWED");
                return reply(res,200,{apiVersion:API_VERSION,session:accounts.status(id),ledgerMode:"browser-independent-of-account",providers:{local:true,google:!!cloud,email:!!cloud},captcha:captcha?.status()??{required:false,providerEmail:false}});
            }
            if(method!=="POST"||req.headers.origin!=="http://"+canonical)rejectRequest(req,403,"ORIGIN_REQUIRED");
            if(path.startsWith("/api/v1/account/ledger/")||path.startsWith("/api/v1/account/assistant/")||path.startsWith("/api/v1/account/automation/")){
                if(accounts.status(id).active&&accounts.status(id).user.provider!=="local")
                    await accounts.verifyCloudAccount(id,req.headers["x-mafiko-account-csrf"],cloud);
            }
            if(path==="/api/v1/account/automation/alerts"){
                if(!ledgers)rejectRequest(req,404,"LEDGER_DISABLED");
                const authorize=()=>accounts.requireOwner(id,req.headers["x-mafiko-account-csrf"]);
                authorize();
                const input=await body(req,1024);
                const {isISODate}=await import("../dist-web/domain/finance/validation.js");
                if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==1||!isISODate(input.asOf))throw new ApiError(400,"INVALID_INPUT");
                const ledger=await ledgers.read(authorize,true);
                if(!ledger.initialized)throw new AccountError(404,"LEDGER_NOT_INITIALIZED");
                const {deriveFinancialAlerts}=await import("../dist-web/application/queries/financial-alerts.js");
                const report=deriveFinancialAlerts(ledger.backup,input.asOf);
                authorize();
                return reply(res,200,{apiVersion:API_VERSION,revision:ledger.revision,report});
            }
            if(path.startsWith("/api/v1/account/assistant/")){
                if(!ledgers)rejectRequest(req,404,"LEDGER_DISABLED");
                const authorize=()=>accounts.requireOwner(id,req.headers["x-mafiko-account-csrf"]);
                authorize();
                const input=await body(req,2048);
                if(!input||typeof input!=="object"||Array.isArray(input)||!["overview","spending","planning"].includes(input.topic)||!["vi","en"].includes(input.language)||typeof input.month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month))throw new ApiError(400,"INVALID_INPUT");
                const keys=Object.keys(input);
                const sending=path==="/api/v1/account/assistant/ask";
                const allowed=sending?["topic","language","month","revision","digest","promptHash","model","confirm"]:["topic","language","month"];
                if(keys.length!==allowed.length||!allowed.every(k=>Object.hasOwn(input,k))||(!sending&&path!=="/api/v1/account/assistant/preview"))throw new ApiError(400,"INVALID_INPUT");
                const runtimeId=readSessionCookie(req.headers.cookie);
                const runtimeAuthorize=()=>sessions.authorize(runtimeId,req.headers["x-mafiko-csrf"],"runtime:diagnostic");
                if(sending){if(!ai)rejectRequest(req,404,"AI_DISABLED");runtimeAuthorize();if(input.confirm!==true||typeof input.model!=="string")throw new ApiError(400,"INVALID_INPUT");}
                const ledger=await ledgers.read(authorize,true);
                if(!ledger.initialized)throw new AccountError(404,"LEDGER_NOT_INITIALIZED");
                const {createAssistantPrompt}=await import("../dist-web/application/queries/ai-context.js");
                const prompt=createAssistantPrompt(ledger.backup,input.topic,input.language,input.month);
                const promptHash=createHash("sha256").update(prompt).digest("hex");
                authorize();
                if(!sending)return reply(res,200,{apiVersion:API_VERSION,preview:{prompt,promptHash,revision:ledger.revision,digest:ledger.digest}});
                if(input.revision!==ledger.revision||input.digest!==ledger.digest||input.promptHash!==promptHash)throw new AccountError(409,"LEDGER_CONFLICT");
                runtimeAuthorize();authorize();
                let result;try{result=await ai.ask(runtimeId,input.model,prompt);}catch{throw new ApiError(400,"AI_REQUEST_FAILED");}
                authorize();runtimeAuthorize();
                return reply(res,200,{apiVersion:API_VERSION,...result});
            }
            // Finance remains under the account cookie path. Owner is always resolved on the server.
            if(path.startsWith("/api/v1/account/ledger/")){
                if(!ledgers)rejectRequest(req,404,"LEDGER_DISABLED");
                const authorize=()=>accounts.requireOwner(id,req.headers["x-mafiko-account-csrf"]);
                authorize();
                const input=await body(req,["/api/v1/account/ledger/initialize","/api/v1/account/ledger/restore"].includes(path)?MAX_LEDGER_BYTES+1024:path==="/api/v1/account/ledger/command"?16384:1024);
                if(!input||typeof input!=="object"||Array.isArray(input))throw new ApiError(400,"INVALID_INPUT");
                const acceptKey=key=>accounts.setVaultKey(id,req.headers["x-mafiko-account-csrf"],key);
                if(path==="/api/v1/account/ledger/vault/status"&&Object.keys(input).length===0)
                    return reply(res,200,{apiVersion:API_VERSION,vault:await ledgers.vaultStatus(authorize)});
                if(path==="/api/v1/account/ledger/vault/enable"&&Object.keys(input).length===4&&input.confirm===true&&typeof input.passphrase==="string"&&Number.isSafeInteger(input.expectedRevision)&&input.expectedRevision>=1&&typeof input.expectedDigest==="string"&&/^[a-f0-9]{64}$/.test(input.expectedDigest))
                    return reply(res,200,{apiVersion:API_VERSION,vault:await ledgers.enableVault(authorize,acceptKey,input.passphrase,input.expectedRevision,input.expectedDigest)});
                if(path==="/api/v1/account/ledger/vault/unlock"&&Object.keys(input).length===1&&typeof input.passphrase==="string")
                    return reply(res,200,{apiVersion:API_VERSION,vault:await ledgers.unlockVault(authorize,acceptKey,input.passphrase)});
                if(path==="/api/v1/account/ledger/status"&&Object.keys(input).length===0)
                    return reply(res,200,{apiVersion:API_VERSION,ledger:await ledgers.read(authorize,false)});
                if(path==="/api/v1/account/ledger/read"&&Object.keys(input).length===0)
                    return reply(res,200,{apiVersion:API_VERSION,ledger:await ledgers.read(authorize,true)});
                if(path==="/api/v1/account/ledger/checkpoint"&&Object.keys(input).length===0)
                    return reply(res,200,{apiVersion:API_VERSION,ledger:await ledgers.checkpoint(authorize)});
                if(path==="/api/v1/account/ledger/restore"&&Object.keys(input).length===4&&input.confirm===true&&Number.isSafeInteger(input.expectedRevision)&&typeof input.expectedDigest==="string"&&input.backup&&typeof input.backup==="object")
                    return reply(res,200,{apiVersion:API_VERSION,ledger:await ledgers.restore(authorize,input.expectedRevision,input.expectedDigest,input.backup)});
                if(path==="/api/v1/account/ledger/command"&&Object.keys(input).length===3&&input.confirm===true&&Number.isSafeInteger(input.expectedRevision)&&input.command&&typeof input.command==="object")
                    return reply(res,200,{apiVersion:API_VERSION,ledger:await ledgers.command(authorize,input.expectedRevision,input.command)});
                if(path==="/api/v1/account/ledger/initialize"&&Object.keys(input).length===2&&input.confirm===true&&input.backup&&typeof input.backup==="object")
                    return reply(res,201,{apiVersion:API_VERSION,ledger:await ledgers.initialize(authorize,input.backup)});
                rejectRequest(req,400,"INVALID_INPUT");
            }
            if(path.startsWith("/api/v1/account/cloud/sync/")){
                if(!cloud||!ledgers)rejectRequest(req,404,"CLOUD_DISABLED");
                const csrf=req.headers["x-mafiko-account-csrf"];
                const authorize=()=>accounts.requireOwner(id,csrf);
                authorize();
                const input=await body(req,path.endsWith("/write")?MAX_SYNC_ENVELOPE+4096:1024);
                if(!input||typeof input!=="object"||Array.isArray(input))throw new ApiError(400,"INVALID_INPUT");
                if(path==="/api/v1/account/cloud/sync/base"&&Object.keys(input).length===0)
                    return reply(res,200,{apiVersion:API_VERSION,cloud:await accounts.withCloudAccess(id,csrf,async a=>{await cloud.verifyCurrent(a);const b=await ledgers.syncBase(authorize);a.assertCurrent();return b;})});
                if(path==="/api/v1/account/cloud/sync/save-base"&&Object.keys(input).length===4&&Number.isSafeInteger(input.localRevision)&&typeof input.localDigest==="string"&&Number.isSafeInteger(input.cloudRevision)&&typeof input.cloudDigest==="string"){
                    const base=await accounts.withCloudAccess(id,csrf,async a=>{
                        const remote=await cloud.sync.read(a);a.assertCurrent();
                        if(!remote.initialized||remote.revision!==input.cloudRevision||remote.digest!==input.cloudDigest)throw new AccountError(409,"LEDGER_CONFLICT");
                        return ledgers.saveSyncBase(authorize,input.localRevision,input.localDigest,remote);
                    });
                    return reply(res,200,{apiVersion:API_VERSION,base});
                }
                if(path==="/api/v1/account/cloud/sync/read"&&Object.keys(input).length===0)
                    return reply(res,200,{apiVersion:API_VERSION,cloud:await accounts.withCloudAccess(id,csrf,a=>cloud.sync.read(a))});
                if(path==="/api/v1/account/cloud/sync/write"&&Object.keys(input).length===6&&["expectedRevision","expectedDigest","localRevision","localDigest","envelope","confirm"].every(k=>Object.hasOwn(input,k)))
                    return reply(res,200,{apiVersion:API_VERSION,cloud:await accounts.withCloudAccess(id,csrf,a=>cloud.sync.write(a,input,()=>ledgers.read(authorize,false)))});
                rejectRequest(req,400,"INVALID_INPUT");
            }
            const captchaAction={
                "/api/v1/account/login":"login","/api/v1/account/register":"register",
                "/api/v1/account/cloud/google":"google","/api/v1/account/cloud/email/send":"email_send",
                "/api/v1/account/cloud/email/verify":"email_verify"
            }[path];
            const input=await body(req,captcha&&captchaAction?8192:2048);
            if(!input||typeof input!=="object"||Array.isArray(input))throw new ApiError(400,"INVALID_INPUT");
            let providerCaptchaToken;
            // Raw tokens are accepted only on the exact configured authentication routes.
            if(captcha&&captchaAction){
                const token=input.captchaToken,providerToken=input.providerCaptchaToken;
                delete input.captchaToken;delete input.providerCaptchaToken;
                if(providerToken!==undefined&&captchaAction!=="email_send")throw new ApiError(400,"INVALID_INPUT");
                const keys=Object.keys(input),valid=captchaAction==="google"?keys.length===0:
                    captchaAction==="email_send"?keys.length===1&&typeof input.email==="string":
                    captchaAction==="email_verify"?keys.length===2&&typeof input.email==="string"&&typeof input.code==="string":
                    (keys.length===2||captchaAction==="login"&&keys.length===3&&typeof input.code==="string")&&typeof input.handle==="string"&&typeof input.password==="string";
                if(!valid)throw new ApiError(400,"INVALID_INPUT");
                if(path.startsWith("/api/v1/account/cloud/")&&(!cloud||accounts.status(id).active))throw new ApiError(cloud?409:404,cloud?"SIGN_OUT_FIRST":"CLOUD_DISABLED");
                await captcha.verify(token,captchaAction);
                if(captchaAction==="email_send")providerCaptchaToken=captcha.providerToken(providerToken,token);
            }
            if(path.startsWith("/api/v1/account/cloud/")){
                if(!cloud)rejectRequest(req,404,"CLOUD_DISABLED");
                if(path==="/api/v1/account/cloud/probe"&&Object.keys(input).length===0){
                    const storage=await accounts.withCloudAccess(id,req.headers["x-mafiko-account-csrf"],access=>cloud.probe(access));
                    return reply(res,200,{apiVersion:API_VERSION,session:accounts.status(id),storage});
                }
                const csrf=req.headers["x-mafiko-account-csrf"];
                if(path==="/api/v1/account/cloud/mfa/start"&&(Object.keys(input).length===0||Object.keys(input).length===1&&typeof input.name==="string"||Object.keys(input).length===3&&typeof input.name==="string"&&typeof input.proofFactorId==="string"&&typeof input.code==="string")){
                    const result=await accounts.cloudMfaStart(id,csrf,cloud,input);
                    if(result.id)res.setHeader("Set-Cookie",setAccountCookie(result.id));
                    return reply(res,200,{apiVersion:API_VERSION,session:result.session,enrollment:result.enrollment});
                }
                if(path==="/api/v1/account/cloud/mfa/devices"&&Object.keys(input).length===0)
                    return reply(res,200,{apiVersion:API_VERSION,session:await accounts.cloudMfaDevices(id,csrf,cloud)});
                if(path==="/api/v1/account/cloud/mfa/remove"&&Object.keys(input).length===3&&typeof input.factorId==="string"&&typeof input.proofFactorId==="string"&&typeof input.code==="string"){
                    const result=await accounts.cloudMfaRemove(id,csrf,input,cloud);
                    res.setHeader("Set-Cookie",setAccountCookie());
                    return reply(res,200,{apiVersion:API_VERSION,...result});
                }
                if(path==="/api/v1/account/cloud/mfa/cancel"&&Object.keys(input).length===0)
                    return reply(res,200,{apiVersion:API_VERSION,session:await accounts.cloudMfaCancel(id,csrf,cloud)});
                if(path==="/api/v1/account/cloud/mfa/confirm"&&Object.keys(input).length===2&&typeof input.factorId==="string"&&typeof input.code==="string"){
                    const result=await accounts.cloudMfaConfirm(id,csrf,input,cloud);
                    res.setHeader("Set-Cookie",setAccountCookie(result.id));
                    return reply(res,200,{apiVersion:API_VERSION,session:result.session});
                }
                if(accounts.status(id).active||accounts.status(id).mfaRequired)rejectRequest(req,409,"SIGN_OUT_FIRST");
                if(path==="/api/v1/account/cloud/google/complete"&&Object.keys(input).length===1&&typeof input.receipt==="string"){
                    const verified=cloud.completeGoogle(flowCookie(req.headers.cookie),input.receipt,canonical);
                    const created=accounts.acceptVerified(verified,id);
                    res.setHeader("Set-Cookie",[setAccountCookie(created.id),setFlowCookie()]);
                    return reply(res,200,{apiVersion:API_VERSION,session:created.session});
                }
                if(path==="/api/v1/account/cloud/google"&&Object.keys(input).length===0){
                    const attempt=cloud.startGoogle(canonical,flowCookie(req.headers.cookie));
                    res.setHeader("Set-Cookie",setFlowCookie(attempt.id));
                    return reply(res,200,{apiVersion:API_VERSION,session:{active:false},authorizationUrl:attempt.url});
                }
                if(path==="/api/v1/account/cloud/email/send"&&Object.keys(input).length===1&&typeof input.email==="string"){
                    await cloud.sendEmail(input.email,providerCaptchaToken);
                    return reply(res,200,{apiVersion:API_VERSION,session:{active:false}});
                }
                if(path==="/api/v1/account/cloud/email/verify"&&Object.keys(input).length===2&&typeof input.email==="string"&&typeof input.code==="string"){
                    // A newly initiated email verification supersedes an OAuth
                    // attempt even when the provider exchange is still running.
                    cloud.cancel(flowCookie(req.headers.cookie));
                    const created=accounts.acceptVerified(await cloud.verifyEmail(input.email,input.code),id);
                    res.setHeader("Set-Cookie",[setAccountCookie(created.id),setFlowCookie()]);
                    return reply(res,200,{apiVersion:API_VERSION,session:created.session});
                }
                rejectRequest(req,400,"INVALID_INPUT");
            }
            const accountCsrf=req.headers["x-mafiko-account-csrf"];
            if(path==="/api/v1/account/sessions"&&Object.keys(input).length===0)
                return reply(res,200,{apiVersion:API_VERSION,session:accounts.status(id),sessions:accounts.listSessions(id,accountCsrf)});
            if(path==="/api/v1/account/revoke-others"&&Object.keys(input).length===0)
                return reply(res,200,{apiVersion:API_VERSION,session:accounts.revokeOthers(id,accountCsrf)});
            if(path==="/api/v1/account/revoke-session"&&Object.keys(input).length===1&&typeof input.ref==="string")
                return reply(res,200,{apiVersion:API_VERSION,session:accounts.revokeSession(id,accountCsrf,input.ref)});
            if(path==="/api/v1/account/mfa/start"&&Object.keys(input).length===1&&typeof input.password==="string"){
                const result=await accounts.startMfa(id,accountCsrf,input);
                return reply(res,200,{apiVersion:API_VERSION,...result});
            }
            if(path==="/api/v1/account/mfa/confirm"&&Object.keys(input).length===2&&typeof input.enrollmentId==="string"&&typeof input.code==="string"){
                const result=await accounts.confirmMfa(id,accountCsrf,input);
                res.setHeader("Set-Cookie",setAccountCookie(result.id));
                return reply(res,200,{apiVersion:API_VERSION,session:result.session,recoveryCodes:result.recoveryCodes});
            }
            if(path==="/api/v1/account/mfa/cancel"&&Object.keys(input).length===0)
                return reply(res,200,{apiVersion:API_VERSION,session:accounts.cancelMfa(id,accountCsrf)});
            if(path==="/api/v1/account/mfa/disable"&&Object.keys(input).length===2&&typeof input.password==="string"&&typeof input.code==="string"){
                const session=await accounts.disableMfa(id,accountCsrf,input);
                res.setHeader("Set-Cookie",setAccountCookie());
                return reply(res,200,{apiVersion:API_VERSION,session});
            }
            if(path==="/api/v1/account/change-password"&&(Object.keys(input).length===2||Object.keys(input).length===3&&typeof input.code==="string")&&typeof input.currentPassword==="string"&&typeof input.newPassword==="string"){
                const session=await accounts.changePassword(id,accountCsrf,input);
                res.setHeader("Set-Cookie",setAccountCookie());
                return reply(res,200,{apiVersion:API_VERSION,session});
            }
            if(path==="/api/v1/account/logout"&&Object.keys(input).length===0){
                accounts.logout(id,req.headers["x-mafiko-account-csrf"]);
                const pendingFlow=flowCookie(req.headers.cookie);cloud?.cancel(pendingFlow);
                res.setHeader("Set-Cookie",cloud&&pendingFlow?[setAccountCookie(),setFlowCookie()]:setAccountCookie());
                return reply(res,200,{apiVersion:API_VERSION,session:{active:false}});
            }
            if((path==="/api/v1/account/register"||path==="/api/v1/account/login")&&(Object.keys(input).length===2||path.endsWith("/login")&&Object.keys(input).length===3&&typeof input.code==="string")&&typeof input.handle==="string"&&typeof input.password==="string"){
                cloud?.cancel(flowCookie(req.headers.cookie));
                const created=path.endsWith("/register")?await accounts.register(input,id):await accounts.login(input,id);
                res.setHeader("Set-Cookie",cloud?[setAccountCookie(created.id),setFlowCookie()]:setAccountCookie(created.id));
                return reply(res,path.endsWith("/register")?201:200,{apiVersion:API_VERSION,session:created.session});
            }
            rejectRequest(req,400,"INVALID_INPUT");
        }
        if(path.startsWith("/api/v1/ai/")){
            if(!ai)rejectRequest(req,404,"AI_DISABLED");
            const id=readSessionCookie(req.headers.cookie);
            if(path==="/api/v1/ai/status"&&method==="GET")return reply(res,200,{apiVersion:API_VERSION,...await ai.status(id)});
            if(method!=="POST"||req.headers.origin!=="http://"+canonical)rejectRequest(req,403,"ORIGIN_REQUIRED");
            sessions.authorize(id,req.headers["x-mafiko-csrf"],"runtime:diagnostic");
            const input=await body(req,path.endsWith("/ask")?49152:1024);
            if(!input||typeof input!=="object"||Array.isArray(input))throw new ApiError(400,"INVALID_INPUT");
            let result;
            try{
                if(path==="/api/v1/ai/start"&&Object.keys(input).length===1&&typeof input.registration==="string")result=await ai.start(id,input.registration);
                else if(path==="/api/v1/ai/ask"&&Object.keys(input).length===3&&input.confirm===true)result=await ai.ask(id,input.model,input.prompt);
                else if(path==="/api/v1/ai/disconnect"&&Object.keys(input).length===0)result=await ai.disconnect(id);
                else throw Error("INVALID_INPUT");
            }catch{throw new ApiError(400,"AI_REQUEST_FAILED");}
            return reply(res,200,{apiVersion:API_VERSION,...result});
        }
        if(path==="/api/v1/session"||path==="/api/v1/session/open"||path==="/api/v1/session/close"||path==="/api/v1/session/probe"){
            const id=readSessionCookie(req.headers.cookie);
            if(path==="/api/v1/session"){
                if(method!=="GET"){res.setHeader("Allow","GET");rejectRequest(req,405,"METHOD_NOT_ALLOWED");}
                if(req.headers["transfer-encoding"]||Number(req.headers["content-length"]??0)!==0)rejectRequest(req,400,"BODY_NOT_ALLOWED");
                return reply(res,200,{apiVersion:API_VERSION,session:sessions.status(id)});
            }
            if(method!=="POST"){res.setHeader("Allow","POST");rejectRequest(req,405,"METHOD_NOT_ALLOWED");}
            if(req.headers.origin!=="http://"+canonical)rejectRequest(req,403,"ORIGIN_REQUIRED");
            const input=await body(req);
            if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==0)throw new ApiError(400,"INVALID_INPUT");
            if(path.endsWith("/open")){
                // Never allow arbitrary scopes, identities or provider credentials at open.
                await ai?.disconnect(id);
                const opened=sessions.open(id);
                res.setHeader("Set-Cookie",sessionCookie(opened.id));
                return reply(res,201,{apiVersion:API_VERSION,session:opened.session});
            }
            const csrf=req.headers["x-mafiko-csrf"];
            if(path.endsWith("/close")){
                sessions.close(id,csrf);await ai?.disconnect(id);res.setHeader("Set-Cookie",sessionCookie());
                return reply(res,200,{apiVersion:API_VERSION,session:{active:false}});
            }
            const session=sessions.authorize(id,csrf,"runtime:diagnostic");
            const result=await probeProvider("local-runtime");
            return reply(res,200,{apiVersion:API_VERSION,result,session});
        }
        if(path==="/api/v1/providers/probe"){
            if(method!=="POST"){res.setHeader("Allow","POST");rejectRequest(req,405,"METHOD_NOT_ALLOWED");}
            if(req.headers.origin!=="http://"+canonical)rejectRequest(req,403,"ORIGIN_REQUIRED");
            const input=await body(req);
            if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==1||typeof input.provider!=="string"||input.provider.length>64)throw new ApiError(400,"INVALID_INPUT");
            const result=await probeProvider(input.provider);
            return reply(res,200,{apiVersion:API_VERSION,result});
        }
        rejectRequest(req,404,"NOT_FOUND");
    }catch(error){
        if(res.destroyed||res.writableEnded)return;
        if(error instanceof AccountError)return reply(res,error.status,{apiVersion:API_VERSION,error:error.code},req.method==="HEAD");
        if(error instanceof SessionError)return reply(res,error.code==="SESSION_REQUIRED"?401:error.code==="SESSION_LIMIT"?429:403,{apiVersion:API_VERSION,error:error.code},req.method==="HEAD");
        if(error instanceof ProviderUnavailable)return reply(res,error.code==="UNKNOWN_PROVIDER"?404:503,{apiVersion:API_VERSION,error:error.code},req.method==="HEAD");
        if(error instanceof ApiError)return reply(res,error.status,{apiVersion:API_VERSION,error:error.code},req.method==="HEAD");
        reply(res,500,{apiVersion:API_VERSION,error:"INTERNAL_ERROR"},req.method==="HEAD");
    }
}
