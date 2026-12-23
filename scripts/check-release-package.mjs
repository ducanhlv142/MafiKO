import {parseMobileCloudHtml,mobileCloudCsp,validateMobileCloud} from "./mobile-cloud-config.mjs";
import {securityHeaders} from "./serve.mjs";
import {isKuvkoPublicAsset,kuvkoPublicAssets,verifyKuvkoBrand} from "./kuvko-brand.mjs";
import assert from "node:assert/strict";
import {readFile,readdir,lstat} from "node:fs/promises";
import {resolve,join} from "node:path";
import {createHash} from "node:crypto";
import {assetManifestName,fontAssets,isBinaryAsset,loadAssetManifest,recoveryAssets} from "./public-assets.mjs";
import {verifyRelease,releaseManifestName} from "./verify-release.mjs";
import {assertNoSecrets} from "./secret-scan.mjs";
const root=resolve("dist/mobile-deploy"),pub=join(root,"public");
const release=await verifyRelease(root,process.argv[2]);
const exactRoot=[assetManifestName,"BUILD-INFO.json","ExcelJS-LICENSE","README.txt",releaseManifestName,"Verify-MafiKO.mjs","public","wrangler.json"].sort();
assert.deepEqual((await readdir(root)).sort(),exactRoot);
const manifest=loadAssetManifest(pub,true);
const info=JSON.parse(await readFile(join(root,"BUILD-INFO.json"),"utf8"));
const worker=await readFile(join(pub,"sw.js"),"utf8");
const build=/^const BUILD = "([a-f0-9]{32})";$/m.exec(worker)?.[1];
const assets=JSON.parse(/^const ASSETS = (\{.+\});$/m.exec(worker)?.[1]??"null");
assert.ok(build&&assets&&typeof assets==="object");
assert.equal(info.build,build);assert.equal(release.manifest.build,build);assert.equal(manifest.build,build);
assert.deepEqual(Object.keys(manifest.files).sort(),[...Object.keys(assets).map(p=>p.slice(1)),...recoveryAssets,"sw.js"].sort());
for(const [path,digest] of Object.entries(assets))assert.equal(digest,manifest.files[path.slice(1)]);
assert.equal(info.protection.sourceMaps,false);assert.equal(info.protection.propertyMangling,false);assert.ok(info.protection.before>info.protection.after);assert.equal(info.assets,Object.keys(assets).length);
assert.equal(info.onlyStaticAssets,true);
const extra=["/sw.js","/offline-repair.html","/offline-repair.js","/_headers","/_redirects"];
const expected=new Set([...Object.keys(assets),...extra]);
const publicPattern=/^\/(?:[a-z-]+\.html|[a-z-]+\.css|[a-z-]+\.js|manifest\.webmanifest|assets\/[a-z-]+\.svg|assets\/christmas-banner\.webp|dist-web\/[a-zA-Z0-9_/-]+\.js|dist-web\/pwa\/icon-(?:192|512|maskable)\.png|_headers|_redirects)$/;
const seen=new Set();let bytes=0;
async function walk(dir,prefix=""){
    for(const name of await readdir(dir)){
        const path=join(dir,name),relative=prefix+"/"+name,stat=await lstat(path);
        assert.ok(!stat.isSymbolicLink(),"Symbolic link in release");
        if(stat.isDirectory()){await walk(path,relative);continue;}
        assert.ok(stat.isFile()&&expected.has(relative)&&(publicPattern.test(relative)||isKuvkoPublicAsset(relative.slice(1))||fontAssets.includes(relative.slice(1))||relative==="/dist-web/vendor/exceljs.min.js")&&!relative.includes(".."),"Unexpected release file: "+relative);
        const content=await readFile(path);bytes+=content.length;seen.add(relative);
        if(!isBinaryAsset(relative))assertNoSecrets(relative,content.toString("utf8"),{publicAsset:true});
        if(Object.hasOwn(assets,relative))assert.equal(createHash("sha256").update(content).digest("hex"),assets[relative],"Digest mismatch: "+relative);
    }
}
await walk(pub);assert.deepEqual([...seen].sort(),[...expected].sort());
assert.equal(bytes,info.publicBytes);
await verifyKuvkoBrand(resolve("."));
for(const path of kuvkoPublicAssets){
    assert.ok(seen.has("/"+path),"Missing KUVKO symbol: "+path);
    assert.deepEqual(await readFile(join(pub,path)),await readFile(join("frontend",path)),"KUVKO asset bytes changed: "+path);
}
const headers=await readFile(join(pub,"_headers"),"utf8");
for(const required of ["Content-Security-Policy","X-Content-Type-Options","Cache-Control: no-store"])assert.ok(headers.toLowerCase().includes(required.toLowerCase()),"Missing header "+required);
for(const path of ["/mobile-cloud.html","/mobile-cloud-config.html","/dist-web/presentation/mobile-cloud-page.js"])assert.ok(Object.hasOwn(assets,path),"Missing mobile cloud shell asset "+path);
const mobileCloud=parseMobileCloudHtml(await readFile(join(pub,"mobile-cloud-config.html"),"utf8"));
const expectedCsp=mobileCloudCsp(securityHeaders["Content-Security-Policy"],mobileCloud);
assert.deepEqual(headers.split("\n").map(s=>s.trim()).filter(s=>s.startsWith("Content-Security-Policy:")),["Content-Security-Policy: "+expectedCsp]);
const synthetic=validateMobileCloud("https://abcdefghijklmnopqrst.supabase.co","sb_publishable_test123456789");
assert.ok(mobileCloudCsp(securityHeaders["Content-Security-Policy"],synthetic).includes("connect-src 'self' "+synthetic.url+";"));
assert.throws(()=>validateMobileCloud("https://example.test","sb_publishable_test123456789"));
assert.throws(()=>validateMobileCloud(synthetic.url,"sb_secret_test123456789"));
assert.throws(()=>validateMobileCloud(synthetic.url,""));
const pkg=JSON.parse(await readFile("package.json","utf8")),lock=JSON.parse(await readFile("package-lock.json","utf8"));
assert.equal(pkg.private,true);assert.equal(pkg.version,lock.version);assert.equal(pkg.version,lock.packages[""].version);
for(const path of ["README.txt","BUILD-INFO.json","wrangler.json","Verify-MafiKO.mjs","ExcelJS-LICENSE",assetManifestName])assertNoSecrets(path,await readFile(join(root,path),"utf8"));
assert.deepEqual(await readFile(join(root,"Verify-MafiKO.mjs")),await readFile("scripts/verify-release.mjs"));
assert.deepEqual(await readFile(join(root,"ExcelJS-LICENSE")),await readFile("node_modules/exceljs/LICENSE"));
console.log("Release package PASS: "+pkg.version+"; "+seen.size+" allowlisted public files, "+bytes+" bytes; "+Object.keys(release.manifest.files).length+" complete-package digests verified. No deployment.");
console.log("Release manifest SHA-256: "+release.manifestDigest);
