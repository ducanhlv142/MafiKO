// Offline readiness concerns the static app shell, never remote sync.
export function initPwa(language){
    const en=language==="en",say=(vi,english)=>en?english:vi;
    const panel=document.createElement("section");panel.className="pwa-panel";panel.setAttribute("aria-label",say("Ứng dụng ngoại tuyến","Offline app"));
    const title=document.createElement("strong");title.textContent=say("MafiKO ngoại tuyến","MafiKO offline");
    const status=document.createElement("p");status.id="pwa-status";status.setAttribute("role","status");
    const actions=document.createElement("div");actions.className="actions";
    const button=(id,text)=>{const b=document.createElement("button");b.type="button";b.id=id;b.textContent=text;actions.append(b);return b;};
    const install=button("pwa-install",say("Cài đặt ứng dụng","Install app"));install.hidden=true;
    const check=button("pwa-check",say("Kiểm tra cập nhật","Check for updates"));check.disabled=true;
    const repair=button("pwa-repair",say("Sửa bộ nhớ đệm","Repair app cache"));repair.disabled=true;
    const hint=document.createElement("small");hint.textContent=say("Cài đặt qua menu trình duyệt nếu có hỗ trợ. Dữ liệu vẫn nằm trên thiết bị này; không có đồng bộ đám mây.","Install from the browser menu when supported. Data remains on this device; no cloud sync.");
    panel.append(title,status,actions,hint);document.querySelector("main")?.append(panel);
    let deferred,registration,failed=false;
    const supported=isSecureContext&&"serviceWorker" in navigator;
    function render(){
        let state,text;
        if(!supported){state="unsupported";text=say("Trình duyệt hoặc origin không hỗ trợ chế độ ngoại tuyến.","Offline mode is unavailable in this browser or origin.");}
        else if(registration?.waiting){state="update";text=say("Có bản mới. Lưu công việc, đóng tất cả cửa sổ MafiKO rồi mở lại để cập nhật.","Update ready. Save your work, close every MafiKO window, then reopen to update.");}
        else if(navigator.serviceWorker.controller){state="ready";text=navigator.onLine?say("Bộ ứng dụng đã sẵn sàng dùng ngoại tuyến.","App shell ready for offline use."):say("Đang ngoại tuyến. Dữ liệu được lưu trên thiết bị.","Offline. Data is saved on this device.");}
        else if(registration?.active){state="reload";text=say("Đã tải bộ ứng dụng. Mở lại trang để bật chế độ ngoại tuyến.","App shell downloaded. Reopen the page to enable offline use.");}
        else if(failed){state="error";text=say("Chưa chuẩn bị được chế độ ngoại tuyến. Kết nối server rồi thử lại.","Offline setup failed. Connect to the server and retry.");}
        else{state="preparing";text=say("Đang chuẩn bị bộ ứng dụng ngoại tuyến…","Preparing offline app shell…");}
        status.dataset.state=state;status.textContent=text;
        check.disabled=!supported;repair.disabled=!registration;
    }
    window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();deferred=event;install.hidden=false;});
    window.addEventListener("appinstalled",()=>{deferred=undefined;install.hidden=true;});
    install.onclick=async()=>{const prompt=deferred;if(!prompt)return;deferred=undefined;install.hidden=true;try{await prompt.prompt();}catch{/* Browser menu remains available. */}};
    if(!supported){render();return;}
    function watch(reg){
        registration=reg;
        const observe=worker=>worker?.addEventListener("statechange",()=>{if(worker.state==="redundant"&&!reg.active)failed=true;render();});
        observe(reg.installing);
        reg.addEventListener("updatefound",()=>{observe(reg.installing);render();});render();
    }
    async function connect(){
        failed=false;render();
        try{if(!registration)watch(await navigator.serviceWorker.register("/sw.js",{scope:"/",updateViaCache:"none"}));else await registration.update();}
        catch{failed=true;}render();
    }
    check.onclick=()=>void connect();
    repair.onclick=async()=>{
        if(!registration||!window.confirm(say("Đã lưu công việc và bật server local? Thao tác này chỉ hủy đăng ký ứng dụng ngoại tuyến. Đóng tất cả cửa sổ rồi mở lại; không xóa sổ.","Saved your work and started the local server? This only unregisters offline mode. Close all app windows and reopen; ledger data is not deleted.")))return;
        try{await registration.unregister();status.dataset.state="repair";status.textContent=say("Đóng tất cả cửa sổ MafiKO, bật server và mở lại. Không xóa dữ liệu trình duyệt.","Close all MafiKO windows, start the server and reopen. Do not clear browser data.");check.disabled=true;repair.disabled=true;}
        catch{status.textContent=say("Không thể hủy đăng ký. Thử lại.","Unable to unregister. Try again.");}
    };
    window.addEventListener("online",render);window.addEventListener("offline",render);
    navigator.serviceWorker.addEventListener("controllerchange",render);
    render();void connect();
}
