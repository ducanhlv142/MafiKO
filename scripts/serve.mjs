import {captchaConfig,createCaptcha,serveCaptchaWidget} from "../runtime/accounts/captcha.mjs";
import {createLedgerService} from "../runtime/finance/ledger-store.mjs";
import {cloudConfig,createCloudAuth,flowCookie} from "../runtime/accounts/cloud-auth.mjs";
import {createAccountService} from "../runtime/accounts/account-service.mjs";
import {createInteractiveAi} from "../runtime/ai-interactive.mjs";
import {mobileCloudCsp,parseMobileCloudHtml} from "./mobile-cloud-config.mjs";
import {loadAssetManifest,pathForAsset,readRegularAsset,sha256} from "./public-assets.mjs";
import {spawn} from "node:child_process";
import {handleLocalApi} from "../runtime/local-api.mjs";
import {createSessionStore} from "../runtime/sessions.mjs";
import {createServer} from "node:http";
import {access} from "node:fs/promises";
import {resolve,extname,dirname} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const types={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".svg":"image/svg+xml",".webp":"image/webp",".woff2":"font/woff2",".png":"image/png",".webmanifest":"application/manifest+json"};
export const securityHeaders={
    "Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'self' blob:",
    "X-Frame-Options":"DENY",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer",
    "Permissions-Policy":"camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Resource-Policy":"same-origin",
};
export function createLocalServer({assetRoot=root,workerAtRoot=false,enableApi=!workerAtRoot,enableAi=false,aiOptions={},enableAccounts=false,accountOptions={},cloudOptions,captchaOptions,enableLedger=false,ledgerOptions={}}={}){
    const root=resolve(assetRoot);
    const integrity=loadAssetManifest(root,workerAtRoot);
    // Only the provider named in the verified build may be contacted by the page.
    const contentPolicy=mobileCloudCsp(securityHeaders["Content-Security-Policy"],parseMobileCloudHtml(readRegularAsset(root,pathForAsset(root,"mobile-cloud-config.html",workerAtRoot)).toString("utf8")));
    const sessions=createSessionStore();
    const accounts=enableApi&&enableAccounts?createAccountService(accountOptions):undefined;
    const ledgers=accounts&&enableLedger?createLedgerService(ledgerOptions):undefined;
    const cloud=accounts&&cloudOptions?createCloudAuth(cloudOptions):undefined;
    if(captchaOptions&&(!accounts||captchaOptions.config?.providerSiteKey&&!cloud))throw Error("Turnstile requires account runtime and configured Supabase for provider CAPTCHA");
    const captcha=captchaOptions?createCaptcha(captchaOptions):undefined;
    const ai=enableApi&&enableAi?createInteractiveAi({...aiOptions,sessions}):undefined;
    const server=createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:8192},async(req,res)=>{
        for(const [key,value] of Object.entries(securityHeaders))res.setHeader(key,value);
        res.setHeader("Content-Security-Policy",contentPolicy);
        res.setHeader("Cache-Control","no-store");
        try{
            // Canonical loopback origin only; reject DNS rebinding and cross-origin requests.
            const canonical="127.0.0.1:"+req.socket.localPort;
            if(captcha&&serveCaptchaWidget(req,res,canonical,captcha))return;
            // Stable desktop CSP for offline-cached pages, even if settings change later.
            // The alias rejects every request when the widget is not configured; external scripts remain forbidden.
            if(accounts)res.setHeader("Content-Security-Policy",contentPolicy.replace("frame-src 'none';", "frame-src http://localhost:"+req.socket.localPort+";"));
            // Only this exact top-level GET may cross origins; the Lax flow cookie and PKCE bind it.
            if(cloud&&req.headers.host===canonical&&req.method==="GET"&&req.url?.startsWith("/api/v1/account/callback?")&&(!req.headers["sec-fetch-mode"]||req.headers["sec-fetch-mode"]==="navigate")&&(!req.headers["sec-fetch-dest"]||req.headers["sec-fetch-dest"]==="document")){
                try{
                    const result=await cloud.finishGoogle(flowCookie(req.headers.cookie),new URL(req.url,"http://"+canonical).searchParams,canonical);
                    // Cross-site navigation cannot inspect the Strict account cookie.
                    // Stage the verified identity; a same-origin POST checks it.
                    res.writeHead(303,{Location:"/index.html?account=ready&receipt="+result.receipt}).end();
                }catch{res.writeHead(303,{Location:"/index.html?account=failed"}).end();}
                return;
            }
            // Google returns here from another site. This is one static page; it ignores any
            // request that does not match the sign-in it started itself (state and PKCE).
            const signInReturn=req.method==="GET"&&req.url?.split("?")[0]==="/welcome.html"&&req.headers["sec-fetch-mode"]==="navigate"&&req.headers["sec-fetch-dest"]==="document";
            if(req.headers.host!==canonical||req.headers["sec-fetch-site"]==="cross-site"&&!signInReturn||
                (req.headers.origin!==undefined&&req.headers.origin!=="http://"+canonical)){
                res.writeHead(403).end("Forbidden");return;
            }
            if(!req.url?.startsWith("/")||req.url.startsWith("//")||req.url.includes("\\")||/%(?:2e|2f|5c|00)/i.test(req.url.split("?")[0])){
                res.writeHead(404).end("Not found");return;
            }
            const url=new URL(req.url,"http://127.0.0.1");
            if(enableApi&&url.pathname.startsWith("/api/")){await handleLocalApi(req,res,url,canonical,sessions,ai,accounts,cloud,ledgers,captcha);return;}
            if(req.method!=="GET"&&req.method!=="HEAD"){res.writeHead(405,{Allow:"GET, HEAD"}).end();return;}
            const name=decodeURIComponent(url.pathname==="/"?"/index.html":url.pathname).slice(1);

            // No wildcard serving: only the exact verified build inventory.
            if(!Object.hasOwn(integrity.files,name)){res.writeHead(404).end("Not found");return;}
            let content;
            try{
                content=readRegularAsset(root,pathForAsset(root,name,workerAtRoot));
                if(sha256(content)!==integrity.files[name])throw Error("Asset changed");
            }catch{res.writeHead(503).end("Build integrity check failed. Rebuild MafiKO.");return;}
            // Check bytes even for conditional/HEAD requests. Never serve a
            // modified or merely plausible-looking generated file.
            const cacheable=extname(name)!==".html"&&name!=="sw.js"&&name!=="manifest.webmanifest";
            const headers={"Content-Type":types[extname(name)]??"application/octet-stream","Cache-Control":cacheable?"private, no-cache":"no-store","X-Content-Type-Options":"nosniff"};
            if(name==="sw.js")headers["Service-Worker-Allowed"]="/";
            if(cacheable){
                const etag='"'+integrity.files[name]+'"';
                headers.ETag=etag;
                if(req.headers["if-none-match"]?.split(",").map(value=>value.trim()).some(value=>value==="*"||value===etag||value==="W/"+etag)){
                    res.writeHead(304,headers).end();return;
                }
            }
            res.writeHead(200,headers);
            res.end(req.method==="HEAD"?undefined:content);
        }catch{res.writeHead(404).end("Not found");}
    });
    server.on("close",()=>{cloud?.close();void ai?.close();void accounts?.close().catch(()=>{});void ledgers?.close().catch(()=>{});});return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
    try{
        await access(resolve(root,"dist-web/presentation/shared/app-shell.js"));
        await access(resolve(root,"dist-web/storage/dashboard-browser.js"));
        await access(resolve(root,"dist-web/pwa/sw.js"));
        const port=Number(process.env.PORT??8000);
        if(!Number.isInteger(port)||port<1||port>65535)throw new Error("Invalid PORT");
        let config;try{config=cloudConfig();}catch{console.warn("MafiKO: invalid optional Supabase configuration; cloud sign-in disabled.");}
        const captchaSettings=captchaConfig();
        const server=createLocalServer({captchaOptions:captchaSettings?{config:captchaSettings}:undefined,enableAi:process.argv.includes("--experimental-ai"),enableAccounts:true,enableLedger:true,cloudOptions:config?{config}:undefined});
        server.on("error",error=>{console.error("MafiKO: "+error.message+" (stop the old server first)");process.exitCode=1;});
        server.listen(port,"127.0.0.1",()=>{
            const url="http://127.0.0.1:"+port;
            console.log("MafiKO is ready: "+url);
            if(process.argv.includes("--open")&&process.platform==="win32"){
                const browser=spawn("rundll32.exe",["url.dll,FileProtocolHandler",url],{stdio:"ignore",windowsHide:true});
                browser.on("error",()=>console.warn("Could not open browser automatically. Open "+url));
                browser.on("exit",code=>{if(code!==0)console.warn("Open "+url+" in your browser.");});
            }
        });
    }catch(error){console.error("MafiKO startup failed. Run npm run build first.",error.message);process.exitCode=1;}
}
