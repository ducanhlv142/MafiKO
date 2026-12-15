import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {readFile,access} from "node:fs/promises";
import {resolve,extname,sep,dirname} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const pages=new Set(["index.html","account-demo.html","transactions.html","budgets.html","loans.html","categories.html","savings.html","goals.html","recurring.html","adjustments.html","history.html","integrity.html","app-shell.css","dashboard.css","theme-init.js","app-bootstrap.js"]);
const types={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".map":"application/json",".svg":"image/svg+xml"};
export function createLocalServer(){
    return createServer(async(req,res)=>{
        try{
            if(req.method!=="GET"&&req.method!=="HEAD"){res.writeHead(405).end();return;}
            const url=new URL(req.url,"http://127.0.0.1");
            const name=decodeURIComponent(url.pathname==="/"?"/index.html":url.pathname).slice(1);
            const path=resolve(root,name);
            const allowed=pages.has(name)||/^assets\/(?:mafiko-mark|finance-orbit|flag-vn|flag-gb)\.svg$/.test(name)||/^dist-web\/[a-zA-Z0-9_/-]+\.(js|js\.map)$/.test(name)||name==="node_modules/exceljs/dist/exceljs.min.js";
            if(!allowed||!path.startsWith(root+sep)){res.writeHead(404).end("Not found");return;}
            const content=await readFile(path);
            // All served files are allowlisted static app assets, never financial records.
            // Revalidate bytes on every request so a rebuild cannot leave stale JS in cache.
            const cacheable=extname(path)!==".html";
            const headers={"Content-Type":types[extname(path)]??"application/octet-stream","Cache-Control":cacheable?"private, no-cache":"no-store","X-Content-Type-Options":"nosniff"};
            if(cacheable){
                const etag='"'+createHash("sha256").update(content).digest("hex")+'"';
                headers.ETag=etag;
                if(req.headers["if-none-match"]?.split(",").map(value=>value.trim()).some(value=>value==="*"||value===etag||value==="W/"+etag)){
                    res.writeHead(304,headers).end();return;
                }
            }
            res.writeHead(200,headers);
            res.end(req.method==="HEAD"?undefined:content);
        }catch{res.writeHead(404).end("Not found");}
    });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
    try{
        await access(resolve(root,"dist-web/presentation/shared/app-shell.js"));
        await access(resolve(root,"dist-web/storage/dashboard-browser.js"));
        const port=Number(process.env.PORT??8000);
        if(!Number.isInteger(port)||port<1||port>65535)throw new Error("Invalid PORT");
        const server=createLocalServer();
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
