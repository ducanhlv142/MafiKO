// One exact inventory for build, package and runtime. Source filenames and
// identities/finance data are never inferred from an HTTP request.
import {readFileSync,lstatSync,realpathSync,readdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {resolve,relative,dirname,isAbsolute,sep} from "node:path";
import {sourcePath} from "./frontend-layout.mjs";
import {kuvkoPublicAssets} from "./kuvko-brand.mjs";
export const rootScripts=Object.freeze(["theme-init.js","app-bootstrap.js","pwa-client.js","runtime-client.js","offline-repair.js"]);
// Binary assets are covered by digests and the exact inventory, not the text secret scan.
export const isBinaryAsset=name=>/\.(?:png|webp|woff2)$/.test(name);
export const fontAssets=Object.freeze([...["latin","vietnamese"].flatMap(set=>[400,600,700].map(weight=>"assets/be-vietnam-pro-"+set+"-"+weight+".woff2")),"assets/mafiko-numerals.woff2"]);
export const recoveryAssets=Object.freeze(["offline-repair.html","offline-repair.js"]);
export const precacheFixed=Object.freeze(["index.html","welcome.html","mind.html","mobile-cloud.html","mobile-cloud-config.html","account-demo.html","transactions.html","budgets.html","loans.html","categories.html","savings.html","goals.html","recurring.html","adjustments.html","history.html","integrity.html","themes.css","app-shell.css","dashboard.css","mind.css","welcome.css","motion.css",...rootScripts.filter(p=>p!=="offline-repair.js"),"manifest.webmanifest","assets/mafiko-mark.svg","assets/finance-orbit.svg","assets/christmas-banner.webp","assets/flag-vn.svg","assets/flag-gb.svg",...fontAssets,...kuvkoPublicAssets,"dist-web/vendor/exceljs.min.js","dist-web/pwa/icon-192.png","dist-web/pwa/icon-512.png","dist-web/pwa/icon-maskable.png"]);
export const assetManifestName="ASSET-INTEGRITY.json";
export const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
export const isDigest=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const compiledPattern=/^dist-web\/(?:application|domain|infrastructure|presentation|storage)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.js$/;
export const allowedPublicName=name=>precacheFixed.includes(name)||recoveryAssets.includes(name)||name==="sw.js"||compiledPattern.test(name);
export function walkRegularFiles(root,prefix=""){
    const result=[];
    for(const name of readdirSync(resolve(root,prefix)).sort()){
        const path=prefix?prefix+"/"+name:name,stat=lstatSync(resolve(root,path));
        if(stat.isSymbolicLink())throw Error("Symbolic link in build inventory: "+path);
        if(stat.isDirectory())result.push(...walkRegularFiles(root,path));
        else if(stat.isFile())result.push(path);
        else throw Error("Non-regular build file: "+path);
    }
    return result;
}
export function compiledNames(root){
    const names=walkRegularFiles(resolve(root,"src")).filter(path=>path.endsWith(".ts")&&!path.endsWith(".demo.ts")&&!path.endsWith(".d.ts")).map(path=>"dist-web/"+path.slice(0,-3)+".js").sort();
    if(!names.length||names.some(path=>!compiledPattern.test(path))||new Set(names.map(x=>x.toLowerCase())).size!==names.length)throw Error("Unsupported compiled module inventory");
    return names;
}
export function verifyCompilerOutput(root){
    const actual=walkRegularFiles(resolve(root,"dist-web")).map(path=>"dist-web/"+path).sort(),expected=compiledNames(root);
    if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error("Compiler output differs from exact TypeScript module inventory");
    return expected;
}
export function createAssetManifest(build,files){
    const result={formatVersion:1,build,files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0))};
    return validateAssetManifest(result);
}
export function validateAssetManifest(value){
    if(!value||Object.keys(value).length!==3||value.formatVersion!==1||typeof value.build!=="string"||!/^[a-f0-9]{32}$/.test(value.build)||!value.files||typeof value.files!=="object"||Array.isArray(value.files))throw Error("Invalid asset integrity manifest");
    const entries=Object.entries(value.files);
    if(entries.length>2000||entries.some(([name,digest])=>!allowedPublicName(name)||!isDigest(digest))||new Set(entries.map(([name])=>name.toLowerCase())).size!==entries.length)throw Error("Invalid public asset inventory");
    for(const name of [...precacheFixed,...recoveryAssets,"sw.js"])if(!Object.hasOwn(value.files,name))throw Error("Missing required public asset: "+name);
    return Object.freeze({...value,files:Object.freeze({...value.files})});
}
export function pathForAsset(root,name,workerAtRoot=false){
    return resolve(root,workerAtRoot?name:sourcePath(name));
}
// Check the real path as well as the final leaf: a symlink cannot serve a
// sibling file, unexpected source, or a file outside the selected root.
export function readRegularAsset(root,path){
    const base=realpathSync(root),actual=realpathSync(path),rel=relative(base,actual);
    if(!rel||rel===".."||rel.startsWith(".."+sep)||isAbsolute(rel)||!lstatSync(path).isFile())throw Error("Non-regular or out-of-root public asset");
    return readFileSync(actual);
}
export function loadAssetManifest(root,workerAtRoot=false){
    const location=workerAtRoot?resolve(dirname(root),assetManifestName):resolve(root,"dist-web/pwa",assetManifestName);
    const manifest=validateAssetManifest(JSON.parse(readFileSync(location,"utf8")));
    if(!workerAtRoot){
        const expected=[...precacheFixed,...recoveryAssets,"sw.js",...compiledNames(root)].sort();
        if(JSON.stringify(Object.keys(manifest.files).sort())!==JSON.stringify(expected))throw Error("Desktop build inventory mismatch");
    }
    for(const [name,digest] of Object.entries(manifest.files)){
        if(sha256(readRegularAsset(root,pathForAsset(root,name,workerAtRoot)))!==digest)throw Error("Asset digest mismatch: "+name);
    }
    return manifest;
}
