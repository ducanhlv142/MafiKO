import {mobileCloudFromEnv,mobileCloudHtml} from "./mobile-cloud-config.mjs";
import {sourcePath} from "./frontend-layout.mjs";
import {kuvkoPublicAssets,verifyKuvkoBrand} from "./kuvko-brand.mjs";
import {readFile,writeFile,readdir,mkdir,rm,copyFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {deflateSync} from "node:zlib";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const dist=resolve(root,"dist-web");
const pwa=resolve(dist,"pwa");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const fixed=["index.html","mobile-cloud.html","mobile-cloud-config.html","account-demo.html","transactions.html","budgets.html","loans.html","categories.html","savings.html","goals.html","recurring.html","adjustments.html","history.html","integrity.html","app-shell.css","dashboard.css","theme-init.js","app-bootstrap.js","pwa-client.js","runtime-client.js","manifest.webmanifest","assets/mafiko-mark.svg","assets/finance-orbit.svg","assets/flag-vn.svg","assets/flag-gb.svg",...kuvkoPublicAssets];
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
async function files(dir,prefix){const out=[];for(const e of await readdir(dir,{withFileTypes:true})){if(e.name==="pwa")continue;const name=prefix+"/"+e.name;if(e.isDirectory())out.push(...await files(resolve(dir,e.name),name));else if(e.isFile()&&e.name.endsWith(".js"))out.push(name);}return out;}
await verifyKuvkoBrand(root);
const mobileCloud=mobileCloudFromEnv();
await rm(pwa,{recursive:true,force:true});await mkdir(pwa,{recursive:true});
const configTemplate=await readFile(resolve(root,"frontend/pages/mobile-cloud-config.html"),"utf8");
await writeFile(resolve(pwa,"mobile-cloud-config.html"),mobileCloudHtml(configTemplate,mobileCloud));
await writeFile(resolve(dist,"package.json"),JSON.stringify({type:"module"})+"\n");
await mkdir(resolve(dist,"vendor"),{recursive:true});
await copyFile(resolve(root,"node_modules/exceljs/dist/exceljs.min.js"),resolve(dist,"vendor/exceljs.min.js"));
await writeFile(resolve(pwa,"icon-192.png"),icon(192));await writeFile(resolve(pwa,"icon-512.png"),icon(512));await writeFile(resolve(pwa,"icon-maskable.png"),icon(512,true));
const paths=[...fixed,...await files(dist,"dist-web"),"dist-web/pwa/icon-192.png","dist-web/pwa/icon-512.png","dist-web/pwa/icon-maskable.png"].sort();
const assets=Object.fromEntries(await Promise.all(paths.map(async path=>["/"+path,sha(await readFile(resolve(root,sourcePath(path))))])));
const template=await readFile(resolve(root,"scripts/sw-template.js"),"utf8");
const version=sha(JSON.stringify(assets)+template).slice(0,32);
const worker=template.replace("/*__BUILD__*/",JSON.stringify(version)).replace("/*__ASSETS__*/",JSON.stringify(assets));
await writeFile(resolve(pwa,"sw.js"),worker);
console.log("PWA build "+version+"; "+paths.length+" hashed static assets.");
