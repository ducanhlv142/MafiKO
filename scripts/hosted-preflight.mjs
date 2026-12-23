// Read-only production acceptance from a trusted checkout and verified package.
// No deployment, auth flow creation, account credentials, writes or redirect following.
import {readFile} from "node:fs/promises";
import {resolve,extname} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {verifyRelease} from "./verify-release.mjs";
import {loadAssetManifest} from "./public-assets.mjs";
import {mobileCloudFromEnv,parseMobileCloudHtml,mobileCloudCsp,validateMobileCloud} from "./mobile-cloud-config.mjs";
import {securityHeaders} from "./serve.mjs";

const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const mime={".html":["text/html"],".css":["text/css"],".js":["text/javascript","application/javascript"],".svg":["image/svg+xml"],".webp":["image/webp"],".woff2":["font/woff2","application/font-woff2"],".png":["image/png"],".webmanifest":["application/manifest+json","application/json"]};
const denied=new Set([401,403]);
const missing=new Set([403,404,410]);
const privatePaths=["/.git/config","/.env","/src/domain/finance/money.ts","/frontend/scripts/theme-init.js","/runtime/accounts/cloud-auth.mjs","/scripts/serve.mjs","/package.json","/package-lock.json","/ASSET-INTEGRITY.json","/BUILD-INFO.json","/RELEASE-INTEGRITY.json","/Verify-MafiKO.mjs","/wrangler.json","/_headers","/_redirects","/dist-web/vendor/exceljs.min.js.map","/api/v1/health","/mafiko-nonexistent-acceptance.html"];
export function validateHostedOrigin(input){
    let url;try{url=new URL(input);}catch{throw Error("Supply the dedicated HTTPS site origin");}
    if(url.protocol!=="https:"||url.username||url.password||url.pathname!=="/"||url.search||url.hash||url.hostname==="localhost"||url.hostname.endsWith(".localhost")||!url.hostname.includes(".")||/^\d+(?:\.\d+){3}$/.test(url.hostname))throw Error("Supply the dedicated HTTPS site origin (no path, credentials, query or IP)");
    return url.origin;
}
function cspCanonical(raw){
    if(typeof raw!=="string"||raw.includes(","))throw Error("Missing or multiple CSP policies");
    const directives=new Map();
    for(const part of raw.split(";").map(p=>p.trim()).filter(Boolean)){
        const [name,...values]=part.split(/\s+/);if(directives.has(name))throw Error("Duplicate CSP directive");
        directives.set(name,values.sort().join(" "));
    }
    return JSON.stringify([...directives].sort(([a],[b])=>a.localeCompare(b)));
}
async function get(fetcher,url,label,headers={}){
    try{return await fetcher(url,{method:"GET",headers,redirect:"manual",cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(12000)});}
    catch{throw Error(label+": network/TLS request failed");}
}
async function cancel(response){try{await response.body?.cancel();}catch{}}
async function boundedBytes(response,max,label){
    const reader=response.body?.getReader();if(!reader)throw Error(label+": empty body");
    let total=0;const chunks=[];
    try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw Error(label+": oversized response");}chunks.push(Buffer.from(value));}return Buffer.concat(chunks,total);}
    finally{reader.releaseLock();}
}
function checkHeaders(response,path,expectedHeaders){
    for(const [name,expected] of Object.entries(expectedHeaders)){
        const raw=response.headers.get(name);
        if(name==="Content-Security-Policy"){
            try{if(cspCanonical(raw)!==cspCanonical(expected))throw Error();}catch{throw Error(path+": CSP mismatch");}
        }else if(name==="Cache-Control"){
            if(!raw?.split(",").some(v=>v.trim().toLowerCase()==="no-store"))throw Error(path+": no-store missing");
        }else if(raw?.trim().replace(/\s+/g," ").toLowerCase()!==expected.toLowerCase())throw Error(path+": security header mismatch: "+name);
    }
    if(response.headers.has("set-cookie"))throw Error(path+": unexpected cookie on static origin");
}
export async function verifyHosted({origin,packageRoot=resolve("dist/mobile-deploy"),expectedDigest,requireCloud=false,fetcher=fetch}={}){
    origin=validateHostedOrigin(origin);
    if(!expectedDigest)throw Error("A separately trusted release manifest SHA-256 is required (--expect)");
    const release=await verifyRelease(packageRoot,expectedDigest);
    const publicDir=resolve(packageRoot,"public"),manifest=loadAssetManifest(publicDir,true);
    if(release.manifest.build!==manifest.build)throw Error("Release and asset build IDs differ");
    const cloud=parseMobileCloudHtml(await readFile(resolve(publicDir,"mobile-cloud-config.html"),"utf8"));
    if(requireCloud&&!cloud)throw Error("Cloud is disabled in the verified package; rebuild with publishable configuration");
    const expectedHeaders={...securityHeaders,"Content-Security-Policy":mobileCloudCsp(securityHeaders["Content-Security-Policy"],cloud),"Cache-Control":"no-store"};
    async function asset(name,query=""){
        const path="/"+name,entry=release.manifest.files["public/"+name];
        if(!entry||entry.sha256!==manifest.files[name])throw Error(path+": inconsistent package manifests");
        const response=await get(fetcher,origin+path+query,path);
        try{
            if(response.status!==200)throw Error(path+": expected direct HTTP 200 (no redirects), observed "+response.status);
            const type=response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
            if(!mime[extname(name)]?.includes(type))throw Error(path+": incorrect MIME type");
            checkHeaders(response,path,expectedHeaders);
            const bytes=await boundedBytes(response,entry.bytes,path);
            if(bytes.length!==entry.bytes||sha256(bytes)!==entry.sha256)throw Error(path+": deployed bytes differ from verified package");
        }finally{await cancel(response);}
    }
    // Root routing is fixed, not a wildcard SPA fallback. Check redirects without
    // following them, including an absolute Location on the same origin.
    const root=await get(fetcher,origin+"/","/");
    try{
        const location=root.headers.get("location");
        if(root.status!==302||!location||new URL(location,origin).href!==origin+"/index.html")throw Error("/: expected 302 to the exact same-origin /index.html");
    }finally{await cancel(root);}
    const names=Object.keys(manifest.files);
    // Small batches limit the remote request fan-out; every public runtime byte
    // is checked rather than relying on a sample or a remote manifest.
    for(let i=0;i<names.length;i+=6)await Promise.all(names.slice(i,i+6).map(name=>asset(name)));
    // An inert callback-shaped URL tests host routing only; it is NOT an OAuth
    // authorization or code exchange and does not execute the returned HTML.
    await asset("mobile-cloud.html","?state="+"A".repeat(43)+"&code=synthetic-host-check");
    for(const path of privatePaths){
        const response=await get(fetcher,origin+path,path);
        try{if(!missing.has(response.status))throw Error(path+": expected inaccessible (403/404/410), observed "+response.status);}
        finally{await cancel(response);}
    }
    return {origin,build:manifest.build,assets:names.length,deniedPaths:privatePaths.length,cloudConfigured:!!cloud,anchored:true};
}

// Public Auth metadata and anonymous REST gate only. Never send a service-role
// credential, bearer token, email, password, MFA code, or finance snapshot.
export async function verifyProvider({config,fetcher=fetch}={}){
    const verified=validateMobileCloud(config?.url,config?.key);
    if(!verified)throw Error("Set the project URL and publishable key in the process environment");
    const headers={apikey:verified.key};
    const settings=await get(fetcher,verified.url+"/auth/v1/settings","Auth settings",headers);
    let data;
    try{
        if(settings.status!==200)throw Error("Auth settings: expected HTTP 200, observed "+settings.status);
        try{data=JSON.parse((await boundedBytes(settings,131072,"Auth settings")).toString("utf8"));}catch{throw Error("Auth settings: invalid or oversized response");}
        if(typeof data?.external?.google!=="boolean")throw Error("Auth settings: Google status not available");
        if(!data.external.google)throw Error("Google provider is disabled");
        if(data.external.anonymous_users!==false)throw Error("Anonymous sign-in is enabled or cannot be verified as disabled");
    }finally{await cancel(settings);}
    for(const [path,label] of [["/auth/v1/user","Anonymous identity"],["/rest/v1/mafiko_ledgers?select=revision&limit=0","Anonymous ledger"]]){
        const response=await get(fetcher,verified.url+path,label,headers);
        try{if(!denied.has(response.status))throw Error(label+": expected access denied (401/403), observed "+response.status);}
        finally{await cancel(response);}
    }
    return {googleEnabled:true,anonymousSignInDisabled:true,anonymousIdentityDenied:true,anonymousLedgerDenied:true,signupEnabled:data.disable_signup===false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
    try{
        const args=process.argv.slice(2);
        if(args.length===1&&args[0]==="--provider"){
            const result=await verifyProvider({config:mobileCloudFromEnv()});
            console.log("Provider public preflight PASS: "+JSON.stringify(result));
            console.log("Not verified: Google credentials/callback, CAPTCHA settings, authenticated REST, actual sign-in or sync.");
        }else{
            const origin=args.shift();let expectedDigest,packageRoot,requireCloud=false;
            while(args.length){const flag=args.shift();if(flag==="--expect"&&!expectedDigest)expectedDigest=args.shift();else if(flag==="--package"&&!packageRoot)packageRoot=args.shift();else if(flag==="--require-cloud"&&!requireCloud)requireCloud=true;else throw Error("Invalid arguments");}
            const result=await verifyHosted({origin,expectedDigest,packageRoot,requireCloud});
            console.log("Hosted static preflight PASS: "+JSON.stringify(result));
            console.log("Point-in-time asset/HTTP checks only; actual OAuth, installed device and sync still require acceptance.");
        }
    }catch(error){console.error("Preflight FAIL: "+error.message);console.error("Usage: node scripts/hosted-preflight.mjs https://dedicated.example --expect <trusted-sha256> [--package directory] [--require-cloud] | --provider");process.exitCode=1;}
}
