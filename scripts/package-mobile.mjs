import {parseMobileCloudHtml,mobileCloudCsp} from "./mobile-cloud-config.mjs";
import {sourcePath} from "./frontend-layout.mjs";
import {isKuvkoPublicAsset} from "./kuvko-brand.mjs";
// Build an explicit, verified static-only release for a dedicated HTTPS origin.
// Never copy a working directory, backups, .git, node_modules or source maps.
import {readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {securityHeaders} from "./serve.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const target=resolve(root,"dist/mobile-deploy"),publicDir=resolve(target,"public");
const worker=await readFile(resolve(root,"dist-web/pwa/sw.js"),"utf8");
const build=/^const BUILD = "([a-f0-9]{32})";$/m.exec(worker)?.[1];
const match=/^const ASSETS = (\{.+\});$/m.exec(worker);
if(!build||!match)throw Error("Build the PWA first.");
const assets=JSON.parse(match[1]);
const allowed=/^\/(?:[a-z-]+\.html|app-shell\.css|dashboard\.css|theme-init\.js|app-bootstrap\.js|pwa-client\.js|runtime-client\.js|manifest\.webmanifest|assets\/[a-z-]+\.svg|dist-web\/[a-zA-Z0-9_/-]+\.js|dist-web\/pwa\/icon-(?:192|512|maskable)\.png)$/;
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
await rm(target,{recursive:true,force:true});await mkdir(publicDir,{recursive:true});
let bytesTotal=0;
async function write(path,bytes){
    const output=resolve(publicDir,path.slice(1));
    if(!output.startsWith(publicDir+"/")&&!output.startsWith(publicDir+"\\"))throw Error("Invalid path "+path);
    await mkdir(dirname(output),{recursive:true});await writeFile(output,bytes);
    bytesTotal+=Buffer.byteLength(bytes);
}
for(const [path,digest] of Object.entries(assets)){
    if((!allowed.test(path)&&!isKuvkoPublicAsset(path.slice(1))&&path!=="/dist-web/vendor/exceljs.min.js")||path.includes("..")||path.includes("//"))throw Error("Non-public asset "+path);
    const bytes=await readFile(resolve(root,sourcePath(path.slice(1))));
    if(hash(bytes)!==digest)throw Error("Asset changed after build: "+path);
    await write(path,bytes);
}
await write("/sw.js",worker);
for(const path of ["/offline-repair.html","/offline-repair.js"])await write(path,await readFile(resolve(root,sourcePath(path.slice(1)))));
const mobileCloud=parseMobileCloudHtml(await readFile(resolve(publicDir,"mobile-cloud-config.html"),"utf8"));
const headers={...securityHeaders,"Content-Security-Policy":mobileCloudCsp(securityHeaders["Content-Security-Policy"],mobileCloud),"Cache-Control":"no-store"};
await write("/_headers","/*\n"+Object.entries(headers).map(([k,v])=>"  "+k+": "+v).join("\n")+"\n");
await write("/_redirects","/ /index.html 302\n");
const config={name:"mafiko-mobile",compatibility_date:"2025-01-01",workers_dev:true,preview_urls:false,assets:{directory:"./public",html_handling:"none",not_found_handling:"none"}};
await writeFile(resolve(target,"wrangler.json"),JSON.stringify(config,null,2)+"\n");
await writeFile(resolve(target,"BUILD-INFO.json"),JSON.stringify({build,assets:Object.keys(assets).length,publicBytes:bytesTotal,onlyStaticAssets:true},null,2)+"\n");
await writeFile(resolve(target,"README.txt"),"MafiKO mobile PWA static release\nPublish public/ at the root of a dedicated HTTPS origin. Preserve exact .html paths, MIME types, and security headers; do not enable SPA rewrites. See docs/MODULE-23-MOBILE.md.\nThe package contains app code only; never upload financial backups or credentials. No deployment is performed by the build.\n");
for(const file of ["LICENSE","LICENSE.txt"]){try{await writeFile(resolve(target,"ExcelJS-"+file),await readFile(resolve(root,"node_modules/exceljs",file)));break;}catch(error){if(error.code!=="ENOENT")throw error;}}
console.log("Mobile static package "+build+": "+Object.keys(assets).length+" verified assets; "+bytesTotal+" bytes.");
