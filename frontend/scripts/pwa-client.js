// Offline readiness concerns the static app shell, never remote sync.
export function initPwa(language){
    const en=language==="en",say=(vi,english)=>en?english:vi;
    const local=["127.0.0.1","localhost","[::1]"].includes(location.hostname);
    // Set by the installed Android/iPhone app, which carries every file and needs no service worker.
    const native=Boolean(document.documentElement.dataset.native);
    const standalone=matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
    // Quiet by default; opens by itself only when an update or a problem needs attention.
    const panel=document.createElement("details");panel.className="pwa-panel";panel.id="pwa-panel";
    const title=document.createElement("summary");title.textContent=say("Ứng dụng ngoại tuyến và cập nhật","Offline app and updates");
    const status=document.createElement("p");status.id="pwa-status";status.setAttribute("role","status");
    const actions=document.createElement("div");actions.className="actions";
    const button=(id,text)=>{const b=document.createElement("button");b.type="button";b.id=id;b.textContent=text;actions.append(b);return b;};
    const install=button("pwa-install",say("Cài đặt ứng dụng","Install app"));install.hidden=true;
    const check=button("pwa-check",say("Kiểm tra cập nhật","Check for updates"));check.disabled=true;
    const repair=button("pwa-repair",say("Sửa bộ nhớ đệm","Repair app cache"));repair.disabled=true;
    const persist=button("pwa-persist",say("Bảo vệ lưu trữ local","Request persistent storage"));
    persist.hidden=!navigator.storage?.persist;
    const persistence=document.createElement("p");persistence.id="pwa-persistence";persistence.setAttribute("role","status");
    const hint=document.createElement("small");hint.textContent=say("Cài đặt qua menu trình duyệt nếu có hỗ trợ. Dữ liệu vẫn nằm trên thiết bị này; không có đồng bộ đám mây.","Install from the browser menu when supported. Data remains on this device; no cloud sync.");
    const installHelp=document.createElement("details");installHelp.id="pwa-install-help";
    const summary=document.createElement("summary");summary.textContent=say("Cài trên điện thoại / máy tính","Install on phone / computer");
    const instructions=document.createElement("p");instructions.textContent=standalone?say("Đang chạy ở chế độ ứng dụng độc lập.","Running as a standalone app."):say("Android: Chrome → menu → Cài đặt ứng dụng. iPhone: Safari → Chia sẻ → Thêm vào màn hình chính, bật Mở dưới dạng ứng dụng web nếu có. Máy tính: dùng nút cài đặt của trình duyệt.","Android: Chrome → menu → Install app. iPhone: Safari → Share → Add to Home Screen; enable Open as Web App if available. Desktop: use the browser install option.");
    const device=document.createElement("p");device.textContent=local?say("Địa chỉ 127.0.0.1 chỉ dành cho thiết bị hiện tại. Điện thoại cần bản PWA trên một origin HTTPS riêng.","127.0.0.1 only addresses this device. A phone needs the PWA on a separate HTTPS origin."):say("Dữ liệu ở origin này độc lập với PC. Dùng bản sao mã hóa để chuyển sổ; khôi phục sẽ thay thế sổ hiện tại.","Data on this origin is separate from the PC. Transfer an encrypted backup; restoring replaces the current ledger.");
    installHelp.append(summary,instructions,device);panel.append(title,status,actions,persistence,hint,installHelp);(document.querySelector("#system-tools-body")??document.querySelector("main"))?.append(panel);
    let deferred,registration,failed=false;
    if(native){
        title.textContent=say("Ứng dụng trên điện thoại","Phone app");status.dataset.state="native";
        status.textContent=say("Toàn bộ ứng dụng nằm trên máy và chạy không cần mạng. Muốn cập nhật, cài đè file mới; đừng gỡ ứng dụng vì sẽ mất sổ.","The whole app is on this device and works without a network. To update, install the new file over it; removing the app deletes the ledger.");
        check.hidden=repair.hidden=persist.hidden=installHelp.hidden=true;
        hint.textContent=say("Đăng nhập Google để dùng chung sổ với PC. Không đăng nhập thì sổ chỉ nằm trên máy này; hãy sao lưu thường xuyên.","Sign in with Google to share the ledger with your PC. Without it, the ledger is only on this device; back up often.");
        return;
    }
    const supported=isSecureContext&&"serviceWorker" in navigator;
    function render(){
        let state,text;
        if(!supported){state="unsupported";text=say("Trình duyệt hoặc origin không hỗ trợ chế độ ngoại tuyến.","Offline mode is unavailable in this browser or origin.");}
        else if(registration?.waiting){state="update";text=say("Có bản mới. Lưu công việc, đóng tất cả cửa sổ MafiKO rồi mở lại để cập nhật.","Update ready. Save your work, close every MafiKO window, then reopen to update.");}
        else if(navigator.serviceWorker.controller){state="ready";text=navigator.onLine?say("Bộ ứng dụng đã sẵn sàng dùng ngoại tuyến.","App shell ready for offline use."):say("Đang ngoại tuyến. Dữ liệu được lưu trên thiết bị.","Offline. Data is saved on this device.");}
        else if(registration?.active){state="reload";text=say("Đã tải bộ ứng dụng. Mở lại trang để bật chế độ ngoại tuyến.","App shell downloaded. Reopen the page to enable offline use.");}
        else if(failed){state="error";text=local?say("Chưa chuẩn bị được chế độ ngoại tuyến. Kết nối server rồi thử lại.","Offline setup failed. Connect to the server and retry."):say("Chưa chuẩn bị được chế độ ngoại tuyến. Kết nối Internet rồi thử lại.","Offline setup failed. Connect to the internet and retry.");}
        else{state="preparing";text=say("Đang chuẩn bị bộ ứng dụng ngoại tuyến…","Preparing offline app shell…");}
        if(status.dataset.state!==state&&(state==="update"||state==="error")){panel.open=true;const tools=panel.closest("#system-tools");if(tools)tools.open=true;}
        status.dataset.state=state;status.textContent=text+(failed&&state==="ready"&&navigator.onLine?(local?say(" Chưa kiểm tra được bản mới; hãy bật server."," Could not check for updates; start the local server."):say(" Chưa kiểm tra được bản mới; hãy kết nối Internet."," Could not check for updates; reconnect to the internet.")):"");
        check.disabled=!supported;repair.disabled=!registration;
    }
    window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();deferred=event;install.hidden=false;});
    window.addEventListener("appinstalled",()=>{deferred=undefined;install.hidden=true;});
    install.onclick=async()=>{const prompt=deferred;if(!prompt)return;deferred=undefined;install.hidden=true;try{await prompt.prompt();}catch{/* Browser menu remains available. */}};
    function showPersistence(granted){
        persistence.textContent=granted?say("Trình duyệt đã cấp lưu trữ bền vững; vẫn cần backup.","Browser granted persistent storage; backups are still necessary."):say("Chưa có bảo đảm lưu trữ bền vững. Hãy tạo backup.","Persistent storage is not granted. Keep a backup.");
        if(granted)persist.hidden=true;
    }
    if(navigator.storage?.persisted)void navigator.storage.persisted().then(showPersistence).catch(()=>{});
    persist.onclick=async()=>{persist.disabled=true;try{showPersistence(await navigator.storage.persist());}catch{persistence.textContent=say("Không thể yêu cầu lưu trữ bền vững.","Could not request persistent storage.");}finally{persist.disabled=false;}};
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
    repair.onclick=()=>{
        if(!window.confirm(local?say("Đã lưu công việc và bật server local? Mở trang sửa bộ nhớ đệm; không xóa sổ.","Saved your work and started the local server? Open the cache repair page; ledger data is not deleted."):say("Đã lưu công việc và kết nối Internet? Mở trang sửa bộ nhớ đệm; không xóa sổ.","Saved your work and reconnected to the internet? Open cache repair; ledger data is not deleted.")))return;
        location.assign("/offline-repair.html");
    };
    window.addEventListener("online",render);window.addEventListener("offline",render);
    navigator.serviceWorker.addEventListener("controllerchange",render);
    render();void connect();
}
