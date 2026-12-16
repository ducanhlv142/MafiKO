import assert from "node:assert/strict";
import {createLocalServer} from "./serve.mjs";
import {once} from "node:events";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createDefaultCategories} from "../dist-web/domain/finance/category-catalog.js";
import {BACKUP_STORES} from "../dist-web/storage/backup.js";
const dir=await mkdtemp(join(tmpdir(),"mafiko-ai-mock-"));
const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const key={...publicKey.export({format:"jwk"}),kid:"mock",alg:"RS256"};
let nonce,revoked=0,calls=0,expectedPrompt="synthetic approved preview";
const jwt=()=>{const now=Math.floor(Date.now()/1000);const data=[{alg:"RS256",kid:"mock"},{iss:"https://auth.openai.com",aud:"oaiapp_mock",sub:"mock-user",nonce,iat:now,exp:now+300,email:"mock@example.test"}].map(o=>Buffer.from(JSON.stringify(o)).toString("base64url")).join(".");return data+"."+sign("RSA-SHA256",Buffer.from(data),privateKey).toString("base64url");};
const mock=async(url,options)=>{
    assert.equal(options.redirect,"error");
    if(url.endsWith("/oauth/token")){assert.equal(options.body.get("client_id"),"oaiapp_mock");return Response.json({id_token:jwt(),access_token:"fake-token",refresh_token:"fake-refresh",scope:"resource.invoke chatgpt.tokens.use.direct",token_type:"Bearer",expires_in:300});}
    if(url.endsWith("/jwks.json"))return Response.json({keys:[key]});
    if(url.endsWith("/models"))return Response.json({models:[{slug:"mock",display_name:"Mock model",visibility:"list"}]});
    if(url.endsWith("/oauth/revoke")){assert.equal(options.body.get("token"),"fake-refresh");revoked++;return new Response(null,{status:200});}
    assert.equal(url,"https://api.openai.com/v1/responses");
    const body=JSON.parse(options.body);assert.equal(body.input[0].content,expectedPrompt);assert.equal(body.model,"mock");assert.equal(body.store,false);assert.equal(body.stream,true);calls++;
    return new Response('data: {"type":"response.output_text.delta","delta":"Mock answer"}\n\ndata: {"type":"response.completed"}\n\n',{headers:{"Content-Type":"text/event-stream"}});
};
const server=createLocalServer({enableAi:true,aiOptions:{dir,fetcher:mock},enableAccounts:true,accountOptions:{dir:join(dir,"accounts")},enableLedger:true,ledgerOptions:{dir:join(dir,"ledger")}}),disabled=createLocalServer();
for(const s of [server,disabled]){s.listen(0,"127.0.0.1");await once(s,"listening");}
const origin="http://127.0.0.1:"+server.address().port;
async function api(path,{cookie,csrf,accountCsrf,body,base=origin}={}){
    const r=await fetch(base+"/api/v1/"+path,{method:body?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(body?{Origin:base,"Content-Type":"application/json"}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{"X-MafiKO-CSRF":csrf}:{}),...(accountCsrf?{"X-MafiKO-Account-CSRF":accountCsrf}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:r.status,data:await r.json(),cookie:r.headers.get("set-cookie")?.split(";")[0]};
}
async function session(){const s=await api("session/open",{body:{}});return {cookie:s.cookie,csrf:s.data.session.csrf};}
async function ready(auth){for(let i=0;i<100;i++){const s=await api("ai/status",auth);if(s.data.phase==="ready")return s.data;await new Promise(r=>setTimeout(r,25));}throw Error("Mock OAuth did not complete");}
try{
    assert.equal((await api("ai/status",{base:"http://127.0.0.1:"+disabled.address().port})).status,404);
    assert.equal((await api("ai/status")).data.phase,"session-required");
    assert.equal((await api("ai/start",{body:{registration:""}})).status,401);
    const a=await session(),b=await session();
    assert.equal((await api("ai/start",{...a,csrf:"bad",body:{registration:""}})).status,403);
    const start=await api("ai/start",{...a,body:{registration:""}});assert.equal(start.status,200);
    const url=new URL(start.data.authorizationUrl);nonce=url.searchParams.get("nonce");
    const redirect=url.searchParams.get("redirect_uri"),state=url.searchParams.get("state");
    assert.equal((await fetch(redirect+"?state=bad&code=mock")).status,400);
    assert.equal((await api("ai/status",b)).data.phase,"busy");
    assert.equal((await api("ai/ask",{...b,body:{model:"mock",prompt:"synthetic approved preview",confirm:true}})).status,400);
    assert.equal((await fetch(redirect+"?state="+state+"&code=mock&client_id=oaiapp_mock")).status,200);
    const status=await ready(a);assert.equal(status.account,"mock@example.test");assert.equal(status.models[0].slug,"mock");
    assert.ok(!JSON.stringify(status).includes("fake-token"));
    assert.equal((await api("ai/ask",{...a,body:{model:"mock",prompt:"synthetic approved preview",confirm:false}})).status,400);
    assert.equal((await api("ai/ask",{...a,body:{model:"hidden",prompt:"synthetic approved preview",confirm:true}})).status,400);
    assert.equal(calls,0);
    assert.equal((await api("ai/ask",{...a,body:{model:"mock",prompt:"synthetic approved preview",confirm:true}})).data.answer,"Mock answer");assert.equal(calls,1);
    const identity=await api("account/register",{body:{handle:"ai-user",password:"synthetic account password"}});
    assert.equal(identity.status,201);
    const account={...a,cookie:a.cookie+"; "+identity.cookie,accountCsrf:identity.data.session.csrf};
    const fixture={app:"MafiKO",formatVersion:9,exportedAt:"2026-12-16T00:00:00.000Z",...Object.fromEntries(BACKUP_STORES.map(s=>[s,[]])),categories:createDefaultCategories(),accounts:[{id:"private-wallet-id",name:"Private wallet name",kind:"cash",currency:"VND",openingBalanceMinor:500000,openingBalanceDate:"2026-12-15"}]};
    assert.equal((await api("account/ledger/initialize",{...account,body:{confirm:true,backup:fixture}})).status,201);
    const scope={topic:"overview",language:"en",month:"2026-12"};
    const preview=(await api("account/assistant/preview",{...account,body:scope})).data.preview;
    const payload={...scope,revision:preview.revision,digest:preview.digest,promptHash:preview.promptHash,model:"mock",confirm:true};
    assert.equal((await api("account/assistant/ask",{...account,body:{...payload,prompt:"injected"}})).status,400);
    assert.equal((await api("account/assistant/ask",{...account,body:{...payload,promptHash:"0".repeat(64)}})).status,409);
    assert.equal((await api("account/assistant/ask",{...account,accountCsrf:"bad",body:payload})).status,403);
    assert.equal((await api("account/assistant/ask",{...account,csrf:"bad",body:payload})).status,403);
    expectedPrompt=preview.prompt;
    assert.ok(!expectedPrompt.includes("Private wallet")&&!expectedPrompt.includes("private-wallet-id"));
    assert.equal((await api("account/assistant/ask",{...account,body:payload})).data.answer,"Mock answer");assert.equal(calls,2);
    assert.equal((await api("account/ledger/command",{...account,body:{confirm:true,expectedRevision:1,command:{type:"account.rename",id:"private-wallet-id",name:"Renamed"}}})).status,200);
    assert.equal((await api("account/assistant/ask",{...account,body:payload})).status,409);assert.equal(calls,2);
    assert.equal((await api("account/logout",{...account,body:{}})).status,200);
    assert.equal((await api("account/assistant/ask",{...account,body:payload})).status,401);
    assert.equal((await api("ai/disconnect",{...b,body:{}})).status,200);assert.equal(revoked,0);
    assert.equal((await api("session/close",{...a,body:{}})).status,200);assert.equal(revoked,1);
    const registry=await readFile(join(dir,"registrations.json"),"utf8");assert.ok(registry.includes("oaiapp_mock"));assert.ok(!registry.includes("fake-token")&&!registry.includes("fake-refresh"));
    const saved=await api("ai/status",b);assert.equal(saved.data.registrations[0].id,"oaiapp_mock");
    const again=await api("ai/start",{...b,body:{registration:"oaiapp_mock"}});assert.equal(new URL(again.data.authorizationUrl).searchParams.get("client_id"),"oaiapp_mock");
    assert.equal((await api("ai/disconnect",{...b,body:{}})).status,200);
    console.log("Interactive AI smoke PASS: opt-in, verified mocked OAuth, account isolation, consent, model allowlist, response and session revocation.");
}finally{await Promise.all([server,disabled].map(s=>new Promise(r=>s.close(r))));await rm(dir,{recursive:true,force:true});}
