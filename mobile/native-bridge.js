// Injected by the Android and iOS wrappers before every page script. It is not part
// of the web release. The web app keeps using ordinary download links and dialogs.
(function(){
    "use strict";
    const root=document.documentElement,android=window.MafikoNative,ios=window.webkit?.messageHandlers?.mafiko;
    if(!android&&!ios)return;
    root.dataset.native=android?"android":"ios";
    // A web view cannot download a blob: link, so hand the bytes to the system file picker.
    const blobs=new Map(),create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
    URL.createObjectURL=object=>{const url=create(object);if(object instanceof Blob)blobs.set(url,object);return url;};
    URL.revokeObjectURL=url=>{blobs.delete(url);revoke(url);};
    function save(link){
        const blob=link.download&&blobs.get(link.href);
        if(!blob)return false;
        const name=link.download,reader=new FileReader();
        reader.onload=()=>{
            const data=String(reader.result).split(",")[1]??"",mime=blob.type||"application/octet-stream";
            if(android)android.save(name,mime,data);else ios.postMessage({type:"save",name,data});
        };
        reader.readAsDataURL(blob);
        return true;
    }
    HTMLAnchorElement.prototype.click=function(){if(!save(this))HTMLElement.prototype.click.call(this);};
    document.addEventListener("click",event=>{
        const link=event.target instanceof Element?event.target.closest("a[download]"):null;
        if(link&&save(link))event.preventDefault();
    },true);
    // Google refuses to sign in inside an app's web view, so the system browser does it.
    let returned="",deliver;
    window.mafikoSignIn={
        open:url=>{if(android)android.signIn(url);else ios.postMessage({type:"signIn",url});},
        onReturn:done=>{deliver=done;const url=android?android.takeSignIn():returned;returned="";if(url)done(url);}
    };
    window.mafikoReturned=url=>{const value=android?android.takeSignIn():url;if(deliver&&value)deliver(value);else returned=value;};
    // Android back closes an open dialog before it leaves the page.
    window.mafikoBack=()=>{
        const dialog=[...document.querySelectorAll("dialog[open]")].at(-1);
        if(dialog){dialog.close();return true;}
        if(!document.body?.classList.contains("nav-open"))return false;
        document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));return true;
    };
    // System bars follow the active theme.
    let last="";
    function report(){
        if(!document.body)return;
        const paint=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
        paint.fillStyle=getComputedStyle(document.body).backgroundColor;paint.fillRect(0,0,1,1);
        const [r,g,b]=paint.getImageData(0,0,1,1).data,color="#"+[r,g,b].map(n=>n.toString(16).padStart(2,"0")).join("");
        const dark=r*.299+g*.587+b*.114<128;
        if(color===last)return;
        last=color;
        if(android)android.theme(color,dark);else ios.postMessage({type:"theme",color,dark});
    }
    new MutationObserver(()=>requestAnimationFrame(report)).observe(root,{attributes:true,attributeFilter:["data-mode","data-season","data-theme"]});
    window.addEventListener("load",report);
})();
