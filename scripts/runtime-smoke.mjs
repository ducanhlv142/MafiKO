import assert from "node:assert/strict";
import {once} from "node:events";
import {request} from "node:http";
import {createLocalServer} from "./serve.mjs";
import {listProviders,probeProvider} from "../runtime/providers.mjs";
import {resolve} from "node:path";
const server=createLocalServer(),mobile=createLocalServer({assetRoot:resolve("dist/mobile-deploy/public"),workerAtRoot:true});
for(const s of [server,mobile]){s.listen(0,"127.0.0.1");await once(s,"listening");}
const port=server.address().port,origin="http://127.0.0.1:"+port;
const send=(path,{method="GET",headers={},body,target=port,client=true}={})=>new Promise((ok,fail)=>{
    const h={...(client?{"X-MafiKO-Client":"1"}:{}),...headers};
    if(body!==undefined&&!Object.keys(h).some(k=>k.toLowerCase()==="content-length"||k.toLowerCase()==="transfer-encoding"))h["Content-Length"]=Buffer.byteLength(body);
    const req=request({hostname:"127.0.0.1",port:target,path,method,headers:h},res=>{
        const chunks=[];res.on("data",c=>chunks.push(c));res.on("end",()=>{const raw=Buffer.concat(chunks).toString();let json;try{json=JSON.parse(raw);}catch{}ok({status:res.statusCode,headers:res.headers,raw,json});});
    });req.on("error",fail);req.setTimeout(5000,()=>req.destroy(Error("Runtime request timed out")));req.end(body);
});
const probe=(provider,options={})=>send("/api/v1/providers/probe",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify({provider}),...options});
try{
    const health=await send("/api/v1/health");
    assert.equal(health.status,200);assert.deepEqual(health.json,{apiVersion:1,service:"mafiko-local",state:"ready",ledgerLocation:"browser",externalAiEnabled:false});
    assert.equal(health.headers["cache-control"],"no-store");assert.equal(health.headers["access-control-allow-origin"],undefined);
    const head=await send("/api/v1/health",{method:"HEAD"});assert.equal(head.status,200);assert.equal(head.raw,"");
    const catalog=await send("/api/v1/providers");assert.equal(catalog.status,200);assert.deepEqual(catalog.json.providers,listProviders());
    const copy=listProviders();copy[0].state="disabled";assert.equal(listProviders()[0].state,"available");
    assert.equal((await probe("local-runtime")).json.result.networkUsed,false);
    assert.equal((await probe("chatgpt")).json.error,"AUTHORIZATION_REQUIRED");
    assert.equal((await probe("chatgpt")).status,503);
    assert.equal((await probe("local-rules")).status,503);
    assert.equal((await probe("unknown")).status,404);
    await assert.rejects(probeProvider("chatgpt"),{code:"AUTHORIZATION_REQUIRED"});
    for(const headers of [{Host:"example.org:"+port},{Origin:"https://example.org"},{"Sec-Fetch-Site":"cross-site"},{"Sec-Fetch-Site":"same-site"}]){
        assert.equal((await send("/api/v1/health",{headers})).status,403);
    }
    assert.equal((await send("/api/v1/health",{client:false})).status,403);
    assert.equal((await send("/api/v1/providers/probe",{method:"POST",headers:{"Content-Type":"application/json"},body:'{"provider":"local-runtime"}'})).status,403);
    assert.equal((await send("/api/v1/health?token=secret")).status,400);
    assert.equal((await send("/api/v1/health",{method:"POST"})).status,405);
    assert.equal((await send("/api/v1/providers/probe")).status,405);
    assert.equal((await send("/api/v1/no-route")).status,404);
    assert.equal((await probe("local-runtime",{body:"{"})).status,400);
    assert.equal((await probe("local-runtime",{body:'{"provider":"local-runtime","ledger":"synthetic"}'})).status,400);
    assert.equal((await probe("local-runtime",{body:'["local-runtime"]'})).status,400);
    assert.equal((await probe("local-runtime",{body:'{"provider":3}'})).status,400);
    assert.equal((await probe("local-runtime",{body:"x".repeat(1025)})).status,413);
    assert.equal((await probe("local-runtime",{headers:{Origin:origin,"Content-Type":"text/plain"}})).status,415);
    assert.equal((await probe("local-runtime",{headers:{Origin:origin,"Content-Type":"application/json","Content-Encoding":"gzip"}})).status,415);
    assert.equal((await probe("local-runtime",{headers:{Origin:origin,"Content-Type":"application/json","Transfer-Encoding":"chunked"}})).status,411);
    assert.equal((await send("/api/v1/health",{target:mobile.address().port})).status,404);
    for(const path of ["/runtime/providers.mjs","/runtime/local-api.mjs","/scripts/serve.mjs"]){
        assert.equal((await send(path)).status,404);assert.equal((await send(path,{target:mobile.address().port})).status,404);
    }
    console.log("Runtime smoke PASS: versioned health/catalog/probe, disabled AI, strict request validation, no-store, static package isolation.");
}finally{server.close();mobile.close();}
