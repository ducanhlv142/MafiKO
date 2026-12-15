import {createServer} from "node:http";
import {randomUUID} from "node:crypto";
import {homedir} from "node:os";
import {join} from "node:path";
import {mkdir,readFile,writeFile,rename,open,unlink} from "node:fs/promises";
import {createAttempt,validateCallback,validateIdentity,requirePlan,exchangeCode,getKeys,getModels,runPlanRequest,revoke} from "./chatgpt-plan.mjs";

export function createInteractiveAi({sessions,fetcher=fetch,dir=join(homedir(),".mafiko-ai"),now=Date.now}){
    const file=join(dir,"registrations.json"),lock=join(dir,"probe.lock");
    let active,starting=false,warning=false;
    const connected=id=>sessions.status(id).active;
    async function metadata(){
        let config;
        try{config=JSON.parse(await readFile(file,"utf8"));}catch(e){if(e.code!=="ENOENT")throw Error("REGISTRY_UNAVAILABLE");config={host:"urn:uuid:"+randomUUID(),accounts:[]};}
        if(!/^urn:uuid:[0-9a-f-]{36}$/.test(config.host)||!Array.isArray(config.accounts)||config.accounts.length>64||config.accounts.some(a=>!/^oaiapp_[A-Za-z0-9_-]{1,250}$/.test(a.clientId)||!/^[a-f0-9]{64}$/.test(a.subjectHash)))throw Error("REGISTRY_INVALID");
        return config;
    }
    async function save(config){const tmp=file+"."+randomUUID();await writeFile(tmp,JSON.stringify(config),{mode:0o600,flag:"wx"});try{await rename(tmp,file);}finally{await unlink(tmp).catch(()=>{});}}
    function owned(id){return active?.owner===id?active:undefined;}
    async function stop(state){
        if(!state||state.stopping)return;
        state.stopping=true;state.phase="disconnecting";
        clearTimeout(state.timer);state.server?.close();state.server?.closeAllConnections?.();
        // Do not expose a new connection while this one's outstanding exchange is settling.
        await state.work?.catch(()=>{});
        if(state.tokens&&state.callback){if(!await revoke(fetcher,state.tokens,state.callback.clientId))warning=true;}
        state.tokens=undefined;
        await state.handle?.close().catch(()=>{});await unlink(lock).catch(()=>{});
        if(active===state)active=undefined;
    }
    async function check(){if(active&&(!connected(active.owner)||now()>=active.deadline))await stop(active);}
    const sweep=setInterval(()=>{void check().catch(()=>{});},5000);sweep.unref();
    async function status(id){
        await check();
        if(!connected(id))return {enabled:true,phase:"session-required"};
        const state=owned(id);
        if(starting&&!state)return {enabled:true,phase:"busy"};
        if(active&&!state)return {enabled:true,phase:"busy"};
        if(state)return {enabled:true,phase:state.phase,account:state.identity?.email||undefined,registration:state.callback?.clientId.slice(-8),models:state.phase==="ready"?state.models:[],authorizationUrl:state.phase==="authorizing"?state.attempt.url:undefined,revocationUnconfirmed:warning};
        const config=await metadata();
        return {enabled:true,phase:"idle",registrations:config.accounts.map(a=>({id:a.clientId,label:"Account "+a.clientId.slice(-8)})),revocationUnconfirmed:warning};
    }
    async function start(id,registrationId){
        await check();
        if(!connected(id)||active||starting)throw Error("AI_BUSY");
        starting=true;
        let handle,state;
        try{
            await mkdir(dir,{recursive:true,mode:0o700});handle=await open(lock,"wx",0o600);
            const config=await metadata();const registration=registrationId?config.accounts.find(a=>a.clientId===registrationId):undefined;
            if(registrationId&&!registration)throw Error("UNKNOWN_REGISTRATION");
            await save(config);
            if(!connected(id))throw Error("SESSION_REQUIRED");
            state={owner:id,handle,phase:"authorizing",deadline:now()+600000};active=state;
            state.server=createServer({maxHeaderSize:8192,requestTimeout:5000},(req,res)=>{
                const reply=(code,text)=>{res.writeHead(code,{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"});res.end(text);};
                if(state.stopping||state.phase!=="authorizing"||!state.attempt||req.method!=="GET"||req.headers.host!=="127.0.0.1:"+state.server.address().port||!req.url?.startsWith("/auth/callback?"))return reply(404,"Not found");
                let callback;try{const url=new URL(req.url,state.attempt.redirect);if(url.searchParams.get("state")!==state.attempt.state)return reply(400,"Invalid state");callback=validateCallback(state.attempt,url);}catch{reply(400,"Authorization declined or invalid.");state.phase="failed";void stop(state);return;}
                state.phase="verifying";state.callback=callback;reply(200,"Return to MafiKO to check the connection.");state.server.close();
                state.work=(async()=>{
                    state.tokens=await exchangeCode(fetcher,state.attempt,callback);
                    state.identity=validateIdentity(state.tokens.id_token,await getKeys(fetcher),{clientId:callback.clientId,nonce:state.attempt.nonce});
                    const existing=config.accounts.find(a=>a.clientId===callback.clientId);
                    if((registration&&registration.subjectHash!==state.identity.subjectHash)||(existing&&existing.subjectHash!==state.identity.subjectHash))throw Error("ACCOUNT_MISMATCH");
                    requirePlan(state.tokens);
                    if(state.stopping||!connected(id))throw Error("SESSION_REQUIRED");
                    if(!existing){if(config.accounts.length>=64)throw Error("REGISTRY_LIMIT");config.accounts.push({clientId:callback.clientId,subjectHash:state.identity.subjectHash});await save(config);}
                    state.models=await getModels(fetcher,state.tokens);if(!state.models.length)throw Error("NO_MODELS");
                    if(state.stopping||!connected(id))throw Error("SESSION_REQUIRED");
                    state.deadline=Math.min(now()+state.tokens.expires_in*1000-30000,now()+15*60*1000);
                    if(state.deadline<=now())throw Error("TOKEN_EXPIRED");
                    state.phase="ready";
                })();
                void state.work.catch(()=>{state.phase="failed";void stop(state);});
            });
            await new Promise((resolve,reject)=>{state.server.once("error",reject);state.server.listen(0,"127.0.0.1",resolve);});
            if(state.stopping||!connected(id)){state.server.close();throw Error("SESSION_REQUIRED");}
            state.attempt=createAttempt(config.host,"http://127.0.0.1:"+state.server.address().port+"/auth/callback",registration);
            return {enabled:true,phase:"authorizing",authorizationUrl:state.attempt.url};
        }catch(error){if(state)await stop(state);else if(handle){await handle.close();await unlink(lock).catch(()=>{});}throw error;}
        finally{starting=false;}
    }
    async function ask(id,model,prompt){
        await check();const state=owned(id);
        if(!state||state.phase!=="ready"||!connected(id))throw Error("AI_NOT_READY");
        if(typeof prompt!=="string"||prompt.length<1||prompt.length>12000||typeof model!=="string"||!state.models.some(m=>m.slug===model))throw Error("INVALID_INPUT");
        state.phase="running";
        const work=runPlanRequest(fetcher,state.tokens,model,state.models,prompt);
        state.work=work;
        try{const answer=await work;if(state.stopping||!connected(id)||now()>=state.deadline)throw Error("SESSION_EXPIRED");return {answer};}
        finally{if(!state.stopping)state.phase="ready";}
    }
    return {status,start,ask,async disconnect(id){await stop(owned(id));return {revocationUnconfirmed:warning};},async close(){clearInterval(sweep);await stop(active);}};
}
