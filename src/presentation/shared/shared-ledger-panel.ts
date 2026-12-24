import { ask } from "./ask.js";
import {assertMigrationSource,assertMigrationMatch} from "../../storage/verified-migration.js";
import {createRestoreCheckpoint,verifyCheckpointFile} from "../../storage/data-portability.js";
import {unlockBackup,isProtectedBackup,assertFileSize,MAX_PROTECTED_BYTES} from "../../storage/protected-backup.js";
import {parseBackup} from "../../storage/restore.js";
import {mountSharedRecovery} from "./shared-recovery-panel.js";
import {mountAdvancedEditor} from "./advanced-ledger-editor.js";
import type {AdvancedCommand} from "../../application/commands/advanced-ledger-command";
import {mountSharedWorkspaceView} from "./shared-workspace-view.js";
import {mountLedgerEditor} from "./shared-ledger-editor.js";
import type {SharedCommand} from "../../application/commands/shared-ledger-command";
import {openDatabase} from "../../storage/database.js";
import {createBackup,BACKUP_STORES} from "../../storage/backup.js";
import type {FinanceBackup} from "../../storage/backup";
import {buildFinanceOverview} from "../../domain/finance/finance-overview.js";
import type {CurrencyNetWorth} from "../../domain/finance/finance-overview";
import {minorToDecimalString} from "../../domain/finance/money.js";
import {sameRecordSet} from "../../domain/finance/record-metadata.js";

type Session={active:false}|{active:true;user:{id:string;issuer?:string;handle:string};csrf:string};
type Vault={initialized:boolean;enabled:boolean;unlocked:boolean};
type Ledger={initialized:false;revision:0}|{initialized:true;revision:number;digest:string;updatedAt:string;counts:{store:string;count:number}[];currencyTotals:CurrencyNetWorth[];backup?:FinanceBackup};
export function mountSharedLedger(parent:HTMLElement,language:"vi"|"en",getSession:()=>Session,sharedMode=false){
    const say=(vi:string,en:string)=>language==="en"?en:vi;
    const section=document.createElement("section");section.id="shared-ledger";section.className="pwa-panel";section.hidden=true;
    const title=document.createElement("h3");title.textContent=say("Sổ chung trên PC — thử nghiệm","Shared PC ledger — preview");
    const info=document.createElement("p");info.textContent=sharedMode?say("Sổ SQLite theo tài khoản là nguồn duy nhất trong chế độ này. Đọc lại để cập nhật sau thao tác ở trình duyệt khác.","The account-bound SQLite ledger is the only source in this mode. Reload to see changes from another browser."):say("Sổ SQLite dùng chung giữa các trình duyệt đăng nhập cùng tài khoản trên PC này. Chỉnh sửa trong khung này, không phải các trang thu chi IndexedDB cũ. Không tự đồng bộ hoặc tải lên cloud.","SQLite ledger shared by browsers signed into the same account on this PC. Edit in this panel, not in legacy IndexedDB finance pages. No automatic synchronization or cloud upload.");
    const status=document.createElement("p");status.id="shared-ledger-status";status.setAttribute("role","status");
    const summary=document.createElement("ul");summary.id="shared-ledger-summary";
    const actions=document.createElement("div");actions.className="actions";
    const button=(id:string,label:string)=>{const b=document.createElement("button");b.id=id;b.type="button";b.textContent=label;actions.append(b);return b;};
    const check=button("shared-ledger-check",say("Đọc sổ chung","Read shared ledger"));
    const prepare=button("shared-ledger-prepare",say("Xem trước bản sao từ trình duyệt này","Preview copy from this browser"));prepare.hidden=true;
    const commit=button("shared-ledger-initialize",say("Xác nhận khởi tạo sổ chung","Confirm shared ledger initialization"));commit.hidden=true;
    let pending:FinanceBackup|undefined,busy=false,generation=0,revision=0;
    let source:"browser"|"file"="browser",checkpointDigest="",checkpointVerified=false;
    const migration=document.createElement("section");migration.id="shared-migration";migration.hidden=true;
    const guidance=document.createElement("p");guidance.textContent=say("Chỉ chuyển vào tài khoản chưa có sổ. Bản gốc giữ nguyên. Tải backup mã hóa và chọn lại đúng file trước khi chuyển sổ trình duyệt; hoặc chọn backup mã hóa đã lưu từ sổ khác.","Only migrate into an uninitialized account. The original stays intact. Download and reselect an encrypted backup before copying the browser ledger; or choose an existing encrypted backup from another ledger.");
    const input=(id:string,type:string,label:string)=>{const el=document.createElement("input");el.id=id;el.type=type;el.setAttribute("aria-label",label);if(type==="file")el.accept=".json,application/json";else{el.setAttribute("autocomplete","new-password");el.placeholder=label;}migration.append(el);return el;};
    const action=(id:string,label:string)=>{const b=document.createElement("button");b.id=id;b.type="button";b.textContent=label;migration.append(b);return b;};
    migration.append(guidance);
    const imported=input("migration-source-file","file",say("File backup nguồn","Source backup file"));
    const importPassword=input("migration-source-password","password",say("Mật khẩu backup nguồn","Source backup password"));
    const importPreview=action("migration-import-preview",say("Xem trước backup nguồn mã hóa","Preview encrypted source backup"));
    const backupPassword=input("migration-backup-password","password",say("Mật khẩu backup an toàn (ít nhất 12 ký tự)","Safety backup password (at least 12 characters)"));
    const backupConfirm=input("migration-backup-confirm","password",say("Nhập lại mật khẩu","Confirm password"));
    const download=action("migration-download",say("Tải backup an toàn","Download safety backup"));
    const saved=input("migration-verify-file","file",say("Chọn lại file backup vừa tải","Reselect downloaded backup"));
    const verify=action("migration-verify",say("Kiểm tra file backup đã lưu","Verify saved backup"));
    const evidence=document.createElement("p");evidence.id="migration-evidence";evidence.setAttribute("role","status");migration.append(evidence);
    function controls(){
        const browserPreview=!!pending&&source==="browser";
        for(const el of [backupPassword,backupConfirm,download,saved,verify])el.hidden=!browserPreview;
        for(const el of [imported,importPassword,importPreview,backupPassword,backupConfirm,download,saved,verify])el.disabled=busy;
        verify.disabled=busy||!checkpointDigest;
        commit.hidden=!pending||!checkpointVerified;commit.disabled=busy||!checkpointVerified;
    }
    function resetMigration(){
        pending=undefined;checkpointDigest="";checkpointVerified=false;source="browser";
        imported.value=importPassword.value=backupPassword.value=backupConfirm.value=saved.value="";
        evidence.textContent="";delete evidence.dataset.state;controls();
    }
    const vaultPanel=document.createElement("section");vaultPanel.id="shared-vault";vaultPanel.hidden=true;
    const vaultTitle=document.createElement("h4");vaultTitle.textContent=say("Kho mã hóa SQLite","Encrypted SQLite vault");
    const vaultNotice=document.createElement("p");vaultNotice.setAttribute("role","status");vaultNotice.id="shared-vault-status";
    const vaultSetup=document.createElement("details"),vaultUnlock=document.createElement("div");
    const vaultSetupTitle=document.createElement("summary");vaultSetupTitle.id="vault-setup-toggle";vaultSetupTitle.textContent=say("Thiết lập mã hóa","Set up encryption");vaultSetup.append(vaultSetupTitle);
    const vaultField=(parent:HTMLElement,id:string,type:string,label:string)=>{
        const el=document.createElement("input");el.id=id;el.type=type;el.setAttribute("aria-label",label);
        if(type==="file")el.accept=".json,application/json";else{el.placeholder=label;el.autocomplete="new-password";el.maxLength=256;}
        parent.append(el);return el;
    };
    const vaultButton=(parent:HTMLElement,id:string,label:string)=>{const b=document.createElement("button");b.id=id;b.type="button";b.textContent=label;parent.append(b);return b;};
    const vaultWarning=document.createElement("p");vaultWarning.textContent=say("Tạo và kiểm tra backup mã hóa trước khi bật. Mật khẩu kho riêng, tối thiểu 12 ký tự; quên mật khẩu chỉ có thể phục hồi từ backup độc lập. Không mã hóa IndexedDB hoặc bản sao cũ.","Create and verify an encrypted backup first. Use a separate vault password of at least 12 characters; a lost password requires an independent backup. IndexedDB and old copies are not encrypted.");
    vaultSetup.append(vaultWarning);
    const vaultBackupPassword=vaultField(vaultSetup,"vault-backup-password","password",say("Mật khẩu backup","Backup password"));
    const vaultBackupConfirm=vaultField(vaultSetup,"vault-backup-confirm","password",say("Nhập lại mật khẩu backup","Confirm backup password"));
    const vaultDownload=vaultButton(vaultSetup,"vault-download",say("Tải backup mã hóa","Download encrypted backup"));
    const vaultFile=vaultField(vaultSetup,"vault-file","file",say("Chọn lại backup vừa tải","Reselect downloaded backup"));
    const vaultVerify=vaultButton(vaultSetup,"vault-verify",say("Xác minh backup","Verify backup"));
    const vaultPassword=vaultField(vaultSetup,"vault-password","password",say("Mật khẩu kho mã hóa","Vault password"));
    const vaultConfirm=vaultField(vaultSetup,"vault-confirm","password",say("Nhập lại mật khẩu kho","Confirm vault password"));
    const vaultEnable=vaultButton(vaultSetup,"vault-enable",say("Bật mã hóa SQLite","Enable SQLite encryption"));
    const unlockPassword=vaultField(vaultUnlock,"vault-unlock-password","password",say("Mật khẩu kho mã hóa","Vault password"));
    const vaultOpen=vaultButton(vaultUnlock,"vault-unlock",say("Mở khóa","Unlock"));
    let vault:Vault|undefined,vaultSource:Extract<Ledger,{initialized:true}>|undefined,vaultBackupDigest="",vaultVerified=false;
    vaultPanel.append(vaultTitle,vaultNotice,vaultSetup,vaultUnlock);section.append(vaultPanel);
    const vaultInputs=[vaultBackupPassword,vaultBackupConfirm,vaultFile,vaultPassword,vaultConfirm,unlockPassword];
    function vaultControls(){
        vaultPanel.hidden=!vault?.initialized;
        vaultSetup.hidden=!vault?.initialized||vault.enabled;
        vaultUnlock.hidden=!vault?.enabled||vault.unlocked;
        for(const el of [...vaultInputs,vaultDownload,vaultVerify,vaultEnable,vaultOpen])el.disabled=busy;
        vaultVerify.disabled=busy||!vaultBackupDigest;
        vaultEnable.disabled=busy||!vaultVerified||!vaultSource;
    }
    function resetVaultEvidence(){vaultSource=undefined;vaultBackupDigest="";vaultVerified=false;for(const el of vaultInputs)el.value="";vaultControls();}
    function showVault(value:Vault){
        vault=value;resetVaultEvidence();
        vaultNotice.textContent=value.enabled?(value.unlocked?say("Đã mở khóa cho phiên này. Đăng xuất để khóa lại.","Unlocked for this session. Sign out to lock again."):say("Kho đang khóa. Nhập mật khẩu riêng để đọc sổ.","Vault locked. Enter the separate passphrase to read the ledger.")):say("SQLite chưa được mã hóa.","SQLite is not encrypted.");
    }
    function clearVault(){vault=undefined;vaultSetup.open=false;resetVaultEvidence();vaultNotice.textContent="";}
    section.append(migration);

    const editor=mountLedgerEditor(section,language,command=>submit(command));
    const page=location.pathname.split("/").pop()||"index.html";
    const advanced=sharedMode?mountAdvancedEditor(section,language,page,command=>submit(command)):undefined;
    const view=sharedMode?mountSharedWorkspaceView(section,language,page):undefined;
    const recovery:ReturnType<typeof mountSharedRecovery>|undefined=sharedMode&&page==="account-demo.html"?mountSharedRecovery(section,language,(backup,expectedRevision,expectedDigest)=>void run(async(s,valid)=>{const result=await api("restore",{confirm:true,expectedRevision,expectedDigest,backup},s);if(valid())display(result);}),()=>void run(async(s,valid)=>{const result=await api("checkpoint",{},s);if(valid()){if(result.initialized&&result.backup)recovery?.show(result.backup);else recovery?.noCheckpoint();}})):undefined;
    function clear(){generation++;clearVault();resetMigration();migration.hidden=true;revision=0;delete status.dataset.revision;delete status.dataset.migration;editor.clear();advanced?.clear();view?.clear();recovery?.clear();summary.replaceChildren();status.textContent="";status.dataset.state="idle";prepare.hidden=commit.hidden=true;}
    function reset(){clear();section.hidden=!getSession().active;}
    function renderTotals(totals:CurrencyNetWorth[],counts:{store:string;count:number}[]){
        summary.replaceChildren();
        for(const item of totals){const li=document.createElement("li");li.textContent=say("Tài sản ròng: ","Net worth: ")+minorToDecimalString(item.netWorthMinor,item.currency)+" "+item.currency;summary.append(li);}
        for(const item of counts){const li=document.createElement("li");li.textContent=item.store+": "+item.count;summary.append(li);}
    }
    function key(s:Session){return s.active?JSON.stringify([s.user.issuer??"mafiko:local",s.user.id,s.csrf]):"";}
    async function request(path:string,input:object,session:Session){
        if(!session.active||key(getSession())!==key(session))throw Error("ACCOUNT_REQUIRED");
        const res=await fetch("/api/v1/account/ledger/"+path,{method:"POST",headers:{"X-MafiKO-Client":"1","Content-Type":"application/json","X-MafiKO-Account-CSRF":session.csrf},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000),body:JSON.stringify(input)});
        if(!res.headers.get("content-type")?.startsWith("application/json"))throw Error("UNAVAILABLE");
        const data=await res.json();if(!res.ok)throw Error(data.error||"UNAVAILABLE");
        if(data.apiVersion!==1)throw Error("UNAVAILABLE");
        return data;
    }
    async function api(path:string,input:object,session:Session):Promise<Ledger>{
        const data=await request(path,input,session);
        if(typeof data.ledger?.initialized!=="boolean")throw Error("UNAVAILABLE");
        return data.ledger;
    }
    async function vaultApi(path:string,input:object,session:Session):Promise<Vault>{
        const {vault:value}=await request("vault/"+path,input,session);
        if(!value||typeof value.initialized!=="boolean"||typeof value.enabled!=="boolean"||typeof value.unlocked!=="boolean")throw Error("UNAVAILABLE");
        return value;
    }
    async function loadLedger(session:Session,valid:()=>boolean){
        const value=await vaultApi("status",{},session);if(!valid())return;
        showVault(value);
        if(value.enabled&&!value.unlocked){status.dataset.state="locked";status.textContent=say("Cần mở khóa kho SQLite.","Unlock SQLite vault to continue.");return;}
        const ledger=await api("read",{},session);if(valid())display(ledger);

    }
    function display(ledger:Ledger){
        resetVaultEvidence();resetMigration();migration.hidden=ledger.initialized;commit.hidden=true;prepare.hidden=ledger.initialized;summary.replaceChildren();
        status.dataset.state=ledger.initialized?"ready":"empty";
        status.textContent=ledger.initialized?say("Đã đọc sổ chung · phiên bản ","Shared ledger loaded · revision ")+ledger.revision:say("Tài khoản chưa có sổ chung. Có thể tạo bản sao một lần từ sổ trình duyệt hiện tại.","No shared ledger for this account. You can create a one-time copy of this browser ledger.");
        revision=ledger.revision;status.dataset.revision=String(revision);editor.clear();advanced?.clear();view?.clear();recovery?.clear();
        if(ledger.initialized){renderTotals(ledger.currencyTotals,ledger.counts);if(ledger.backup){editor.render(ledger.backup);advanced?.render(ledger.backup);view?.render(ledger.backup);recovery?.render(ledger.backup,ledger.revision,ledger.digest);}}
    }
    async function run(fn:(s:Session,valid:()=>boolean)=>Promise<void>){
        if(busy)return;const session=getSession();if(!session.active)return;
        const version=generation,valid=()=>version===generation&&key(getSession())===key(session)&&!document.hidden;
        busy=true;controls();vaultControls();editor.busy(true);advanced?.busy(true);recovery?.busy(true);for(const b of [check,prepare,commit])b.disabled=true;
        try{await fn(session,valid);}catch(error){if(valid()){clear();status.dataset.state="error";status.textContent=error instanceof Error&&error.message==="MIGRATION_UNVERIFIED"?say("Có thể sổ đã được tạo, nhưng chưa xác minh được bản đọc lại. Không thử ghi đè; đọc sổ chung để kiểm tra. Bản gốc còn nguyên.","Ledger may have been created but readback could not be verified. Do not overwrite; read the shared ledger to inspect it. Original retained."):error instanceof Error&&error.message==="STALE_PREVIEW"?say("Sổ trình duyệt đã thay đổi. Đọc lại và tạo backup mới trước khi chuyển.","Browser ledger changed. Reload and create a new backup before migration."):error instanceof Error&&error.message==="LEDGER_CONFLICT"?say("Sổ đã thay đổi ở trình duyệt khác. Đọc lại trước khi sửa; không tự ghi đè.","Ledger changed in another browser. Reload before editing; no automatic overwrite."):error instanceof Error&&error.message==="LEDGER_EXISTS"?say("Sổ chung đã tồn tại; không ghi đè. Đọc lại sổ.","Shared ledger already exists; no overwrite. Read it again."):say("Không hoàn tất được thao tác. Kiểm tra phiên tài khoản và tính toàn vẹn sổ. Sổ trình duyệt không thay đổi.","Could not complete. Check account session and ledger integrity. Browser ledger unchanged.");}}
        finally{busy=false;controls();vaultControls();editor.busy(false);advanced?.busy(false);recovery?.busy(false);for(const b of [check,prepare,commit])b.disabled=false;}
    }
    function load(){if(busy)return;clear();void run(loadLedger);}
    function vaultError(error:unknown){
        const message=error instanceof Error?error.message:"";
        vaultNotice.textContent=message==="VAULT_UNLOCK_FAILED"?say("Sai mật khẩu kho.","Incorrect vault passphrase."):message==="TRY_LATER"?say("Thử lại sau một phút.","Try again in a minute."):message==="LEDGER_CONFLICT"?say("Sổ đã thay đổi. Đọc lại và tạo backup mới.","Ledger changed. Reload and create a new backup."):say("Không hoàn tất. Kiểm tra mật khẩu và đọc lại trạng thái kho.","Could not complete. Check the passphrase and reload vault status.");
    }
    vaultDownload.onclick=()=>void run(async(s,valid)=>{
        const secret=vaultBackupPassword.value,confirmation=vaultBackupConfirm.value;resetVaultEvidence();
        try{
            if(secret!==confirmation)throw Error("PASSWORD_MISMATCH");
            const ledger=await api("read",{},s);if(!valid()||!ledger.initialized||!ledger.backup)return;
            const result=await createRestoreCheckpoint(ledger.backup,secret);if(!valid())return;
            vaultSource=ledger;vaultBackupDigest=result.digest;
            const url=URL.createObjectURL(result.file),a=document.createElement("a");a.href=url;a.download="mafiko-vault-safety-"+Date.now()+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
            vaultNotice.textContent=say("Chọn lại đúng file vừa tải.","Reselect the exact downloaded file.");
        }catch(error){if(valid())vaultError(error);}
    });
    vaultFile.onchange=()=>{vaultVerified=false;vaultControls();};
    vaultVerify.onclick=()=>void run(async(_s,valid)=>{
        const file=vaultFile.files?.[0];vaultVerified=false;
        try{const ok=!!file&&!!vaultBackupDigest&&await verifyCheckpointFile(file,vaultBackupDigest);if(valid()){vaultVerified=ok;vaultNotice.textContent=ok?say("Backup đã xác minh.","Backup verified."):say("File không khớp.","File does not match.");}}catch(error){if(valid())vaultError(error);}
    });
    vaultEnable.onclick=()=>void run(async(s,valid)=>{
        const passphrase=vaultPassword.value,confirmation=vaultConfirm.value,source=vaultSource;
        vaultPassword.value=vaultConfirm.value="";
        if(!vaultVerified||!source||passphrase!==confirmation||[...passphrase].length<12){vaultError(Error("VAULT_PASSPHRASE_INVALID"));return;}
        if(!await ask({title:say("Mã hóa sổ SQLite?","Encrypt the SQLite ledger?"),action:say("Mã hóa","Encrypt"),text:say("Hãy giữ bản sao đã xác minh. Mật khẩu kho không thể đặt lại.","Keep your verified backup. The vault passphrase cannot be reset.")}))return;
        try{
            await vaultApi("enable",{confirm:true,passphrase,expectedRevision:source.revision,expectedDigest:source.digest},s);
            if(valid())await loadLedger(s,valid);
        }catch(error){if(valid()){resetVaultEvidence();vaultError(error);}}
    });
    vaultOpen.onclick=()=>void run(async(s,valid)=>{
        const passphrase=unlockPassword.value;unlockPassword.value="";
        try{await vaultApi("unlock",{passphrase},s);if(valid())await loadLedger(s,valid);}
        catch(error){if(valid())vaultError(error);}
    });
    check.onclick=load;
    prepare.onclick=()=>void run(async(s,valid)=>{
        const target=await api("status",{},s);if(!valid())return;if(target.initialized){const ledger=await api("read",{},s);if(valid())display(ledger);return;}
        const db=await openDatabase();let snapshot:FinanceBackup;try{snapshot=await createBackup(db);}finally{db.close();}
        if(!valid())return;showPreview(snapshot,"browser",s);
    });
    function showPreview(snapshot:FinanceBackup,kind:"browser"|"file",session:Session){
        assertMigrationSource(snapshot);resetMigration();pending=snapshot;source=kind;
        checkpointVerified=kind==="file";migration.hidden=false;
        renderTotals(buildFinanceOverview(snapshot).currencyTotals,BACKUP_STORES.map(store=>({store,count:snapshot[store].length})));
        status.dataset.state="preview";status.textContent=say("Bản xem trước: sao chép sổ vào tài khoản ","Preview: copy ledger into account ")+(session.active?session.user.handle:"")+say(". Không xóa bản gốc.",". Original stays intact.");
        evidence.textContent=kind==="file"?say("Backup nguồn mã hóa đã được đọc và kiểm tra.","Encrypted source backup read and validated."):say("Cần lưu và kiểm tra backup mã hóa trước khi chuyển.","Save and verify an encrypted backup before migration.");
        evidence.dataset.state=kind==="file"?"verified":"required";controls();
    }
    importPreview.onclick=()=>void run(async(s,valid)=>{
        const file=imported.files?.[0],secret=importPassword.value;importPassword.value="";
        resetMigration();if(!file)return;
        const target=await api("status",{},s);if(!valid())return;
        if(target.initialized)throw Error("LEDGER_EXISTS");
        assertFileSize(file.size,MAX_PROTECTED_BYTES);
        const text=await file.text();if(!isProtectedBackup(text))throw Error("LEDGER_INVALID");
        const snapshot=parseBackup(await unlockBackup(text,secret));
        if(valid())showPreview(snapshot,"file",s);
    });
    imported.onchange=()=>{if(!busy){pending=undefined;checkpointDigest="";checkpointVerified=false;importPassword.value="";evidence.textContent="";controls();}};
    download.onclick=()=>void run(async(_s,valid)=>{
        const snapshot=pending,secret=backupPassword.value,confirmation=backupConfirm.value;
        backupPassword.value=backupConfirm.value=saved.value="";checkpointVerified=false;checkpointDigest="";
        controls();if(!snapshot||source!=="browser")return;
        if(secret!==confirmation){evidence.textContent=say("Mật khẩu không khớp.","Passwords do not match.");return;}
        const result=await createRestoreCheckpoint(snapshot,secret);
        if(!valid())return;checkpointDigest=result.digest;
        const url=URL.createObjectURL(result.file),a=document.createElement("a");a.href=url;a.download="mafiko-migration-safety-"+Date.now()+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        evidence.dataset.state="downloaded";evidence.textContent=say("Chọn lại đúng file vừa tải để kiểm tra.","Reselect the exact downloaded file to verify.");
    });
    saved.onchange=()=>{checkpointVerified=false;delete evidence.dataset.state;controls();};
    verify.onclick=()=>void run(async(_s,valid)=>{
        const file=saved.files?.[0],digest=checkpointDigest;
        checkpointVerified=false;if(!file||!digest||!pending)return;
        const ok=await verifyCheckpointFile(file,digest);if(!valid())return;
        checkpointVerified=ok;evidence.dataset.state=ok?"verified":"mismatch";
        evidence.textContent=ok?say("Backup an toàn đã được xác minh.","Safety backup verified."):say("File không khớp với backup vừa tạo.","File does not match the generated backup.");controls();
    });
    commit.onclick=()=>void run(async(s,valid)=>{
        const snapshot=pending;if(!snapshot||!checkpointVerified||!s.active||!valid())return;
        if(!await ask({title:say("Khởi tạo sổ cho tài khoản này?","Initialize a ledger for this account?"),action:say("Khởi tạo","Initialize"),text:say("Không ghi đè dữ liệu và không đồng bộ cloud.","Nothing is overwritten or synced."),details:[[say("Tài khoản","Account"),s.user.handle]]}))return;
        if(source==="browser"){
            const db=await openDatabase();let live:FinanceBackup;try{live=await createBackup(db);}finally{db.close();}
            if(!valid())return;if(!BACKUP_STORES.every(store=>sameRecordSet(live[store],snapshot[store])))throw Error("STALE_PREVIEW");
        }
        try{await api("initialize",{confirm:true,backup:snapshot},s);}catch(error){if(error instanceof Error&&["LEDGER_EXISTS","LEDGER_INVALID","MIGRATION_MISMATCH","ACCOUNT_REQUIRED","CSRF_INVALID"].includes(error.message))throw error;throw Error("MIGRATION_UNVERIFIED");}
        if(valid()){
            let ledger:Ledger;try{ledger=await api("read",{},s);}catch{throw Error("MIGRATION_UNVERIFIED");}if(!valid())return;
            if(!ledger.initialized||ledger.revision!==1||!ledger.backup)throw Error("MIGRATION_UNVERIFIED");
            try{assertMigrationMatch(snapshot,ledger.backup);}catch{throw Error("MIGRATION_UNVERIFIED");}
            const vaultState=await vaultApi("status",{},s);if(!valid())return;showVault(vaultState);display(ledger);status.dataset.migration="verified";
            status.textContent+=say(" · Đối chiếu 12/12 kho thành công."," · All 12 stores reconciled.");
        }
    });
    function submit(command:SharedCommand|AdvancedCommand){
        const expectedRevision=revision;if(!expectedRevision)return;
        void run(async(s,valid)=>{
            const ledger=await api("command",{confirm:true,expectedRevision,command},s);
            if(valid())display(ledger);
        });
    }
    // Never retain another account's summary or preview on a background page.
    document.addEventListener("visibilitychange",()=>{if(document.hidden)clear();});
    window.addEventListener("pagehide",clear);
    section.prepend(title,info,status,summary,actions);parent.append(section);
    return {reset,load};
}
