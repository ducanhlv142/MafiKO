import { ask } from "./ask.js";
import type {FinanceBackup} from "../../storage/backup";
import {compareLedgers} from "../../storage/data-portability.js";
import {parseBackup} from "../../storage/restore.js";
import {unlockBackup,isProtectedBackup,assertFileSize,MAX_PROTECTED_BYTES} from "../../storage/protected-backup.js";
import {minorToDecimalString} from "../../domain/finance/money.js";

export function mountSharedRecovery(parent:HTMLElement,language:"vi"|"en",restore:(backup:FinanceBackup,revision:number,digest:string)=>void,checkpoint:()=>void){
    const say=(vi:string,en:string)=>language==="en"?en:vi;
    const root=document.createElement("section");root.id="shared-recovery";root.hidden=true;
    const title=document.createElement("h4");title.textContent=say("Khôi phục sổ chung","Restore shared ledger");
    const notice=document.createElement("p");notice.textContent=say("Thay toàn bộ sổ SQLite, không gộp dữ liệu. Backend giữ đúng một bản trước lần khôi phục gần nhất trên máy (được mã hóa nếu đã bật kho an toàn SQLite). Nên xuất backup mã hóa hiện tại trước khi tiếp tục.","Replace the entire SQLite ledger, not merge. The backend retains one pre-restore snapshot on disk (encrypted when the SQLite vault is enabled). Export an encrypted backup first.");
    const file=document.createElement("input");file.type="file";file.accept=".json,application/json";file.id="shared-restore-file";file.setAttribute("aria-label",say("Chọn backup mã hóa","Choose encrypted backup"));
    const password=document.createElement("input");password.type="password";password.id="shared-restore-password";password.setAttribute("autocomplete","off");password.placeholder=say("Mật khẩu backup","Backup password");password.setAttribute("aria-label",password.placeholder);
    const btn=(id:string,vi:string,en:string)=>{const b=document.createElement("button");b.type="button";b.id=id;b.textContent=say(vi,en);return b;};
    const preview=btn("shared-restore-preview","Xem trước file","Preview file"),previous=btn("shared-restore-checkpoint","Xem bản trước lần khôi phục","Preview previous restore checkpoint"),commit=btn("shared-restore-confirm","Thay toàn bộ sổ chung","Replace entire shared ledger");
    const status=document.createElement("p");status.id="shared-restore-status";status.setAttribute("role","status");
    const summary=document.createElement("ul");summary.id="shared-restore-diff";
    let current:FinanceBackup|undefined,incoming:FinanceBackup|undefined,rev=0,sha="",generation=0,working=false,externalBusy=false;
    function controls(){for(const e of [file,password,preview,previous])e.disabled=working||externalBusy||!current;commit.disabled=working||externalBusy||!incoming;commit.hidden=!incoming;}
    function resetPreview(){generation++;incoming=undefined;summary.replaceChildren();status.textContent="";controls();}
    function clear(){resetPreview();current=undefined;rev=0;sha="";file.value=password.value="";root.hidden=true;controls();}
    function show(backup:FinanceBackup){
        resetPreview();if(!current)return;
        try{
            const diff=compareLedgers(current,backup);
            for(const d of diff.stores){const li=document.createElement("li");li.textContent=d.store+": +"+d.added+" / ~"+d.changed+" / −"+d.removed;summary.append(li);}
            for(const [label,totals] of [[say("Hiện tại","Current"),diff.currentTotals??[]],[say("Sau khôi phục","After restore"),diff.incomingTotals]] as const)for(const t of totals){const li=document.createElement("li");li.textContent=label+": "+minorToDecimalString(t.netWorthMinor,t.currency)+" "+t.currency;summary.append(li);}
            if(diff.identical){status.textContent=say("Dữ liệu giống nhau, không cần khôi phục.","Identical records; no restore needed.");return;}
            incoming=backup;status.textContent=say("Đã kiểm tra file. Xác nhận sẽ thay toàn bộ 12 kho dữ liệu của tài khoản này.","Validated. Confirming replaces all 12 stores for this account.");
        }catch{status.textContent=say("Backup không hợp lệ.","Invalid backup.");}finally{controls();}
    }
    file.onchange=()=>{password.value="";resetPreview();};
    preview.onclick=async()=>{
        const selected=file.files?.[0],secret=password.value;password.value="";
        resetPreview();if(!selected||!current||working||externalBusy)return;
        const version=generation;working=true;controls();
        try{
            assertFileSize(selected.size,MAX_PROTECTED_BYTES);
            const text=await selected.text();if(!isProtectedBackup(text))throw Error("Encrypted backup required");
            const b=parseBackup(await unlockBackup(text,secret));
            if(version===generation&&!document.hidden)show(b);
        }catch{if(version===generation)status.textContent=say("File hoặc mật khẩu không hợp lệ. Chỉ nhận backup mã hóa.","Invalid file or password. Encrypted backups only.");}
        finally{working=false;controls();}
    };
    previous.onclick=()=>{resetPreview();checkpoint();};
    commit.onclick=async ()=>{if(!incoming||!current||working||externalBusy)return;if(!await ask({title:say("Thay toàn bộ sổ SQLite?","Replace the whole SQLite ledger?"),action:say("Thay toàn bộ","Replace everything"),text:say("Dữ liệu hiện tại sẽ được thay bằng bản xem trước, không gộp.","Current data is replaced by the preview, not merged."),cancel:say("Giữ sổ hiện tại","Keep current ledger"),danger:true}))return;restore(incoming,rev,sha);};
    root.append(title,notice,file,password,preview,previous,status,summary,commit);parent.append(root);controls();
    return {clear,render(b:FinanceBackup,revision:number,digest:string){clear();current=b;rev=revision;sha=digest;root.hidden=false;controls();},show,noCheckpoint(){status.textContent=say("Chưa có bản trước lần khôi phục.","No previous restore checkpoint.");},busy(value:boolean){externalBusy=value;controls();}};
}
