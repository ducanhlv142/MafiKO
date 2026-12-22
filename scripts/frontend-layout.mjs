// Physical source locations are independent of stable public URLs.
export function sourcePath(publicPath){
    if(publicPath==="sw.js")return "dist-web/pwa/sw.js";
    if(publicPath==="mobile-cloud-config.html")return "dist-web/pwa/mobile-cloud-config.html";
    if(publicPath.startsWith("dist-web/"))return publicPath;
    if(publicPath.startsWith("assets/"))return "frontend/"+publicPath;
    if(/^[a-z-]+\.html$/.test(publicPath))return "frontend/pages/"+publicPath;
    if(/^[a-z-]+\.css$/.test(publicPath))return "frontend/styles/"+publicPath;
    if(/^[a-z-]+\.js$/.test(publicPath))return "dist-web/pwa/public-scripts/"+publicPath;
    if(publicPath==="manifest.webmanifest")return "frontend/manifest.webmanifest";
    throw Error("Unmapped public asset");
}
