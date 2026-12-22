import {parseMobileCloudHtml,mobileCloudCsp} from "./mobile-cloud-config.mjs";
import {assetManifestName,loadAssetManifest,pathForAsset,readRegularAsset,recoveryAssets,sha256} from "./public-assets.mjs";
import {assertNoSecrets} from "./secret-scan.mjs";
import {createReleaseManifest} from "./verify-release.mjs";
// Build an explicit, verified static-only release for a dedicated HTTPS origin.
// Never copy a working directory, backups, .git, node_modules or source maps.
import {readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {securityHeaders} from "./serve.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const target=resolve(root,"dist/mobile-deploy"),publicDir=resolve(target,"public");
const manifest=loadAssetManifest(root);
const worker=await readFile(resolve(root,"dist-web/pwa/sw.js"),"utf8");
const build=/^const BUILD = "([a-f0-9]{32})";$/m.exec(worker)?.[1];
const match=/^const ASSETS = (\{.+\});$/m.exec(worker);
if(!build||!match)throw Error("Build the PWA first.");
const assets=JSON.parse(match[1]);
const expected=Object.fromEntries(Object.entries(manifest.files).filter(([path])=>path!=="sw.js"&&!recoveryAssets.includes(path)).map(([path,digest])=>["/"+path,digest]));
if(build!==manifest.build||JSON.stringify(Object.keys(assets).sort())!==JSON.stringify(Object.keys(expected).sort())||Object.entries(assets).some(([path,digest])=>digest!==expected[path]))throw Error("Precache and asset integrity inventories differ");
await rm(target,{recursive:true,force:true});await mkdir(publicDir,{recursive:true});
let bytesTotal=0;
async function write(path,bytes){
    const output=resolve(publicDir,path.slice(1));
    if(!output.startsWith(publicDir+"/")&&!output.startsWith(publicDir+"\\"))throw Error("Invalid path "+path);
    await mkdir(dirname(output),{recursive:true});await writeFile(output,bytes);
    bytesTotal+=Buffer.byteLength(bytes);
}
for(const [path,digest] of Object.entries(manifest.files)){
    const bytes=readRegularAsset(root,pathForAsset(root,path));
    if(sha256(bytes)!==digest)throw Error("Asset changed after build: "+path);
    if(!path.endsWith(".png") && !path.endsWith(".webp"))assertNoSecrets(path,bytes.toString("utf8"),{publicAsset:true});
    await write("/"+path,bytes);
}
const mobileCloud=parseMobileCloudHtml(await readFile(resolve(publicDir,"mobile-cloud-config.html"),"utf8"));
const headers={...securityHeaders,"Content-Security-Policy":mobileCloudCsp(securityHeaders["Content-Security-Policy"],mobileCloud),"Cache-Control":"no-store"};
await write("/_headers","/*\n"+Object.entries(headers).map(([k,v])=>"  "+k+": "+v).join("\n")+"\n");
await write("/_redirects","/ /index.html 302\n");
const config={name:"mafiko-mobile",compatibility_date:"2025-01-01",workers_dev:true,preview_urls:false,assets:{directory:"./public",html_handling:"none",not_found_handling:"none"}};
await writeFile(resolve(target,"wrangler.json"),JSON.stringify(config,null,2)+"\n");
const protection=JSON.parse(await readFile(resolve(root,"dist-web/pwa/MINIFY-INFO.json"),"utf8"));
await writeFile(resolve(target,"BUILD-INFO.json"),JSON.stringify({build,assets:Object.keys(assets).length,publicBytes:bytesTotal,onlyStaticAssets:true,protection},null,2)+"\n");
await writeFile(resolve(target,assetManifestName),await readFile(resolve(root,"dist-web/pwa",assetManifestName)));
await writeFile(resolve(target,"Verify-MafiKO.mjs"),await readFile(resolve(root,"scripts/verify-release.mjs")));
await writeFile(resolve(target,"README.txt"),"MafiKO mobile PWA static release\nPublish public/ at the root of a dedicated HTTPS origin. Preserve exact .html paths, MIME types, and security headers; do not enable SPA rewrites. See docs/MODULE-23-MOBILE.md.\nThe package contains app code only; never upload financial backups or credentials. No deployment is performed by the build.\nVerify the complete package before publishing: node Verify-MafiKO.mjs (self-consistency only). Compare RELEASE-INTEGRITY.json SHA-256 with the trusted CI log, or use the verifier from the trusted repository with --expect. Do not publish files outside public/.\n");
const license=await readFile(resolve(root,"node_modules/exceljs/LICENSE"));
await writeFile(resolve(target,"ExcelJS-LICENSE"),license);
const release=await createReleaseManifest(target,build);
console.log("Mobile static package "+build+": "+Object.keys(assets).length+" verified precache assets; "+bytesTotal+" public bytes.");
console.log("Release manifest SHA-256: "+release.manifestDigest);
