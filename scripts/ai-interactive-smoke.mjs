import assert from "node:assert/strict";
import {createLocalServer} from "./serve.mjs";
import {once} from "node:events";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
const dir=await mkdtemp(join(tmpdir(),"mafiko-ai-mock-"));
const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const key={...publicKey.export({format:"jwk"}),kid:"mock",alg:"RS256"};
let nonce,revoked=0,calls=0;
const jwt=()=>{const now=Math.floor(Date.now()/1000);const data=[{alg:"RS256",kid:"mock"},{iss:"https://auth.openai.com",aud:"oaiapp_mock",sub:"mock-user",nonce,iat:now,exp:now+300,email:"mock@example.test"}].map(o=>Buffer.from(JSON.stringify(o)).toString("base64url")).join(".");return data+"."+sign("RSA-SHA256",Buffer.from(data),privateKey).toString("base64url");};
const mock=async(url,options)=>{
    assert.equal(options.redirect,"error");
    if(url.endsWith("/oauth/token")){assert.equal(options.body.get("client_id"),"oaiapp_mock");return Response.json({id_token:jwt(),access_token:"fake-token",refresh_token:"fake-refresh",scope:"resource.invoke chatgpt.tokens.use.direct",token_type:"Bearer",expires_in:300});}
    if(url.endsWith("/jwks.json"))return Response.json({keys:[key]});
    if(url.endsWith("/models"))return Response.json({models:[{slug:"mock",display_name:"Mock model",visibility:"list"}]});
    if(url.endsWith("/oauth/revoke")){assert.equal(options.body.get("token"),"fake-refresh");revoked++;return new Response(null,{status:200});}
    assert.equal(url,"https://api.openai.com/v1/responses");
    const body=JSON.parse(options.body);assert.equal(body.input[0].content,"synthetic approved preview");assert.equal(body.model,"mock");assert.equal(body.store,false);assert.equal(body.stream,true);calls++;
    return new Response('data: {"type":"response.output_text.delta","delta":"Mock answer"}\n\ndata: {"type":"response.completed"}\n\n',{headers:{"Content-Type":"text/event-stream"}});
};
const server=createLocalServer({enableAi:true,aiOptions:{dir,fetcher:mock}}),disabled=createLocalServer();
for(const s of [server,disabled]){s.listen(0,"127.0.0.1");await once(s,"listening");}
const origin="http://127.0.0.1:"+server.address().port;
async function api(path,{cookie,csrf,body,base=origin}={}){
    const r=await fetch(base+"/api/v1/"+path,{method:body?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(body?{Origin:base,"Content-Type":"application/json"}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{"X-MafiKO-CSRF":csrf}:{})},...(body?{body:JSON.stringify(body)}:{})});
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
    assert.equal((await api("ai/disconnect",{...b,body:{}})).status,200);assert.equal(revoked,0);
    assert.equal((await api("session/close",{...a,body:{}})).status,200);assert.equal(revoked,1);
    const registry=await readFile(join(dir,"registrations.json"),"utf8");assert.ok(registry.includes("oaiapp_mock"));assert.ok(!registry.includes("fake-token")&&!registry.includes("fake-refresh"));
    const saved=await api("ai/status",b);assert.equal(saved.data.registrations[0].id,"oaiapp_mock");
    const again=await api("ai/start",{...b,body:{registration:"oaiapp_mock"}});assert.equal(new URL(again.data.authorizationUrl).searchParams.get("client_id"),"oaiapp_mock");
    assert.equal((await api("ai/disconnect",{...b,body:{}})).status,200);
    console.log("Interactive AI smoke PASS: opt-in, verified mocked OAuth, account isolation, consent, model allowlist, response and session revocation.");
}finally{await Promise.all([server,disabled].map(s=>new Promise(r=>s.close(r))));await rm(dir,{recursive:true,force:true});}
