const button=document.getElementById("repair-shell"),status=document.getElementById("repair-result");
button.onclick=async()=>{
    if(!confirm("Save your work and close all other MafiKO windows first. Repair static app cache only?"))return;
    button.disabled=true;
    try{
        const registration=await navigator.serviceWorker.getRegistration("/");
        if(registration)await registration.unregister();
        for(const name of await caches.keys())if(name.startsWith("mafiko-shell-v1-"))await caches.delete(name);
        status.textContent="Đã sửa bộ nhớ đệm. Đóng cửa sổ này rồi mở lại MafiKO. / Shell cache repaired. Close this window and reopen MafiKO.";
    }catch{status.textContent="Không thể sửa bộ nhớ đệm. / Could not repair app cache.";button.disabled=false;}
};
