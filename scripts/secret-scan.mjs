// Heuristic leak gate, not a full secret scanner. Never print matched values.
import {readFileSync,lstatSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
const rules=[
    ["private-key",/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
    ["supabase-secret",/\bsb_secret_[A-Za-z0-9_-]{24,}\b/],
    ["github-token",/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
    ["openai-secret",/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/],
    ["stripe-secret",/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}\b/],
    ["aws-access-key",/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
    ["google-oauth-secret",/\bGOCSPX-[A-Za-z0-9_-]{20,}\b/],
    ["google-api-key",/\bAIza[A-Za-z0-9_-]{35}\b/]
];
export function assertNoSecrets(path,text,{publicAsset=false}={}){
    for(const [rule,pattern] of rules)if(pattern.test(text))throw Error("Potential secret ("+rule+") in "+path);
    // Legacy Supabase service-role keys and bearer JWTs with credentials are
    // not allowed in release files. Never decode or log the actual values.
    for(const match of text.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\b/g)){
        try{
            const payload=JSON.parse(Buffer.from(match[0].split(".")[1],"base64url").toString("utf8"));
            if(payload?.role==="service_role"||publicAsset&&payload?.role!=="anon")throw Error("Potential private JWT in "+path);
        }catch(error){if(error.message==="Potential private JWT in "+path)throw error;}
    }
    if(publicAsset&&/\/\/[#@]\s*sourceMappingURL\s*=|\/\*[#@]\s*sourceMappingURL\s*=/.test(text))throw Error("Source map reference in "+path);
}
export function assertSafeTrackedName(path){
    const normalized=path.toLowerCase(),base=normalized.split("/").at(-1);
    if(normalized.split("/").some(p=>[".git",".mafiko",".mafiko-ai",".wrangler","backups","exports","node_modules","dist","dist-web","coverage","ui-smoke"].includes(p))||base.startsWith(".env")&&base!==".env.example"||/\.(?:pem|key|p12|pfx|sqlite3?|db)(?:-.*)?$/.test(base)||/^(?:mafiko-|backup-).*\.json$/.test(base))throw Error("Sensitive or generated path tracked: "+path);
}
export function scanTracked(root){
    const files=execFileSync("git",["ls-files","-z"],{cwd:root,maxBuffer:5*1024*1024}).toString("utf8").split("\0").filter(Boolean);
    for(const path of files){
        assertSafeTrackedName(path);
        const full=resolve(root,path);
        if(!lstatSync(full).isFile())throw Error("Non-regular tracked file: "+path);
        const bytes=readFileSync(full);
        // UTF-8/text only; binary files are subject to path/inventory checks.
        if(!bytes.includes(0))assertNoSecrets(path,bytes.toString("utf8"));
    }
    return files.length;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
    const root=fileURLToPath(new URL("../",import.meta.url));
    console.log("Tracked leak gate PASS: "+scanTracked(root)+" files (heuristics only; no secret values logged).");
}
