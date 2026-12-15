// Interactive local-only proof of concept. No finance data is accessed.
import {createServer} from "node:http";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {homedir} from "node:os";
import {join} from "node:path";
import {mkdir,readFile,writeFile,rename,open,unlink} from "node:fs/promises";
import {createInterface} from "node:readline/promises";
import {createAttempt,validateCallback,validateIdentity,requirePlan,exchangeCode,getKeys,getModels,runSyntheticProbe,revoke} from "../runtime/chatgpt-plan.mjs";
if(!process.stdin.isTTY){console.error("Interactive terminal required; no CI sign-in.");process.exit(1);}
const dir=join(homedir(),".mafiko-ai"),file=join(dir,"registrations.json"),lock=join(dir,"probe.lock");
await mkdir(dir,{recursive:true,mode:0o700});
let handle;
try{handle=await open(lock,"wx",0o600);}catch{console.error("Another probe may be active. If a previous process crashed, remove probe.lock only after verifying it is stopped.");process.exit(1);}
const rl=createInterface({input:process.stdin,output:process.stdout});
let server,tokens,callback,timer;
try{
    let config;
    try{config=JSON.parse(await readFile(file,"utf8"));}catch(e){if(e.code!=="ENOENT")throw Error("Registration file unreadable");config={host:"urn:uuid:"+randomUUID(),accounts:[]};}
    if(!/^urn:uuid:[0-9a-f-]{36}$/.test(config.host)||!Array.isArray(config.accounts)||config.accounts.length>64||config.accounts.some(a=>!/^oaiapp_[A-Za-z0-9_-]{1,250}$/.test(a.clientId)||!(/^[a-f0-9]{64}$/).test(a.subjectHash)))throw Error("Invalid local registration metadata");
    async function save(){const tmp=file+"."+randomUUID();await writeFile(tmp,JSON.stringify(config),{mode:0o600,flag:"wx"});await rename(tmp,file);}
    await save(); // stable opaque host ID before authorization
    console.log("MafiKO experimental ChatGPT plan probe. It sends only a synthetic test, not financial data. Existing plan usage/credits may be consumed. Set app limits in ChatGPT Settings before authorizing; no API-key fallback.");
    for(const [i,a] of config.accounts.entries())console.log(i+1,"Saved registration",a.clientId.slice(-8));
    const answer=(await rl.question("Choose saved registration number or N for new (Enter cancels): ")).trim();
    if(!answer)throw Error("Cancelled");
    const registration=answer.toLowerCase()==="n"?undefined:config.accounts[Number(answer)-1];
    if(answer.toLowerCase()!=="n"&&!registration)throw Error("Invalid choice");
    let attempt,consumed=false,resolveCallback,rejectCallback;
    const pending=new Promise((resolve,reject)=>{resolveCallback=resolve;rejectCallback=reject;});
    server=createServer({maxHeaderSize:8192,requestTimeout:5000},(req,res)=>{
        const reply=(status,text)=>{res.writeHead(status,{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"});res.end(text);};
        if(!attempt||req.method!=="GET"||req.headers.host!=="127.0.0.1:"+server.address().port||!req.url?.startsWith("/auth/callback?")||consumed)return reply(404,"Not found");
        let url;try{url=new URL(req.url,attempt.redirect);}catch{return reply(400,"Invalid callback");}
        if(url.searchParams.get("state")!==attempt.state)return reply(400,"Invalid state");
        consumed=true;
        try{const value=validateCallback(attempt,url);reply(200,"Authorization received. Return to MafiKO terminal for verification.");resolveCallback(value);}catch(e){reply(400,"Authorization failed. Return to terminal.");rejectCallback(e);}
    });
    server.listen(0,"127.0.0.1");await once(server,"listening");
    attempt=createAttempt(config.host,"http://127.0.0.1:"+server.address().port+"/auth/callback",registration);
    console.log("Open this official authorization URL in your system browser (do not share it):\n"+attempt.url);
    timer=setTimeout(()=>rejectCallback(Error("Authorization timed out")),10*60*1000);
    callback=await pending;clearTimeout(timer);server.close();server=undefined;
    tokens=await exchangeCode(fetch,attempt,callback);
    const identity=validateIdentity(tokens.id_token,await getKeys(fetch),{clientId:callback.clientId,nonce:attempt.nonce});
    const existing=config.accounts.find(a=>a.clientId===callback.clientId);
    if((registration&&registration.subjectHash!==identity.subjectHash)||(existing&&existing.subjectHash!==identity.subjectHash))throw Error("Account identity mismatch");
    if(!existing){if(config.accounts.length>=64)throw Error("Registration limit reached");config.accounts.push({clientId:callback.clientId,subjectHash:identity.subjectHash});await save();}
    requirePlan(tokens);
    const models=await getModels(fetch,tokens);if(!models.length)throw Error("No eligible models");
    console.log("Verified account:",identity.email||"subject verified","| registration",callback.clientId.slice(-8));
    for(const [i,m] of models.entries())console.log(i+1,JSON.stringify(m.name));
    const model=models[Number(await rl.question("Select model number: "))-1];if(!model)throw Error("Invalid model");
    if((await rl.question("Confirm one synthetic request using your plan/available credits (type YES): ")).trim()!=="YES")throw Error("Cancelled");
    console.log("Completed response:",JSON.stringify(await runSyntheticProbe(fetch,tokens,model.slug,models)));
}catch(e){console.error("Probe stopped:",e.message);process.exitCode=1;}
finally{
    clearTimeout(timer);server?.close();
    if(tokens&&callback){const confirmed=await revoke(fetch,tokens,callback.clientId);console.log(confirmed?"Renewable session revoked.":"Local tokens discarded; remote revocation not confirmed. Disconnect in ChatGPT Settings if needed.");}
    tokens=undefined;rl.close();await handle.close();await unlink(lock);
}
