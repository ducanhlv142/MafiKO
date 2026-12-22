import assert from "node:assert/strict";
import {once} from "node:events";
import {readdir} from "node:fs/promises";
import {request} from "node:http";
import {createLocalServer} from "./serve.mjs";
import {kuvkoPublicAssets} from "./kuvko-brand.mjs";
const server=createLocalServer();
server.listen(0,"127.0.0.1");await once(server,"listening");
const port=server.address().port;
const send=(path,headers={},method="GET")=>new Promise((resolve,reject)=>{
    const req=request({hostname:"127.0.0.1",port,path,headers,method},res=>{
        res.resume();res.on("end",()=>resolve({status:res.statusCode,headers:res.headers}));
    });req.on("error",reject);req.end();
});
try{
    assert.ok(!(await readdir(new URL("../dist-web/",import.meta.url),{recursive:true})).some(path=>path.endsWith(".map")),"Production build contains source maps");
    const home=await send("/");
    assert.equal(home.status,200);
    assert.match(home.headers["content-security-policy"],/script-src 'self';/);
    assert.match(home.headers["content-security-policy"],/frame-ancestors 'none'/);
    assert.equal(home.headers["x-frame-options"],"DENY");
    assert.equal(home.headers["referrer-policy"],"no-referrer");
    assert.equal(home.headers["access-control-allow-origin"],undefined);
    assert.equal(home.headers["cache-control"],"no-store");
    assert.equal((await send("/",{Host:"attacker.example:"+port})).status,403);
    assert.equal((await send("/",{Origin:"https://attacker.example"})).status,403);
    assert.equal((await send("/",{"Sec-Fetch-Site":"cross-site"})).status,403);
    assert.equal((await send("/",{},"POST")).status,405);
    for(const path of ["/frontend/pages/index.html","/frontend/scripts/app-bootstrap.js","/frontend/styles/app-shell.css","/.git/config","/package-lock.json","/src/storage/backup.ts","/dist-web/storage/backup.js.map","/dist-web/pwa/ASSET-INTEGRITY.json","/dist-web/pwa/MINIFY-INFO.json","/dist-web/pwa/public-scripts/app-bootstrap.js","/dist-web/pwa/sw.js","/backup.json","/dist-web/%2e%2e/package.json","//attacker.example/index.html"]){
        assert.equal((await send(path)).status,404,path);
    }
    assert.equal((await send("/dist-web/vendor/exceljs.min.js")).status,200);
    assert.equal((await send("/node_modules/exceljs/dist/exceljs.min.js")).status,404);
    const worker=await send("/sw.js");assert.equal(worker.status,200);
    assert.equal(worker.headers["service-worker-allowed"],"/");assert.equal(worker.headers["cache-control"],"no-store");
    const manifest=await send("/manifest.webmanifest");assert.equal(manifest.status,200);assert.equal(manifest.headers["content-type"],"application/manifest+json");
    assert.equal((await send("/scripts/sw-template.js")).status,404);
    assert.equal((await send("/offline-repair.html")).status,200);
    for(const path of kuvkoPublicAssets){
        const logo=await send("/"+path);assert.equal(logo.status,200,path);assert.equal(logo.headers["content-type"],"image/svg+xml");
    }
    for(const path of ["/assets/brand/svg/kuvko-logo-horizontal-color.svg","/assets/brand/brand.json","/assets/brand/svg/unknown.svg"])assert.equal((await send(path)).status,404,path);
    const asset=await send("/app-shell.css");
    assert.equal(asset.status,200);assert.ok(asset.headers.etag);
    const cached=await send("/app-shell.css",{"If-None-Match":asset.headers.etag});
    assert.equal(cached.status,304);
    assert.equal(cached.headers["x-content-type-options"],"nosniff");
    assert.equal((await send("/",{},"HEAD")).status,200);
    console.log("Security smoke PASS: canonical host, origin, methods, path allowlist, CSP, privacy headers and ETag.");
}finally{server.close();}
