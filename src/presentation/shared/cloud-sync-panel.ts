import { ask } from "./ask.js";
import {mergeFinanceBranches} from "../../storage/three-way-merge.js";
import type {FinanceBackup} from "../../storage/backup";
import {BACKUP_STORES} from "../../storage/backup.js";
import {compareLedgers,createRestoreCheckpoint,verifyCheckpointFile} from "../../storage/data-portability.js";
import {protectBackup,unlockBackup} from "../../storage/protected-backup.js";
import {parseBackup} from "../../storage/restore.js";
import {assertMigrationSource,assertMigrationMatch} from "../../storage/verified-migration.js";
import {MAX_CLOUD_ENVELOPE_BYTES} from "../../infrastructure/cloud/encrypted-ledger.js";
import {buildFinanceOverview} from "../../domain/finance/finance-overview.js";
import {minorToDecimalString} from "../../domain/finance/money.js";
type Session={active:false}|{active:true;user:{id:string;issuer?:string;provider:string;handle:string};csrf:string};
type Empty={initialized:false;revision:0};
type Local=Empty|{initialized:true;revision:number;digest:string;backup:FinanceBackup};
type Remote=(Empty&{digest:string})|{initialized:true;revision:number;digest:string;envelope:string};
type Preview={local:Local;remote:Remote;cloudBackup?:FinanceBackup;identical:boolean;merged?:FinanceBackup};
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
function sameVersion(a:Local|Remote,b:Local|Remote){return a.initialized===b.initialized&&a.revision===b.revision&&(!a.initialized||b.initialized&&a.digest===b.digest);}
export function mountCloudSync(parent:HTMLElement,language:"vi"|"en",getSession:()=>Session,onChanged:()=>void){
    const say=(vi:string,en:string)=>language==="en"?en:vi;
    const root=document.createElement("section");root.id="cloud-sync";root.hidden=true;root.className="pwa-panel";
    const title=document.createElement("h3");title.textContent=say("Đồng bộ cloud thủ công","Manual cloud sync");
    const help=document.createElement("p");help.textContent=say("Đồng bộ snapshot SQLite theo tài khoản, không phải sổ IndexedDB. Mật khẩu mã hóa chỉ dùng trên trình duyệt; hãy giữ backup ngoại tuyến. Hai sổ khác nhau cần chọn hướng và xác minh backup của sổ đích. Hợp nhất ba chiều cần mốc chung; không chạy nền.","Sync account-bound SQLite snapshots, not IndexedDB. Encryption passphrase stays in the browser; retain offline backups. Different ledgers require an explicit direction and verified destination backup. Three-way merge requires a common base; no background sync.");
    root.append(title,help);
    const field=(id:string,type:string,label:string)=>{const wrap=document.createElement("label"),el=document.createElement("input");wrap.textContent=label;el.id=id;el.type=type;if(type==="password"){el.autocomplete="off";el.maxLength=1024;}else el.accept=".json,application/json";wrap.append(el);root.append(wrap);return el;};
    const button=(id:string,label:string)=>{const b=document.createElement("button");b.id=id;b.type="button";b.textContent=label;root.append(b);return b;};
    const password=field("cloud-sync-password","password",say("Mật khẩu mã hóa cloud (ít nhất 12 ký tự)","Cloud encryption passphrase (at least 12 characters)"));
    const previewButton=button("cloud-sync-preview",say("So sánh sổ PC và cloud","Compare PC and cloud"));
    const direction=document.createElement("select");direction.id="cloud-sync-direction";direction.setAttribute("aria-label",say("Hướng đồng bộ","Sync direction"));root.append(direction);
    const confirmation=field("cloud-sync-confirm-password","password",say("Nhập lại mật khẩu mã hóa khi tải lên","Repeat cloud passphrase for upload"));
    const saveBase=button("cloud-sync-save-base",say("Lưu mốc chung đã đối chiếu","Save verified common base"));
    const safety=button("cloud-sync-backup",say("Tải backup mã hóa của sổ đích","Download encrypted destination backup"));
    const saved=field("cloud-sync-verify-file","file",say("Chọn lại backup vừa tải","Reselect downloaded backup"));
    const verify=button("cloud-sync-verify",say("Xác minh file backup","Verify backup file"));
    const apply=button("cloud-sync-apply",say("Xác nhận đồng bộ snapshot","Confirm snapshot sync"));
    const status=document.createElement("p");status.id="cloud-sync-status";status.setAttribute("role","status");
    const summary=document.createElement("ul");summary.id="cloud-sync-summary";root.append(status,summary);parent.append(root);
    let plan:Preview|undefined,generation=0,busy=false,checkpoint="",verified=false;
    const key=()=>{const s=getSession();return s.active&&s.user.provider!=="local"?JSON.stringify([s.user.issuer,s.user.id,s.csrf]):"";};
    const pushing=()=>direction.value==="push";
    const needsBackup=()=>!!plan&&(pushing()?plan.remote.initialized:plan.local.initialized);
    function controls(){
        const hasChoices=!!plan&&!plan.identical&&direction.options.length>0,available=hasChoices&&["push","pull","merge"].includes(direction.value);
        saveBase.hidden=!plan?.identical;saveBase.disabled=busy;
        direction.hidden=!hasChoices;confirmation.parentElement!.hidden=!available||!pushing();
        safety.hidden=saved.parentElement!.hidden=verify.hidden=!available||!needsBackup();
        apply.hidden=!available;apply.disabled=busy||!available||needsBackup()&&!verified;
        for(const el of [password,previewButton,direction,confirmation,safety,saved])el.disabled=busy;
        verify.disabled=busy||!checkpoint;
    }
    function reset(){generation++;plan=undefined;checkpoint="";verified=false;password.value=confirmation.value=saved.value="";direction.replaceChildren();summary.replaceChildren();status.textContent="";delete status.dataset.state;root.hidden=!key();controls();}
    function report(state:string,text:string){status.dataset.state=state;status.textContent=text;}
    async function api<T>(path:string,input:object,s:Session):Promise<T>{
        if(!s.active)throw Error("ACCOUNT_REQUIRED");
        const r=await fetch("/api/v1/account/"+path,{method:"POST",headers:{"Content-Type":"application/json","X-MafiKO-Client":"1","X-MafiKO-Account-CSRF":s.csrf},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(40000),body:JSON.stringify(input)});
        const data=await r.json();if(!r.ok||data.apiVersion!==1)throw Error(data.error??"UNAVAILABLE");return data as T;
    }
    const baseline=(s:Session)=>api<{cloud:Remote}>("cloud/sync/base",{},s).then(r=>r.cloud);
    const local=(s:Session)=>api<{ledger:Local}>("ledger/read",{},s).then(r=>r.ledger);
    const remote=(s:Session)=>api<{cloud:Remote}>("cloud/sync/read",{},s).then(r=>r.cloud);
    async function decode(r:Remote,secret:string){
        if(!r.initialized)return undefined;
        if(new TextEncoder().encode(r.envelope).length>MAX_CLOUD_ENVELOPE_BYTES||await sha(r.envelope)!==r.digest)throw Error("CLOUD_STORAGE_UNAVAILABLE");
        const b=parseBackup(await unlockBackup(r.envelope,secret));assertMigrationSource(b);return b;
    }
    async function run(fn:(s:Session,valid:()=>boolean)=>Promise<void>){
        if(busy||!key())return;const s=getSession(),owner=key(),version=generation,valid=()=>generation===version&&key()===owner&&!document.hidden;
        busy=true;controls();
        try{await fn(s,valid);}catch(e){if(valid()){const code=e instanceof Error?e.message:"UNAVAILABLE";reset();report("error",code==="LEDGER_CONFLICT"?say("Sổ đã thay đổi. So sánh lại; không tự ghi đè.","Ledger changed. Compare again; no automatic overwrite."):say("Thao tác chưa được xác minh. Kiểm tra lại hai sổ trước khi thử lại. Không tự retry; backup vẫn còn.","Operation not verified. Compare both ledgers before trying again. No automatic retry; backups remain."));}}
        finally{busy=false;controls();}
    }
    function add(text:string){const li=document.createElement("li");li.textContent=text;summary.append(li);}
    function describe(b:FinanceBackup,label:string){
        for(const t of buildFinanceOverview(b).currencyTotals)add(label+": "+minorToDecimalString(t.netWorthMinor,t.currency)+" "+t.currency);
        add(label+" · "+BACKUP_STORES.map(s=>s+":"+b[s].length).join(" / "));
    }
    saveBase.onclick=()=>void run(async(s,valid)=>{
        const p=plan;if(!p?.identical||!p.local.initialized||!p.remote.initialized)return;
        if(!await ask({title:say("Lưu làm mốc hợp nhất?","Save as the merge base?"),action:say("Lưu mốc","Save base"),text:say("Bản cloud đã đối chiếu sẽ là mốc trên PC này.","The reconciled cloud version becomes the base on this PC.")}))return;
        await api("cloud/sync/save-base",{localRevision:p.local.revision,localDigest:p.local.digest,cloudRevision:p.remote.revision,cloudDigest:p.remote.digest},s);
        if(valid())report("base-saved",say("Đã lưu mốc chung mã hóa cho thiết bị này.","Encrypted common base saved for this device."));
    });
    previewButton.onclick=()=>{if(busy)return;const secret=password.value;reset();void run(async(s,valid)=>{
        const l=await local(s),r=await remote(s),cloudBackup=await decode(r,secret);
        if(l.initialized)assertMigrationSource(l.backup);if(!valid())return;
        const diff=l.initialized&&cloudBackup?compareLedgers(l.backup,cloudBackup):undefined;
        plan={local:l,remote:r,cloudBackup,identical:diff?.identical===true};
        add("PC revision "+l.revision+" · Cloud revision "+r.revision);
        if(l.initialized)describe(l.backup,"PC");if(cloudBackup)describe(cloudBackup,"Cloud");
        if(diff)for(const d of diff.stores)add(d.store+" (PC → Cloud): +"+d.added+" / ~"+d.changed+" / −"+d.removed);
        if(plan.identical){report("identical",say("Hai sổ khớp toàn bộ bản ghi.","All records match."));return;}
        if(l.initialized&&r.initialized)direction.add(new Option(say("Chọn hướng đồng bộ","Choose sync direction"),""));
        if(l.initialized)direction.add(new Option(say("PC → Cloud","PC → Cloud"),"push"));
        if(r.initialized)direction.add(new Option(say("Cloud → PC","Cloud → PC"),"pull"));
        if(l.initialized&&r.initialized&&cloudBackup){
            const b=await baseline(s);if(!valid())return;
            if(!b.initialized)add(say("Chưa có mốc chung. Không thể hợp nhất ba chiều.","No saved common base. Three-way merge unavailable."));
            else if(b.revision>r.revision||b.revision===r.revision&&b.digest!==r.digest)add(say("Mốc cloud không hợp lệ với phiên bản hiện tại.","Saved base is inconsistent with current cloud revision."));
            else{
                try{
                    const original=await decode(b,secret);if(!valid())return;
                    if(!original)throw Error("BASE_INVALID");
                    const result=mergeFinanceBranches(original,l.backup,cloudBackup,new Date().toISOString());
                    if(result.ok){
                        plan.merged=result.backup;
                        direction.add(new Option(say("Hợp nhất an toàn → PC","Merge safely → PC"),"merge"));
                        add(say("Có thể hợp nhất: ","Mergeable: ")+result.localChanges+" PC / "+result.remoteChanges+" Cloud");
                        describe(result.backup,say("Kết quả hợp nhất","Merged result"));
                    }else{
                        add(say("Chặn hợp nhất: ","Merge blocked: ")+result.conflicts.length);
                        for(const c of result.conflicts.slice(0,30))add(c.code+" · "+(c.store??"")+" "+(c.id??""));
                        if(result.conflicts.length>30)add(say("Chỉ hiển thị 30 xung đột đầu.","Showing first 30 conflicts."));
                    }
                }catch{if(valid())add(say("Không giải mã được mốc chung; không hợp nhất.","Common base could not be decrypted; merge disabled."));}
            }
        }
        report("preview",direction.options.length?say("Chọn hướng rõ ràng. Nếu sổ đích đã tồn tại, cần xác minh backup trước.","Choose a direction explicitly. Existing destination requires a verified backup."):say("Cả hai chưa có sổ. Hãy khởi tạo sổ PC trước.","Both ledgers are empty. Initialize a PC ledger first."));
    });};
    direction.onchange=()=>{checkpoint="";verified=false;saved.value=password.value=confirmation.value="";controls();};
    saved.onchange=()=>{verified=false;controls();};
    safety.onclick=()=>void run(async(_s,valid)=>{
        if(!plan||!["push","pull","merge"].includes(direction.value)||!needsBackup())return;const secret=password.value;password.value=confirmation.value=saved.value="";checkpoint="";verified=false;
        let file:Blob,digest:string;
        if(pushing()&&plan.remote.initialized){file=new Blob([plan.remote.envelope],{type:"application/json"});digest=plan.remote.digest;}
        else if(plan.local.initialized){const result=await createRestoreCheckpoint(plan.local.backup,secret);file=result.file;digest=result.digest;}else return;
        if(!valid())return;checkpoint=digest;
        const url=URL.createObjectURL(file),a=document.createElement("a");a.href=url;a.download="mafiko-sync-safety-"+Date.now()+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        report("backup",say("Chọn lại file vừa tải.","Reselect the downloaded file."));
    });
    verify.onclick=()=>void run(async(_s,valid)=>{const file=saved.files?.[0];if(!file||!checkpoint)return;const match=await verifyCheckpointFile(file,checkpoint);if(valid()){verified=match;report(match?"verified":"mismatch",match?say("Backup đích đã xác minh.","Destination backup verified."):say("File không khớp.","File does not match."));}});
    apply.onclick=()=>void run(async(s,valid)=>{
        const p=plan,upload=pushing(),merge=direction.value==="merge",secret=password.value,repeat=confirmation.value;password.value=confirmation.value="";
        if(!p||p.identical||!["push","pull","merge"].includes(direction.value)||needsBackup()&&!verified)return;
        if(upload&&(secret!==repeat||secret.length<12)){report("preview",say("Nhập hai mật khẩu mã hóa giống nhau.","Enter matching encryption passphrases."));return;}
        if(!await ask(merge?{title:say("Ghi bản hợp nhất vào SQLite?","Write the merge to SQLite?"),text:say("Cloud không thay đổi. Cần so sánh lại trước khi tải lên.","The cloud stays unchanged. Compare again before uploading."),action:say("Ghi bản hợp nhất","Write merge"),danger:true}:{title:upload?say("Chép sổ PC lên cloud?","Copy the PC ledger to the cloud?"):say("Chép sổ cloud về PC?","Copy the cloud ledger to this PC?"),text:say("Bản đích được thay thế, không gộp dữ liệu.","The destination is replaced, not merged."),details:[[say("Tài khoản","Account"),s.active?s.user.handle:""]],action:say("Chép và thay thế","Copy and replace"),danger:true}))return;
        const l=await local(s),r=await remote(s);if(!valid())return;
        if(!sameVersion(l,p.local)||!sameVersion(r,p.remote))throw Error("LEDGER_CONFLICT");
        if(merge&&l.initialized&&p.merged){
            await api("ledger/restore",{confirm:true,expectedRevision:l.revision,expectedDigest:l.digest,backup:p.merged},s);
            const check=await local(s);if(!check.initialized)throw Error("CLOUD_SYNC_UNCERTAIN");assertMigrationMatch(p.merged,check.backup);
        }else if(upload&&l.initialized){
            if(r.initialized){const old=await decode(r,secret);if(!old||!p.cloudBackup)throw Error("LEDGER_CONFLICT");assertMigrationMatch(p.cloudBackup,old);}
            const envelope=await protectBackup(JSON.stringify(l.backup),secret);
            if(new TextEncoder().encode(envelope).length>MAX_CLOUD_ENVELOPE_BYTES)throw Error("SIZE");
            const expectedHash=await sha(envelope);if(!valid())return;
            const result=await api<{cloud:{revision:number;digest:string}}>("cloud/sync/write",{confirm:true,localRevision:l.revision,localDigest:l.digest,expectedRevision:r.revision,expectedDigest:r.digest,envelope},s);
            const check=await remote(s);if(!check.initialized||check.revision!==result.cloud.revision||check.digest!==expectedHash||result.cloud.digest!==expectedHash)throw Error("CLOUD_SYNC_UNCERTAIN");
            const decoded=await decode(check,secret);if(!decoded)throw Error("CLOUD_SYNC_UNCERTAIN");assertMigrationMatch(l.backup,decoded);
        }else if(!upload&&r.initialized&&p.cloudBackup){
            // The user verified this exact remote revision at preview. No distributed lock.
            const b=p.cloudBackup;if(!valid())return;
            if(l.initialized)await api("ledger/restore",{confirm:true,expectedRevision:l.revision,expectedDigest:l.digest,backup:b},s);
            else await api("ledger/initialize",{confirm:true,backup:b},s);
            const check=await local(s);if(!check.initialized)throw Error("CLOUD_SYNC_UNCERTAIN");assertMigrationMatch(b,check.backup);
        }else throw Error("LEDGER_CONFLICT");
        if(valid()){reset();report(merge?"merged":"synced",merge?say("Đã xác minh bản hợp nhất trên PC. Cloud chưa thay đổi. So sánh lại trước khi tải lên.","Merged PC snapshot verified. Cloud unchanged. Compare again before upload."):say("Đã xác minh bản snapshot được sao chép. So sánh lại và lưu mốc chung nếu hai sổ khớp.","Copied snapshot verified. Compare again and save a common base if both ledgers match."));onChanged();}
    });
    document.addEventListener("visibilitychange",()=>{if(document.hidden)reset();});window.addEventListener("pagehide",reset);controls();return {reset};
}
