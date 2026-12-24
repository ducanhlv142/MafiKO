import { ask } from "./shared/ask.js";
import { MobileWorkspaceGate } from "./mobile-workspace-gate.js";
import type { MobileAuthController } from "../application/mobile-auth-controller.js";
import { MobileVaultSession,MobileVaultLocked } from "../infrastructure/indexeddb/mobile-vault.js";
import { MobileAccountLedger } from "../infrastructure/indexeddb/mobile-account-ledger.js";
import { createEncryptedLedgerTransport } from "../infrastructure/cloud/encrypted-ledger.js";
import { compareMobileSync,applyMobileSync,saveMobileCommonBase,previewMobileMerge,applyMobileMerge,type MobileMergePreview } from "../application/mobile-sync.js";
import { assertFileSize,MAX_PROTECTED_BYTES,unlockBackup,protectBackup } from "../storage/protected-backup.js";
import { parseBackup } from "../storage/restore.js";
import { BACKUP_STORES } from "../storage/backup.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { minorToDecimalString } from "../domain/finance/money.js";
export function mountMobileSync(auth:MobileAuthController,config:{url:string;key:string},gate=new MobileWorkspaceGate(),invalidateLocal:()=>void=()=>{},fetcher:typeof fetch=fetch,vault=new MobileVaultSession()){
    const root=document.querySelector<HTMLElement>("#mobile-sync")!,status=document.querySelector<HTMLElement>("#mobile-sync-status")!;
    const pass=document.querySelector<HTMLInputElement>("#mobile-sync-password")!,repeat=document.querySelector<HTMLInputElement>("#mobile-sync-repeat")!;
    const safety=document.querySelector<HTMLInputElement>("#mobile-sync-safety")!,backupPass=document.querySelector<HTMLInputElement>("#mobile-sync-backup-password")!;
    const direction=document.querySelector<HTMLSelectElement>("#mobile-sync-direction")!;
    const compare=document.querySelector<HTMLButtonElement>("#mobile-sync-compare")!,download=document.querySelector<HTMLButtonElement>("#mobile-sync-backup")!,apply=document.querySelector<HTMLButtonElement>("#mobile-sync-apply")!;
    const saveBase=document.querySelector<HTMLButtonElement>("#mobile-sync-save-base")!;
    const transport=createEncryptedLedgerTransport({url:config.url,publishableKey:config.key},fetcher);
    let busy=false,epoch=0,active=false;
    const clear=()=>{pass.value=repeat.value=backupPass.value=safety.value="";};
    function update(){const next=auth.state.status==="verified";if(!next&&active){epoch++;busy=false;clear();status.textContent="";}active=next;root.hidden=!active;for(const e of [pass,repeat,safety,backupPass,direction,compare,saveBase,download,apply])e.disabled=!active||busy||gate.busy;}
    function run(action:"compare"|"save-base"|"backup"|"apply"){
        if(!active||busy)return;
        const secret=pass.value,chosen=direction.value==="push"?"push":direction.value==="merge"?"merge":"pull",file=safety.files?.[0],bp=backupPass.value;
        if(secret.length<12){status.textContent="Mật khẩu cloud ít nhất 12 ký tự / Cloud passphrase ≥12 characters";return;}
        if(action==="apply"&&chosen==="push"&&secret!==repeat.value){status.textContent="Nhập lại mật khẩu cloud / Repeat cloud passphrase";return;}
        const release=gate.acquire();if(!release)return;
        const version=epoch;
        busy=true;update();status.textContent="Đang kiểm tra / Checking…";
        void auth.withAuthorization(async(identity,token,signal)=>{
            if(identity.issuer!==config.url.replace(/\/$/,"")+"/auth/v1")throw Error("Wrong project");
            const local=new MobileAccountLedger(identity,signal,undefined,undefined,vault);
            const remote={read:()=>transport.read(token,secret,identity.subject,signal),write:(b:Parameters<typeof transport.write>[2],v:Parameters<typeof transport.write>[3])=>transport.write(token,secret,b,v,true,signal)};
            const plan=await compareMobileSync(local,remote,signal);
            const summary=(label:string,s:typeof plan.local|typeof plan.remote)=>label+": "+(s?"r"+s.revision+" | "+buildFinanceOverview(s.backup).currencyTotals.map(t=>minorToDecimalString(t.netWorthMinor,t.currency)+" "+t.currency).join(", ")+" | "+BACKUP_STORES.map(k=>k+":"+s.backup[k].length).join(" / "):"empty");
            let report=plan.state+"\n"+summary("Mobile",plan.local)+"\n"+summary("Cloud",plan.remote);
            const at=new Date().toISOString();
            const valid=()=>{signal.throwIfAborted();if(auth.state.status!=="verified"||epoch!==version||document.hidden)throw Error("Session changed");};
            if(action==="save-base"){
                if(plan.state!=="equal")return {message:report+"\nChỉ lưu mốc khi hai sổ khớp / Save base only when ledgers match"};
                valid();
                if(!await ask({title:"Lưu mốc chung trên máy này? / Save the common base here?",text:report.split("\n").filter(Boolean),action:"Lưu mốc / Save base"}))return {message:"Đã hủy / Cancelled"};
                const base=await saveMobileCommonBase(local,remote,plan,true,signal);
                return {message:"Đã lưu mốc chung mã hóa / Encrypted common base saved · Cloud r"+base.revision};
            }
            let merge:MobileMergePreview|undefined;
            if(plan.state==="conflict"&&(action==="compare"||chosen==="merge")){
                try{merge=await previewMobileMerge(plan,await local.readCommonBase(),secret,at,signal);}
                catch{signal.throwIfAborted();merge={ok:false,reason:"INVALID_BASE"};}
                if(merge.ok){
                    report+="\nCó thể hợp nhất / Mergeable: "+merge.localChanges+" mobile / "+merge.remoteChanges+" cloud";
                    report+="\n"+summary("Merged",{...plan.local!,backup:merge.backup});
                }else{
                    const messages={NO_BASE:"Chưa lưu mốc chung / No common base",INVALID_BASE:"Mốc chung không hợp lệ / Invalid common base",NOT_DIVERGENT:"Không có hai nhánh / No divergent branches",CONFLICT:"Chặn hợp nhất / Merge blocked"};
                    report+="\n"+messages[merge.reason]+(merge.conflicts?"\n"+merge.conflicts.slice(0,20).map(c=>c.code+" · "+(c.store??"")+" "+(c.id??"")).join("\n"):"");
                    if(merge.conflicts&&merge.conflicts.length>20)report+="\n… "+merge.conflicts.length+" conflicts";
                }
            }
            if(action==="compare")return {message:report};
            if(chosen==="merge"&&!merge?.ok)return {message:report+"\nKhông ghi đè / No changes made"};
            const destination=chosen==="push"?plan.remote:plan.local;
            if(action==="backup"){
                if(!destination||bp.length<12)throw Error("Destination or backup password missing");
                return {message:"Đã yêu cầu tải backup sổ đích / Destination backup download requested",envelope:await protectBackup(JSON.stringify(destination.backup),bp)};
            }
            let verified;
            if(destination){
                if(!file||!bp)throw Error("Verified destination backup required");
                assertFileSize(file.size,MAX_PROTECTED_BYTES);
                verified=parseBackup(await unlockBackup(await file.text(),bp));
            }
            valid();
            const label=chosen==="merge"?"Hợp nhất → Mobile (cloud không đổi / cloud unchanged)":chosen==="push"?"Mobile → Cloud":"Cloud → Mobile";
            if(!await ask({title:"Ghi đè sổ đích? / Replace the destination?",text:[...report.split("\n").filter(Boolean),label],action:"Ghi / Replace",danger:true}))return {message:"Đã hủy / Cancelled"};
            // Even an uncertain local write may have committed; never keep stale editors visible.
            if(chosen!=="push")invalidateLocal();
            if(chosen==="merge"){
                const result=await applyMobileMerge(local,remote,plan,merge!,verified,secret,at,true,signal);
                return {message:"Đã hợp nhất vào mobile / Merged locally · r"+result.revision+"\nCloud không đổi. So sánh lại trước khi tải lên / Cloud unchanged. Compare before upload."};
            }
            const result=await applyMobileSync(local,remote,plan,chosen,verified,true,signal);
            return {message:"Đã đối chiếu bản ghi đích / Destination verified · r"+result.revision+"\nSo sánh và lưu mốc chung nếu khớp / Compare and save a common base if equal."};
        }).then(result=>{
            if(epoch!==version||auth.state.status!=="verified")return;
            if(result.envelope){const url=URL.createObjectURL(new Blob([result.envelope],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="MafiKO-destination-backup.json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
            status.textContent=result.message;
        }).catch(error=>{if(epoch===version&&auth.state.status==="verified")status.textContent=error instanceof MobileVaultLocked?"Mở kho thiết bị trước khi đồng bộ / Unlock device vault before sync":"Không xác minh được kết quả. So sánh lại hai sổ trước khi thử lại. / Not verified; compare both ledgers before retrying.";}).finally(()=>{if(epoch===version){busy=false;clear();update();}release();});
    }
    compare.onclick=()=>run("compare");saveBase.onclick=()=>run("save-base");download.onclick=()=>run("backup");apply.onclick=()=>run("apply");gate.observe(update);update();return {update,clear:()=>{clear();status.textContent="";}};
}
