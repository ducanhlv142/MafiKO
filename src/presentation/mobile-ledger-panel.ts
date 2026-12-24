import { ask } from "./shared/ask.js";
import { MobileWorkspaceGate } from "./mobile-workspace-gate.js";
import { mountLedgerEditor } from "./shared/shared-ledger-editor.js";
import { mountAdvancedEditor } from "./shared/advanced-ledger-editor.js";
import { applySharedCommand } from "../application/commands/shared-ledger-command.js";
import type { MobileLedgerSnapshot } from "../infrastructure/indexeddb/mobile-account-ledger.js";
import type { MobileAuthController } from "../application/mobile-auth-controller.js";
import { MobileVaultSession,MobileVaultLocked } from "../infrastructure/indexeddb/mobile-vault.js";
import { MobileAccountLedger } from "../infrastructure/indexeddb/mobile-account-ledger.js";
import { BACKUP_STORES } from "../storage/backup.js";
import { parseBackup } from "../storage/restore.js";
import { assertMigrationMatch, assertMigrationSource } from "../storage/verified-migration.js";
import { assertFileSize, MAX_PROTECTED_BYTES, protectBackup, unlockBackup } from "../storage/protected-backup.js";
import type { FinanceBackup } from "../storage/backup.js";

export function mountMobileLedgerPanel(auth:MobileAuthController,gate=new MobileWorkspaceGate(),vault=new MobileVaultSession(),clearSync:()=>void=()=>{}){
    const panel=document.querySelector<HTMLElement>("#mobile-ledger")!;
    const status=document.querySelector<HTMLElement>("#mobile-ledger-status")!;
    const details=document.querySelector<HTMLElement>("#mobile-ledger-details")!;
    const file=document.querySelector<HTMLInputElement>("#mobile-ledger-file")!;
    const password=document.querySelector<HTMLInputElement>("#mobile-ledger-password")!;
    const repeat=document.querySelector<HTMLInputElement>("#mobile-ledger-repeat")!;
    const read=document.querySelector<HTMLButtonElement>("#mobile-ledger-read")!;
    const initialize=document.querySelector<HTMLButtonElement>("#mobile-ledger-init")!;
    const exportButton=document.querySelector<HTMLButtonElement>("#mobile-ledger-export")!;
    const vaultPass=document.querySelector<HTMLInputElement>("#mobile-vault-password")!;
    const vaultRepeat=document.querySelector<HTMLInputElement>("#mobile-vault-repeat")!;
    const vaultEnable=document.querySelector<HTMLButtonElement>("#mobile-vault-enable")!;
    const vaultUnlock=document.querySelector<HTMLButtonElement>("#mobile-vault-unlock")!;
    const vaultLock=document.querySelector<HTMLButtonElement>("#mobile-vault-lock")!;
    let generation=0,busy=false,unlocked=false;
    let displayed:MobileLedgerSnapshot|null=null;
    const editors=document.querySelector<HTMLElement>("#mobile-editors")!;
    const editor=mountLedgerEditor(editors,"vi",submit,"mobile");
    const advanced=mountAdvancedEditor(editors,"vi","mobile-cloud.html",submit);
    function display(snapshot:MobileLedgerSnapshot|null){
        displayed=snapshot;
        if(snapshot){editor.render(snapshot.backup);advanced?.render(snapshot.backup);}
        else{editor.clear();advanced?.clear();}
    }
    function submit(command:unknown){
        const expected=displayed;if(!expected||document.hidden)return;
        run(async(repo,signal)=>{
            const current=await repo.read();
            if(!current||current.revision!==expected.revision||current.digest!==expected.digest)throw Error("Stale ledger");
            const date=new Date(),day=[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
            const next=applySharedCommand(current.backup,command,{at:date.toISOString(),maxDate:day,id:()=>crypto.randomUUID()});
            signal.throwIfAborted();
            const saved=await repo.write(next,expected,true);
            const result=await repo.read();
            if(!result||result.digest!==saved.digest||result.revision!==saved.revision)throw Error("Readback changed");
            assertMigrationMatch(next,result.backup);
            return result;
        },snapshot=>{display(snapshot);details.textContent=summary(snapshot.backup);status.textContent="Đã lưu / Saved · r"+snapshot.revision;});
    }
    function controls(){
        panel.hidden=!unlocked;
        editor.busy(!unlocked||busy||gate.busy);advanced?.busy(!unlocked||busy||gate.busy);
        for(const control of [file,password,repeat,read,initialize,exportButton,vaultPass,vaultRepeat,vaultEnable,vaultUnlock,vaultLock])control.disabled=!unlocked||busy||gate.busy;
    }
    function clearSecrets(){file.value=password.value=repeat.value=vaultPass.value=vaultRepeat.value="";}
    function lock(){
        generation++;unlocked=false;busy=false;
        vault.lock();clearSecrets();
        details.textContent="";status.textContent="";display(null);
        controls();
    }
    function update(){
        if(auth.state.status!=="verified"){lock();return;}
        if(!unlocked){unlocked=true;status.textContent="Chọn thao tác / Choose an action";controls();}
    }
    function summary(backup:FinanceBackup):string{
        return BACKUP_STORES.map(store=>store+": "+backup[store].length).join("\n");
    }
    function run<T>(operation:(repo:MobileAccountLedger,signal:AbortSignal)=>Promise<T>,complete:(result:T)=>void){
        if(!unlocked||busy||auth.state.status!=="verified")return;
        const release=gate.acquire();if(!release)return;
        const epoch=generation;
        busy=true;display(null);details.textContent="";status.textContent="Đang xử lý / Working…";controls();
        void auth.withAuthorization((identity,_token,signal)=>operation(new MobileAccountLedger(identity,signal,undefined,undefined,vault),signal))
            .then(result=>{if(epoch===generation&&auth.state.status==="verified")complete(result);})
            .catch(error=>{if(epoch===generation&&auth.state.status==="verified")status.textContent=error instanceof MobileVaultLocked?"Kho đang khóa. Nhập mật khẩu kho và bấm Mở kho / Vault locked. Enter passphrase and unlock.":"Thao tác không hoàn tất. Đọc lại sổ trước khi thử lại. / Operation failed or uncertain. Read ledger before retrying.";})
            .finally(()=>{if(epoch===generation){busy=false;clearSecrets();update();controls();}release();});
    }
    read.addEventListener("click",()=>run(repo=>repo.read(),snapshot=>{
        status.textContent=snapshot?"Revision "+snapshot.revision+" · "+snapshot.updatedAt:"Chưa khởi tạo sổ / No initialized ledger";
        display(snapshot);details.textContent=snapshot?summary(snapshot.backup):"";
    }));
    initialize.addEventListener("click",()=>{
        const selected=file.files?.[0],pass=password.value;
        if(!selected||!pass){status.textContent="Chọn bản sao mã hóa và nhập mật khẩu / Select encrypted backup and password";return;}
        run(async(repo,signal)=>{
            if(await repo.read())throw Error("Already initialized");
            assertFileSize(selected.size,MAX_PROTECTED_BYTES);
            const backup=parseBackup(await unlockBackup(await selected.text(),pass));
            assertMigrationSource(backup);
            signal.throwIfAborted();
            if(auth.state.status!=="verified"||document.hidden)throw Error("Expired or hidden");
            const confirmed=await ask({title:"Khởi tạo sổ từ bản sao? / Initialize from this backup?",text:["Sổ khách không bị thay đổi. / Guest data stays unchanged.",summary(backup)],action:"Khởi tạo / Initialize"});
            if(!confirmed)return null;
            signal.throwIfAborted();
            const saved=await repo.write(backup,{revision:0,digest:""},true);
            const readback=await repo.read();
            if(!readback||readback.revision!==saved.revision||readback.digest!==saved.digest)throw Error("Readback changed");
            assertMigrationMatch(backup,readback.backup);
            return readback;
        },snapshot=>{
            display(snapshot);
            status.textContent=snapshot?"Đã khởi tạo và đối chiếu / Initialized and verified":"Đã hủy / Cancelled";
            details.textContent=snapshot?summary(snapshot.backup):"";
        });
    });
    exportButton.addEventListener("click",()=>{
        const pass=password.value;
        if(pass.length<12||pass!==repeat.value){status.textContent="Mật khẩu ít nhất 12 ký tự và nhập lại chính xác / Password ≥ 12 characters and confirmation must match";return;}
        run(async(repo,signal)=>{
            const snapshot=await repo.read();
            if(!snapshot)throw Error("No ledger");
            const envelope=await protectBackup(JSON.stringify(snapshot.backup),pass);
            assertMigrationMatch(snapshot.backup,parseBackup(await unlockBackup(envelope,pass)));
            signal.throwIfAborted();
            return {envelope,revision:snapshot.revision};
        },({envelope,revision})=>{
            const url=URL.createObjectURL(new Blob([envelope],{type:"application/json"}));
            const link=document.createElement("a");
            link.href=url;link.download="MafiKO-mobile-r"+revision+".json";
            document.body.append(link);link.click();link.remove();
            setTimeout(()=>URL.revokeObjectURL(url),30000);
            status.textContent="Đã yêu cầu tải bản sao mã hóa. Giữ file và mật khẩu riêng. / Encrypted download requested. Keep the file and password safe.";
        });
    });
    vaultEnable.addEventListener("click",()=>{
        const selected=file.files?.[0],backupPassword=password.value,secret=vaultPass.value;
        if(!selected||!backupPassword||secret.length<12||secret!==vaultRepeat.value){
            status.textContent="Cần backup đã chọn lại, mật khẩu backup và mật khẩu kho khớp / Reselect backup, enter backup password and matching vault passphrases";return;
        }
        clearSync();
        run(async(repo,signal)=>{
            assertFileSize(selected.size,MAX_PROTECTED_BYTES);
            const safety=parseBackup(await unlockBackup(await selected.text(),backupPassword));
            const before=await repo.read();
            if(!before)throw Error("Initialize first");
            assertMigrationMatch(before.backup,safety);
            signal.throwIfAborted();
            if(document.hidden||auth.state.status!=="verified")throw Error("Session changed");
            if(!await ask({title:"Mã hóa sổ này? / Encrypt this ledger?",text:"Giữ bản sao độc lập và mật khẩu kho. Không có chức năng đặt lại mật khẩu. / Keep an independent backup and the passphrase. It cannot be reset.",action:"Mã hóa / Encrypt"}))return null;
            return repo.enableVault(secret,safety,true);
        },snapshot=>{
            display(snapshot);details.textContent=snapshot?summary(snapshot.backup):"";
            status.textContent=snapshot?"Đã bật và kiểm chứng kho / Vault enabled and verified · r"+snapshot.revision:"Đã hủy / Cancelled";
        });
    });
    vaultUnlock.addEventListener("click",()=>{
        const secret=vaultPass.value;
        if(secret.length<12){status.textContent="Nhập mật khẩu kho / Enter vault passphrase";return;}
        vault.lock();clearSync();
        run(repo=>repo.unlockVault(secret),snapshot=>{
            display(snapshot);details.textContent=summary(snapshot.backup);
            status.textContent="Đã mở kho / Vault unlocked · r"+snapshot.revision;
        });
    });
    vaultLock.addEventListener("click",()=>{
        if(busy||gate.busy)return;
        vault.lock();clearSecrets();clearSync();display(null);details.textContent="";
        status.textContent="Đã xóa khóa khỏi phiên và màn hình / Session key and ledger display cleared";
    });
    function invalidate(){
        display(null);details.textContent="";
        if(unlocked)status.textContent="Đọc lại sổ sau khi đồng bộ / Read ledger again after sync";
        controls();
    }
    gate.observe(controls);lock();
    return {update,lock,invalidate};
}
