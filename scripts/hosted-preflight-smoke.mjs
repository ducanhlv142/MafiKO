import assert from "node:assert/strict";
import {readFile,mkdtemp,cp,rm,writeFile} from "node:fs/promises";
import {resolve,extname,join} from "node:path";
import {tmpdir} from "node:os";
import {verifyRelease} from "./verify-release.mjs";
import {verifyHosted,verifyProvider,validateHostedOrigin} from "./hosted-preflight.mjs";
import {securityHeaders} from "./serve.mjs";
import {parseMobileCloudHtml,mobileCloudCsp} from "./mobile-cloud-config.mjs";

const packageRoot=resolve("dist/mobile-deploy"),manifest=(await verifyRelease(packageRoot)),expectedDigest=manifest.manifestDigest;
const origin="https://mafiko-preview.example",config={url:"https://abcdefghijklmnopqrst.supabase.co",key:"sb_publishable_test123456789"};
const files=Object.keys(manifest.manifest.files).filter(p=>p.startsWith("public/")&&!["public/_headers","public/_redirects"].includes(p));
const publicFiles=new Map(await Promise.all(files.map(async path=>[path.slice(6),await readFile(join(packageRoot,path))])));
const types={".html":"text/html; charset=utf-8",".css":"text/css",".js":"application/javascript",".svg":"image/svg+xml",".webp":"image/webp",".woff2":"font/woff2",".png":"image/png",".webmanifest":"application/manifest+json"};
const actualCloud=parseMobileCloudHtml(publicFiles.get("/mobile-cloud-config.html").toString());
const baseHeaders={...securityHeaders,"Content-Security-Policy":mobileCloudCsp(securityHeaders["Content-Security-Policy"],actualCloud),"Cache-Control":"no-store"};
const fetched=new Set();
function hostMock(change){
    return async(input,options)=>{
        assert.equal(options.method,"GET");assert.equal(options.redirect,"manual");assert.equal(options.credentials,"omit");assert.ok(options.signal);
        const url=new URL(input);assert.equal(url.origin,origin);fetched.add(url.pathname+url.search);
        const altered=change?.(url);if(altered)return altered;
        if(url.pathname==="/")return new Response(null,{status:302,headers:{Location:"/index.html"}});
        const bytes=publicFiles.get(url.pathname);if(!bytes)return new Response("Not found",{status:404});
        return new Response(bytes,{headers:{...baseHeaders,"content-type":types[extname(url.pathname)]}});
    };
}
const run=(fetcher,extra={})=>verifyHosted({origin,packageRoot,expectedDigest,fetcher,...extra});
const pass=await run(hostMock());
assert.equal(pass.assets,publicFiles.size);assert.equal(pass.anchored,true);assert.equal(pass.cloudConfigured,!!actualCloud);
assert.ok(fetched.has("/mobile-cloud.html?state="+"A".repeat(43)+"&code=synthetic-host-check"));
assert.ok(fetched.has("/.env")&&fetched.has("/RELEASE-INTEGRITY.json")&&fetched.has("/api/v1/health"));
for(const bad of ["http://mafiko-preview.example","https://mafiko-preview.example/app","https://user:pass@mafiko-preview.example","https://localhost","https://127.0.0.1","https://mafiko-preview.example/?q=1"])assert.throws(()=>validateHostedOrigin(bad));
let contacted=false;const forbiddenFetcher=async()=>{contacted=true;throw Error("unexpected");};
await assert.rejects(run(forbiddenFetcher,{expectedDigest:undefined}),/trusted release manifest/);
await assert.rejects(run(forbiddenFetcher,{expectedDigest:"0".repeat(64)}),/Trusted manifest SHA-256 mismatch/);
if(!actualCloud)await assert.rejects(run(forbiddenFetcher,{requireCloud:true}),/Cloud is disabled/);
else assert.equal((await run(hostMock(),{requireCloud:true})).cloudConfigured,true);
assert.equal(contacted,false);
const rootRedirect=hostMock(u=>u.pathname==="/"?new Response(null,{status:302,headers:{Location:"https://wrong.example/index.html"}}):null);
await assert.rejects(run(rootRedirect),/same-origin/);
const mutate=(fn,path="/theme-init.js")=>hostMock(u=>{
    if(u.pathname!==path)return null;
    const bytes=Buffer.from(publicFiles.get(path));
    const headers=new Headers({...baseHeaders,"content-type":types[extname(path)]});return fn(bytes,headers,u);
});
await assert.rejects(run(mutate((b,h)=>{b[0]^=1;return new Response(b,{headers:h});})),/bytes differ/);
await assert.rejects(run(mutate((b,h)=>new Response(Buffer.concat([b,Buffer.from("x")]),{headers:h}))),/oversized response/);
await assert.rejects(run(mutate((b,h)=>{h.delete("Content-Security-Policy");return new Response(b,{headers:h});})),/CSP mismatch/);
await assert.rejects(run(mutate((b,h)=>{h.set("Content-Security-Policy",baseHeaders["Content-Security-Policy"]+" connect-src *;");return new Response(b,{headers:h});})),/CSP mismatch/);
await assert.rejects(run(mutate((b,h)=>{h.set("Cache-Control","public, max-age=3600");return new Response(b,{headers:h});})),/no-store missing/);
await assert.rejects(run(mutate((b,h)=>{h.set("Content-Type","text/html");return new Response(b,{headers:h});})),/incorrect MIME/);
await assert.rejects(run(mutate((b,h)=>{h.set("set-cookie","session=synthetic");return new Response(b,{headers:h});})),/unexpected cookie/);
await assert.rejects(run(hostMock(u=>u.pathname==="/mobile-cloud.html"&&u.search?new Response(null,{status:302,headers:{Location:"/mobile-cloud.html"}}):null)),/expected direct HTTP 200/);
await assert.rejects(run(hostMock(u=>u.pathname==="/.env"?new Response("synthetic unexpected exposure"):null)),/expected inaccessible/);
await assert.rejects(run(hostMock(u=>u.pathname==="/mafiko-nonexistent-acceptance.html"?new Response("SPA fallback"):null)),/expected inaccessible/);
const temp=await mkdtemp(join(tmpdir(),"mafiko-host-preflight-"));
try{
    await cp(packageRoot,temp,{recursive:true});await writeFile(join(temp,"public","theme-init.js"),"tampered");
    await assert.rejects(run(forbiddenFetcher,{packageRoot:temp}),/Release digest mismatch/);
    assert.equal(contacted,false);
}finally{await rm(temp,{recursive:true,force:true});}
function providerMock({google=true,anonymous=false,identityStatus=401,ledgerStatus=403,invalid=false,redirect=false}={}){
    return async(input,options)=>{
        const url=new URL(input);assert.equal(url.origin,config.url);assert.equal(options.method,"GET");
        assert.equal(options.redirect,"manual");assert.deepEqual(options.headers,{apikey:config.key});assert.equal(options.credentials,"omit");
        if(url.pathname==="/auth/v1/settings")return redirect?new Response(null,{status:302,headers:{Location:"https://wrong.example"}}):Response.json(invalid?{}:{external:{google,anonymous_users:anonymous},disable_signup:false});
        if(url.pathname==="/auth/v1/user")return new Response(null,{status:identityStatus});
        if(url.pathname==="/rest/v1/mafiko_ledgers"){assert.equal(url.search,"?select=revision&limit=0");return new Response(null,{status:ledgerStatus});}
        throw Error("Unexpected request");
    };
}
const provider=(fetcher,extra={})=>verifyProvider({config,fetcher,...extra});
assert.deepEqual(await provider(providerMock()),{googleEnabled:true,anonymousSignInDisabled:true,anonymousIdentityDenied:true,anonymousLedgerDenied:true,signupEnabled:true});
await assert.rejects(provider(providerMock({google:false})),/Google provider is disabled/);
await assert.rejects(provider(providerMock({anonymous:true})),/Anonymous sign-in/);
await assert.rejects(provider(providerMock({invalid:true})),/Google status/);
await assert.rejects(provider(providerMock({identityStatus:200})),/Anonymous identity/);
await assert.rejects(provider(providerMock({ledgerStatus:200})),/Anonymous ledger/);
await assert.rejects(provider(providerMock({ledgerStatus:404})),/Anonymous ledger/);
await assert.rejects(provider(providerMock({redirect:true})),/expected HTTP 200/);
await assert.rejects(provider(forbiddenFetcher,{config:{url:config.url,key:"sb_secret_test123"}}),/Invalid mobile Supabase/);
assert.equal(contacted,false);
console.log("Hosted preflight smoke PASS: anchored exact assets, HTTPS/root, CSP/MIME/cache, callback routing, private paths, bounded body, no credential forwarding, public provider and anon denial (synthetic HTTP).");
