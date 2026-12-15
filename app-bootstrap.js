// This file is intentionally outside dist-web: diagnose missing/stale builds.
const notice=document.getElementById("boot-status");
const script=document.querySelector('script[data-controller]');
const controller=script?.dataset.controller;
try {
    if(!controller || !/^\.\/dist-web\/storage\/[a-z-]+-browser\.js$/.test(controller)) throw new Error("Missing page controller");
    await import("./dist-web/presentation/shared/app-shell.js");
    await import(controller);
    document.body.dataset.boot="ready";
    if(notice)notice.hidden=true;
} catch(error) {
    document.body.dataset.boot="failed";
    if(notice) {
        notice.hidden=false;notice.setAttribute("role","alert");notice.replaceChildren();
        const title=document.createElement("strong");title.textContent="Không khởi động được MafiKO";
        const message=document.createElement("p");message.textContent="File JavaScript chưa được build hoặc không tải được. Dừng server, chạy npm run build (hoặc npm start), rồi tải lại. Không xóa dữ liệu trình duyệt.";
        const detail=document.createElement("code");detail.textContent=String(error instanceof Error?error.message:error);
        notice.append(title,message,detail);
    }
    console.error("MafiKO startup:",error);
}
