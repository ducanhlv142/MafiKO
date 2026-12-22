import assert from "node:assert/strict";
import {mkdtemp,cp,rm,readFile,writeFile,symlink} from "node:fs/promises";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {createLocalServer} from "./serve.mjs";
import {verifyRelease,releaseManifestName} from "./verify-release.mjs";
import {minifyJavaScript} from "./minify-web.mjs";
import {assertNoSecrets,assertSafeTrackedName} from "./secret-scan.mjs";
import {assetManifestName} from "./public-assets.mjs";

const code=minifyJavaScript("example.js",`/*! @license Example */\nexport class DomainExample { getValue(longInputValue) { const longLocalVariable=longInputValue+1; return {persistedProperty:longLocalVariable}; } }\nexport function stableExport(longInputValue){return new DomainExample().getValue(longInputValue);}`);
assert.match(code,/Example/);assert.match(code,/persistedProperty/);
assert.ok(!code.includes("longLocalVariable")&&!code.includes("longInputValue"));
const module=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
assert.equal(module.DomainExample.name,"DomainExample");assert.equal(module.stableExport.name,"stableExport");
assert.deepEqual(module.stableExport(3),{persistedProperty:4});
assert.throws(()=>minifyJavaScript("broken.js","export const = ;"),/minification failed/);
const syntheticSecret="sb_"+"secret_"+"x".repeat(40);
assert.throws(()=>assertNoSecrets("test.js",syntheticSecret),error=>error.message.includes("supabase-secret")&&!error.message.includes(syntheticSecret));
assert.throws(()=>assertNoSecrets("test.js","//# "+"sourceMappingURL=example.js.map",{publicAsset:true}),/Source map reference/);
assert.doesNotThrow(()=>assertNoSecrets("config.html","sb_publishable_"+"y".repeat(40),{publicAsset:true}));
const signedPayload=role=>[Buffer.from(JSON.stringify({alg:"HS256",typ:"JWT"})).toString("base64url"),Buffer.from(JSON.stringify({role,iss:"supabase"})).toString("base64url"),"a".repeat(43)].join(".");
assert.throws(()=>assertNoSecrets("config.js",signedPayload("service_role")),/private JWT/);
assert.doesNotThrow(()=>assertNoSecrets("config.js",signedPayload("anon"),{publicAsset:true}));
for(const path of [".env","settings/.env.production","user.sqlite","backups/finance.json","foo/private.pem",".wrangler/config.json","dist-web/main.js"])assert.throws(()=>assertSafeTrackedName(path),/tracked/);
assert.doesNotThrow(()=>assertSafeTrackedName(".env.example"));

const temp=await mkdtemp(join(tmpdir(),"mafiko-release-integrity-"));
const root=join(temp,"mobile-deploy");let server;
try{
    await cp(resolve("dist/mobile-deploy"),root,{recursive:true});
    const initial=await verifyRelease(root);
    assert.equal((await verifyRelease(root,initial.manifestDigest)).anchored,true);
    assert.equal(initial.anchored,false);
    const publicRoot=join(root,"public"),script=join(publicRoot,"theme-init.js");
    const original=await readFile(script),modified=Buffer.from(original);modified[0]^=1;
    await writeFile(script,modified); // same byte count, different hash
    await assert.rejects(verifyRelease(root,initial.manifestDigest),/digest mismatch: public\/theme-init.js/);
    assert.throws(()=>createLocalServer({assetRoot:publicRoot,workerAtRoot:true}),/Asset digest mismatch/);
    await writeFile(script,original);
    // A changed manifest cannot defeat a separately anchored digest.
    const manifestPath=join(root,releaseManifestName),manifestBytes=await readFile(manifestPath);
    const forged=JSON.parse(manifestBytes);forged.files["public/theme-init.js"].sha256=createHash("sha256").update(modified).digest("hex");
    await writeFile(script,modified);await writeFile(manifestPath,JSON.stringify(forged));
    assert.equal((await verifyRelease(root)).anchored,false);
    await assert.rejects(verifyRelease(root,initial.manifestDigest),/Trusted manifest SHA-256 mismatch/);
    await writeFile(script,original);await writeFile(manifestPath,manifestBytes);

    // Exact runtime inventory and byte check after server startup.
    server=createLocalServer({assetRoot:publicRoot,workerAtRoot:true});
    server.listen(0,"127.0.0.1");await once(server,"listening");
    const origin="http://127.0.0.1:"+server.address().port;
    const get=(path,options={})=>fetch(origin+path,options);
    const good=await get("/theme-init.js");assert.equal(good.status,200);const etag=good.headers.get("etag");assert.ok(etag);await good.arrayBuffer();
    const unlisted=join(publicRoot,"dist-web/storage/unlisted.js");
    await writeFile(unlisted,"export const syntheticUnlisted=1;");
    assert.equal((await get("/dist-web/storage/unlisted.js")).status,404);
    await assert.rejects(verifyRelease(root),/Missing or unexpected release files/);
    await rm(unlisted);
    for(const path of ["/"+assetManifestName,"/"+releaseManifestName,"/Verify-MafiKO.mjs","/_headers","/dist-web/pwa/sw.js","/dist-web/pwa/public-scripts/theme-init.js"])assert.equal((await get(path)).status,404,path);
    await writeFile(script,modified);
    for(const options of [{},{method:"HEAD"},{headers:{"If-None-Match":etag}}]){
        const r=await get("/theme-init.js",options);assert.equal(r.status,503);assert.ok(!(await r.text()).includes(original.toString()));
    }
    await writeFile(script,original);
    assert.equal((await get("/theme-init.js",{headers:{"If-None-Match":etag}})).status,304);
    if(process.platform!=="win32"){
        const link=join(publicRoot,"unexpected.js");await symlink(script,link);
        await assert.rejects(verifyRelease(root),/Symbolic link rejected/);
        await rm(link);
    }
    const metadata=join(root,"BUILD-INFO.json"),meta=await readFile(metadata);await writeFile(metadata,Buffer.concat([meta,Buffer.from(" ")]));
    await assert.rejects(verifyRelease(root),/digest mismatch: BUILD-INFO.json/);await writeFile(metadata,meta);
    assert.equal((await verifyRelease(root,initial.manifestDigest)).anchored,true);
    console.log("Release hardening smoke PASS: lexical mangling, preserved exports/fields, secret patterns, alternate manifest, complete inventory, symlink, tampering before/after startup, HEAD/ETag fail closed.");
}finally{
    if(server)await new Promise(r=>server.close(r));
    await rm(temp,{recursive:true,force:true});
}
