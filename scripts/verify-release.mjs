// Standalone Node verifier: no install, network, credentials or project imports.
import {readFile,readdir,lstat,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {resolve,dirname} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
export const releaseManifestName="RELEASE-INTEGRITY.json";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const safeName=path=>typeof path==="string"&&path.length<=240&&path.split("/").every(part=>/^[A-Za-z0-9_.-]+$/.test(part)&&part!=="."&&part!==".."&&!part.endsWith(".")&&!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
const isBuild=value=>typeof value==="string"&&/^[a-f0-9]{32}$/.test(value);
async function inventory(root){
    const files={},dirs=new Set(),seen=new Set();
    if(!(await lstat(root)).isDirectory())throw Error("Release root must be a regular directory");
    async function walk(prefix=""){
        for(const name of (await readdir(resolve(root,prefix))).sort()){
            const path=prefix?prefix+"/"+name:name;
            if(!safeName(path)||seen.has(path.toLowerCase()))throw Error("Unsafe or duplicate release path");
            seen.add(path.toLowerCase());
            const full=resolve(root,path),stat=await lstat(full);
            if(stat.isSymbolicLink())throw Error("Symbolic link rejected: "+path);
            if(stat.isDirectory()){dirs.add(path);await walk(path);continue;}
            if(!stat.isFile())throw Error("Non-regular release file: "+path);
            if(path===releaseManifestName)continue;
            const bytes=await readFile(full);files[path]={bytes:bytes.length,sha256:hash(bytes)};
        }
    }
    await walk();
    const expectedDirs=new Set();
    for(const path of Object.keys(files)){let parent=path;while(parent.includes("/")){parent=parent.slice(0,parent.lastIndexOf("/"));expectedDirs.add(parent);}}
    if([...dirs].some(path=>!expectedDirs.has(path)))throw Error("Unexpected empty release directory");
    return Object.fromEntries(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0));
}
function validate(value){
    if(!value||Object.keys(value).length!==3||value.formatVersion!==1||!isBuild(value.build)||!value.files||typeof value.files!=="object"||Array.isArray(value.files))throw Error("Invalid release manifest");
    const entries=Object.entries(value.files);
    if(!entries.length||entries.length>3000||new Set(entries.map(([p])=>p.toLowerCase())).size!==entries.length)throw Error("Invalid release inventory");
    for(const [path,file] of entries){if(!safeName(path)||path===releaseManifestName||!file||Object.keys(file).length!==2||!Number.isSafeInteger(file.bytes)||file.bytes<0||!digest(file.sha256))throw Error("Invalid release entry");}
    return value;
}
export async function createReleaseManifest(root,build){
    const value=validate({formatVersion:1,build,files:await inventory(root)});
    const bytes=JSON.stringify(value,null,2)+"\n";
    await writeFile(resolve(root,releaseManifestName),bytes,{flag:"wx"});
    return {manifest:value,manifestDigest:hash(bytes)};
}
export async function verifyRelease(root,expectedDigest){
    if(expectedDigest!==undefined&&!digest(expectedDigest))throw Error("Expected a 64-character lowercase SHA-256 digest");
    const location=resolve(root,releaseManifestName);
    if(!(await lstat(location)).isFile())throw Error("Release manifest must be a regular file");
    const raw=await readFile(location),manifestDigest=hash(raw);
    if(expectedDigest!==undefined&&expectedDigest!==manifestDigest)throw Error("Trusted manifest SHA-256 mismatch");
    const manifest=validate(JSON.parse(raw.toString("utf8"))),actual=await inventory(root);
    const expectedPaths=Object.keys(manifest.files).sort(),actualPaths=Object.keys(actual).sort();
    if(JSON.stringify(expectedPaths)!==JSON.stringify(actualPaths))throw Error("Missing or unexpected release files");
    for(const path of expectedPaths){
        const expected=manifest.files[path],observed=actual[path];
        if(expected.bytes!==observed.bytes||expected.sha256!==observed.sha256)throw Error("Release digest mismatch: "+path);
    }
    return {manifest,manifestDigest,anchored:expectedDigest!==undefined};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
    try{
        const args=process.argv.slice(2);let root=dirname(fileURLToPath(import.meta.url)),expected;
        if(args[0]&&!args[0].startsWith("--"))root=resolve(args.shift());
        if(args[0]==="--expect"&&args.length===2){expected=args[1];args.length=0;}
        if(args.length)throw Error("Usage: node Verify-MafiKO.mjs [release-directory] [--expect trusted-sha256]");
        const result=await verifyRelease(root,expected);
        console.log("MafiKO integrity PASS: "+Object.keys(result.manifest.files).length+" files; build "+result.manifest.build);
        console.log("Manifest SHA-256: "+result.manifestDigest);
        if(!result.anchored)console.log("Self-consistency only; compare the manifest SHA-256 against a separately trusted value. No signature verified.");
    }catch(error){console.error("MafiKO integrity FAIL: "+error.message);process.exitCode=1;}
}
