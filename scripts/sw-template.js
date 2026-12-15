// Generated into dist-web/pwa/sw.js. No financial records are cached here.
const BUILD = /*__BUILD__*/;
const ASSETS = /*__ASSETS__*/;
const PREFIX="mafiko-shell-v1-";
const CACHE=PREFIX+BUILD;
const ROOT=self.location.origin;
const key=path=>ROOT+path;
const hex=buffer=>Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,"0")).join("");
self.addEventListener("install",event=>{
    event.waitUntil((async()=>{
        const cache=await caches.open(CACHE);
        try{
            // Verify each response against the build before making this worker eligible.
            // A partially updated server or failed network must leave the old worker intact.
            const paths=Object.keys(ASSETS);
            for(let i=0;i<paths.length;i+=8){
                const results=await Promise.allSettled(paths.slice(i,i+8).map(async path=>{
                    const response=await fetch(key(path),{cache:"reload",credentials:"same-origin",redirect:"error"});
                    if(!response.ok||response.type!=="basic"||hex(await crypto.subtle.digest("SHA-256",await response.clone().arrayBuffer()))!==ASSETS[path])
                        throw new Error("Invalid shell asset: "+path);
                    await cache.put(key(path),response);
                }));
                const failure=results.find(result=>result.status==="rejected");
                if(failure)throw failure.reason;
            }
        }catch(error){await caches.delete(CACHE);throw error;}
        // Intentionally no skipWaiting. All old windows must close before an update activates.
    })());
});
self.addEventListener("activate",event=>{
    event.waitUntil((async()=>{
        for(const name of await caches.keys())if(name.startsWith(PREFIX)&&name!==CACHE)await caches.delete(name);
        // No clients.claim: never switch an already-loaded document to a different shell.
    })());
});
self.addEventListener("fetch",event=>{
    const req=event.request,url=new URL(req.url);
    if(req.method!=="GET"||url.origin!==ROOT)return;
    const path=url.pathname==="/"?"/index.html":url.pathname;
    if(!Object.hasOwn(ASSETS,path)||url.search&&req.mode!=="navigate")return;
    event.respondWith((async()=>{
        const cache=await caches.open(CACHE);
        const response=await cache.match(key(path));
        if(response)return response;
        // Never mix unverified assets from a newer build with the active shell.
        if(req.mode==="navigate")return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MafiKO recovery</title><h1>MafiKO offline cache incomplete</h1><p>Reconnect to the installation origin (local server or HTTPS) and <a href="/offline-repair.html">repair the app shell</a>. Do not clear site data.</p><p>Kết nối nguồn cài đặt rồi sửa bộ nhớ đệm. Không xóa dữ liệu trình duyệt.</p></html>',{status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; base-uri 'none'; frame-ancestors 'none'","X-Frame-Options":"DENY"}});
        return new Response("MafiKO shell asset unavailable.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"}});
    })());
});
