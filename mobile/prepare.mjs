// Copy the verified static release into a wrapper. Usage: node mobile/prepare.mjs <target directory>
import {cpSync,existsSync,mkdirSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
const root=resolve(dirname(fileURLToPath(import.meta.url)),".."),source=resolve(root,"dist/mobile-deploy/public");
if(!process.argv[2])throw Error("Target directory required");
if(!existsSync(source))throw Error("Run npm run package:mobile first");
const target=resolve(process.argv[2]),www=resolve(target,"www");
rmSync(www,{recursive:true,force:true});mkdirSync(target,{recursive:true});
// Hosting rules and the service worker have no use inside an installed app.
const skip=new Set(["_headers","_redirects","sw.js"].map(name=>resolve(source,name)));
cpSync(source,www,{recursive:true,filter:path=>!skip.has(path)});
cpSync(resolve(root,"mobile/native-bridge.js"),resolve(www,"native-bridge.js"));
// The wrappers send exactly the security headers of the hosted release.
const headers=Object.fromEntries(readFileSync(resolve(source,"_headers"),"utf8").split("\n").filter(line=>line.startsWith("  ")).map(line=>{const at=line.indexOf(": ");return [line.slice(2,at),line.slice(at+2)];}));
if(!headers["Content-Security-Policy"]?.includes("default-src 'self'"))throw Error("Security headers missing");
writeFileSync(resolve(target,"headers.json"),JSON.stringify(headers));
console.log("Native web bundle ready: "+www);
