import {mobileCloudFromEnv,mobileCloudHtml} from "./mobile-cloud-config.mjs";
import {sourcePath} from "./frontend-layout.mjs";
import {verifyKuvkoBrand} from "./kuvko-brand.mjs";
import {isBinaryAsset,precacheFixed,recoveryAssets,verifyCompilerOutput,createAssetManifest,assetManifestName} from "./public-assets.mjs";
import {minifyWeb} from "./minify-web.mjs";
import {assertNoSecrets} from "./secret-scan.mjs";
import {readFile,writeFile,mkdir,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {deflateSync} from "node:zlib";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const dist=resolve(root,"dist-web");
const pwa=resolve(dist,"pwa");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const crc32=bytes=>{let crc=0xffffffff;for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;};
function chunk(name,data){const type=Buffer.from(name),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([head,type,data,tail]);}
// Rasterize the existing MafiKO mark geometry at installable icon sizes without a new dependency.
function icon(size,maskable=false){
    const bytes=Buffer.alloc((size*4+1)*size);
    const segments=[[13,44,13,21],[13,21,32,36],[32,36,51,21],[51,21,51,44],[13,21,32,13],[32,13,51,21],[32,36,32,51]];
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
        const xx=(x+.5)/size*64,yy=(y+.5)/size*64;
        const t=(xx+yy)/128,i=y*(size*4+1)+1+x*4;
        const dx=Math.max(0,18-xx,xx-46),dy=Math.max(0,18-yy,yy-46);
        let rgba=[Math.round(20-9*t),Math.round(92-40*t),Math.round(87-27*t),maskable||dx*dx+dy*dy<=324?255:0];
        const px=maskable?(xx-32)/.76+32:xx,py=maskable?(yy-32)/.76+32:yy;
        for(const [j,[ax,ay,bx,by]] of segments.entries()){
            const vx=bx-ax,vy=by-ay,u=Math.max(0,Math.min(1,((px-ax)*vx+(py-ay)*vy)/(vx*vx+vy*vy)));
            if(Math.hypot(px-ax-u*vx,py-ay-u*vy)<=2.5)rgba=j===6?[107,220,196,255]:[217,255,240,255];
        }
        bytes.set(rgba,i);
    }
    const header=Buffer.alloc(13);header.writeUInt32BE(size);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",deflateSync(bytes)),chunk("IEND",Buffer.alloc(0))]);
}
await verifyKuvkoBrand(root);
const compiled=verifyCompilerOutput(root);
const mobileCloud=mobileCloudFromEnv();
console.log(mobileCloud?"Google sign-in: "+mobileCloud.url:"Google sign-in: off (add the publishable key to cloud.config.json).");
await rm(pwa,{recursive:true,force:true});await mkdir(pwa,{recursive:true});
const protection=await minifyWeb(root,compiled);
await writeFile(resolve(pwa,"MINIFY-INFO.json"),JSON.stringify(protection,null,2)+"\n");
const configTemplate=await readFile(resolve(root,"frontend/pages/mobile-cloud-config.html"),"utf8");
await writeFile(resolve(pwa,"mobile-cloud-config.html"),mobileCloudHtml(configTemplate,mobileCloud));
await writeFile(resolve(dist,"package.json"),JSON.stringify({type:"module"})+"\n");
await mkdir(resolve(dist,"vendor"),{recursive:true});
// The pinned upstream bundle is already minified. Only remove its trailing
// source-map URL (no map shipped); retain executable bytes and license notice.
const vendor=await readFile(resolve(root,"node_modules/exceljs/dist/exceljs.min.js"),"utf8");
await writeFile(resolve(dist,"vendor/exceljs.min.js"),vendor.replace(/\r?\n\/\/# sourceMappingURL=exceljs\.min\.js\.map\s*$/,"\n"));
await writeFile(resolve(pwa,"icon-192.png"),icon(192));await writeFile(resolve(pwa,"icon-512.png"),icon(512));await writeFile(resolve(pwa,"icon-maskable.png"),icon(512,true));
const paths=[...precacheFixed,...compiled].sort();
const hashAsset=async path=>{
    const bytes=await readFile(resolve(root,sourcePath(path)));
    if(!isBinaryAsset(path))assertNoSecrets(path,bytes.toString("utf8"),{publicAsset:true});
    return sha(bytes);
};
const assets=Object.fromEntries(await Promise.all(paths.map(async path=>["/"+path,await hashAsset(path)])));
const template=await readFile(resolve(root,"scripts/sw-template.js"),"utf8");
const version=sha(JSON.stringify(assets)+template).slice(0,32);
const worker=template.replace("/*__BUILD__*/",JSON.stringify(version)).replace("/*__ASSETS__*/",JSON.stringify(assets));
await writeFile(resolve(pwa,"sw.js"),worker);
const allFiles=Object.fromEntries(Object.entries(assets).map(([path,digest])=>[path.slice(1),digest]));
for(const path of [...recoveryAssets,"sw.js"])allFiles[path]=await hashAsset(path);
const manifest=createAssetManifest(version,allFiles);
await writeFile(resolve(pwa,assetManifestName),JSON.stringify(manifest,null,2)+"\n");
console.log("PWA build "+version+"; "+paths.length+" hashed static assets.");
console.log("JS minification: "+protection.modules+" modules, "+protection.before+" -> "+protection.after+" bytes (no property mangling or source maps).");
