import {activeProfile,isAccountActive} from "../../storage/active-account.js";
export function isSharedWorkspace(search:string):boolean{return new URLSearchParams(search).get("workspace")==="shared";}
export function workspaceHref(href:string,shared:boolean):string{
    const url=new URL(href,"http://127.0.0.1/");
    if(shared)url.searchParams.set("workspace","shared");else url.searchParams.delete("workspace");
    return url.pathname+url.search+url.hash;
}
export function mountWorkspaceMode(language:"vi"|"en",shared:boolean){
    const main=document.querySelector("main");if(!main)return;
    const bar=document.createElement("section");bar.className="pwa-panel";bar.id="workspace-mode";
    const en=language==="en",say=(vi:string,eng:string)=>en?eng:vi;
    const title=document.createElement("strong");title.textContent=shared?say("Nguồn dữ liệu: Sổ chung SQLite theo tài khoản","Data source: account-bound SQLite ledger"):say("Sổ trên thiết bị này","Ledger on this device");
    const info=document.createElement("p");info.textContent=shared?say("Không dùng sổ riêng để thay thế khi phiên hết hạn hoặc server mất kết nối. Chưa đồng bộ cloud.","No browser-ledger fallback on session expiry or server outage. No cloud sync."):say("Chỉ lưu trong trình duyệt này. Nhớ tải bản sao lưu ở trang Tài khoản.","Kept only in this browser. Remember to download a backup from Accounts.");
    const link=document.createElement("a");link.id="workspace-switch";link.href=workspaceHref(location.pathname+location.search,!shared);link.textContent=shared?say("Chuyển rõ ràng về sổ riêng trình duyệt","Explicitly switch to browser ledger"):say("Mở sổ chung trên máy chủ","Open the shared server ledger");
    if(!shared&&(location.protocol!=="http:"||location.hostname!=="127.0.0.1"))link.hidden=true;
    if(!shared&&isAccountActive){
        title.textContent=say("Sổ của ","Ledger of ")+(activeProfile()?.label??say("tài khoản này","this account"));
        info.textContent=say("Lưu trên thiết bị này và đồng bộ bản đã mã hóa. Bấm nút tài khoản ở đầu trang để xem trạng thái.","Stored on this device and synced encrypted. Use the account button at the top to see the status.");
        link.hidden=true;
    }
    bar.append(title,info,link);
    const context = !shared && main.querySelector(".dashboard-context");
    if (context) context.prepend(bar); else main.prepend(bar);
}
