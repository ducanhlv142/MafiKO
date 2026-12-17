import { MobileWorkspaceGate } from "./mobile-workspace-gate.js";
import type { MobileAuthController } from "../application/mobile-auth-controller.js";
import { MobileAccountLedger } from "../infrastructure/indexeddb/mobile-account-ledger.js";
import { createEncryptedLedgerTransport } from "../infrastructure/cloud/encrypted-ledger.js";
import { compareMobileSync,applyMobileSync } from "../application/mobile-sync.js";
import { assertFileSize,MAX_PROTECTED_BYTES,unlockBackup,protectBackup } from "../storage/protected-backup.js";
import { parseBackup } from "../storage/restore.js";
import { BACKUP_STORES } from "../storage/backup.js";
import { buildFinanceOverview } from "../domain/finance/finance-overview.js";
import { minorToDecimalString } from "../domain/finance/money.js";
export function mountMobileSync(auth:MobileAuthController,config:{url:string;key:string},gate=new MobileWorkspaceGate(),invalidateLocal:()=>void=()=>{}){
    const root=document.querySelector<HTMLElement>("#mobile-sync")!,status=document.querySelector<HTMLElement>("#mobile-sync-status")!;
    const pass=document.querySelector<HTMLInputElement>("#mobile-sync-password")!,repeat=document.querySelector<HTMLInputElement>("#mobile-sync-repeat")!;
    const safety=document.querySelector<HTMLInputElement>("#mobile-sync-safety")!,backupPass=document.querySelector<HTMLInputElement>("#mobile-sync-backup-password")!;
    const direction=document.querySelector<HTMLSelectElement>("#mobile-sync-direction")!;
    const compare=document.querySelector<HTMLButtonElement>("#mobile-sync-compare")!,download=document.querySelector<HTMLButtonElement>("#mobile-sync-backup")!,apply=document.querySelector<HTMLButtonElement>("#mobile-sync-apply")!;
    const transport=createEncryptedLedgerTransport({url:config.url,publishableKey:config.key});
    let busy=false,epoch=0,active=false;
    const clear=()=>{pass.value=repeat.value=backupPass.value=safety.value="";};
    function update(){const next=auth.state.status==="verified";if(!next&&active){epoch++;busy=false;clear();status.textContent="";}active=next;root.hidden=!active;for(const e of [pass,repeat,safety,backupPass,direction,compare,download,apply])e.disabled=!active||busy||gate.busy;}
    function run(action:"compare"|"backup"|"apply"){
        if(!active||busy)return;
        const secret=pass.value,chosen=direction.value==="push"?"push":"pull",file=safety.files?.[0],bp=backupPass.value;
        if(secret.length<12){status.textContent="Mật khẩu cloud ít nhất 12 ký tự / Cloud passphrase ≥12 characters";return;}
        if(action==="apply"&&chosen==="push"&&secret!==repeat.value){status.textContent="Nhập lại mật khẩu cloud / Repeat cloud passphrase";return;}
        const release=gate.acquire();if(!release)return;
        const version=epoch;
        busy=true;update();status.textContent="Đang kiểm tra / Checking…";
        void auth.withAuthorization(async(identity,token,signal)=>{
            if(identity.issuer!==config.url.replace(/\/$/,"")+"/auth/v1")throw Error("Wrong project");
            const local=new MobileAccountLedger(identity,signal);
            const remote={read:()=>transport.read(token,secret,identity.subject,signal),write:(b:Parameters<typeof transport.write>[2],v:Parameters<typeof transport.write>[3])=>transport.write(token,secret,b,v,true,signal)};
            const plan=await compareMobileSync(local,remote,signal);
            const summary=(label:string,s:typeof plan.local|typeof plan.remote)=>label+": "+(s?"r"+s.revision+" | "+buildFinanceOverview(s.backup).currencyTotals.map(t=>minorToDecimalString(t.netWorthMinor,t.currency)+" "+t.currency).join(", ")+" | "+BACKUP_STORES.map(k=>k+":"+s.backup[k].length).join(" / "):"empty");
            const report=plan.state+"\n"+summary("Mobile",plan.local)+"\n"+summary("Cloud",plan.remote);
            if(action==="compare")return {message:report};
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
            signal.throwIfAborted();
            if(auth.state.status!=="verified"||epoch!==version||document.hidden)throw Error("Session changed");
            if(!window.confirm(report+"\n\n"+(chosen==="push"?"Mobile → Cloud":"Cloud → Mobile")+"\nReplace destination only if backup matches? / Xác nhận đồng bộ theo hướng này?"))return {message:"Đã hủy / Cancelled"};
            // Even an uncertain pull may have committed; do not keep stale private editors visible.
            if(chosen==="pull")invalidateLocal();
            const result=await applyMobileSync(local,remote,plan,chosen,verified,true,signal);
            return {message:"Đã đối chiếu bản ghi đích / Destination verified · r"+result.revision};
        }).then(result=>{
            if(epoch!==version||auth.state.status!=="verified")return;
            if(result.envelope){const url=URL.createObjectURL(new Blob([result.envelope],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="MafiKO-destination-backup.json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
            status.textContent=result.message;
        }).catch(()=>{if(epoch===version&&auth.state.status==="verified")status.textContent="Không xác minh được kết quả. So sánh lại hai sổ trước khi thử lại. / Not verified; compare both ledgers before retrying.";}).finally(()=>{if(epoch===version){busy=false;clear();update();}release();});
    }
    compare.onclick=()=>run("compare");download.onclick=()=>run("backup");apply.onclick=()=>run("apply");gate.observe(update);update();return {update};
}
