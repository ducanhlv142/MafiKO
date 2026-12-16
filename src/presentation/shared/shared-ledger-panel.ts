import {mountSharedRecovery} from "./shared-recovery-panel.js";
import {mountAdvancedEditor} from "./advanced-ledger-editor.js";
import type {AdvancedCommand} from "../../application/commands/advanced-ledger-command";
import {mountSharedWorkspaceView} from "./shared-workspace-view.js";
import {mountLedgerEditor} from "./shared-ledger-editor.js";
import type {SharedCommand} from "../../application/commands/shared-ledger-command";
import {openDatabase} from "../../storage/database.js";
import {createBackup,BACKUP_STORES} from "../../storage/backup.js";
import type {FinanceBackup} from "../../storage/backup";
import {inspectFinanceIntegrity} from "../../storage/integrity.js";
import {buildFinanceOverview} from "../../domain/finance/finance-overview.js";
import type {CurrencyNetWorth} from "../../domain/finance/finance-overview";
import {minorToDecimalString} from "../../domain/finance/money.js";
import {sameRecordSet} from "../../domain/finance/record-metadata.js";

type Session={active:false}|{active:true;user:{id:string;issuer?:string;handle:string};csrf:string};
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
    const editor=mountLedgerEditor(section,language,command=>submit(command));
    const page=location.pathname.split("/").pop()||"index.html";
    const advanced=sharedMode?mountAdvancedEditor(section,language,page,command=>submit(command)):undefined;
    const view=sharedMode?mountSharedWorkspaceView(section,language,page):undefined;
    const recovery:ReturnType<typeof mountSharedRecovery>|undefined=sharedMode&&page==="account-demo.html"?mountSharedRecovery(section,language,(backup,expectedRevision,expectedDigest)=>void run(async(s,valid)=>{const result=await api("restore",{confirm:true,expectedRevision,expectedDigest,backup},s);if(valid())display(result);}),()=>void run(async(s,valid)=>{const result=await api("checkpoint",{},s);if(valid()){if(result.initialized&&result.backup)recovery?.show(result.backup);else recovery?.noCheckpoint();}})):undefined;
    function clear(){generation++;pending=undefined;revision=0;delete status.dataset.revision;editor.clear();advanced?.clear();view?.clear();recovery?.clear();summary.replaceChildren();status.textContent="";status.dataset.state="idle";prepare.hidden=commit.hidden=true;}
    function reset(){clear();section.hidden=!getSession().active;}
    function renderTotals(totals:CurrencyNetWorth[],counts:{store:string;count:number}[]){
        summary.replaceChildren();
        for(const item of totals){const li=document.createElement("li");li.textContent=say("Tài sản ròng: ","Net worth: ")+minorToDecimalString(item.netWorthMinor,item.currency)+" "+item.currency;summary.append(li);}
        for(const item of counts){const li=document.createElement("li");li.textContent=item.store+": "+item.count;summary.append(li);}
    }
    function key(s:Session){return s.active?JSON.stringify([s.user.issuer??"mafiko:local",s.user.id,s.csrf]):"";}
    async function api(path:string,input:object,session:Session):Promise<Ledger>{
        if(!session.active||key(getSession())!==key(session))throw Error("ACCOUNT_REQUIRED");
        const res=await fetch("/api/v1/account/ledger/"+path,{method:"POST",headers:{"X-MafiKO-Client":"1","Content-Type":"application/json","X-MafiKO-Account-CSRF":session.csrf},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000),body:JSON.stringify(input)});
        if(!res.headers.get("content-type")?.startsWith("application/json"))throw Error("UNAVAILABLE");
        const data=await res.json();if(!res.ok)throw Error(data.error||"UNAVAILABLE");
        if(data.apiVersion!==1||typeof data.ledger?.initialized!=="boolean")throw Error("UNAVAILABLE");
        return data.ledger;
    }
    function display(ledger:Ledger){
        pending=undefined;commit.hidden=true;prepare.hidden=ledger.initialized;summary.replaceChildren();
        status.dataset.state=ledger.initialized?"ready":"empty";
        status.textContent=ledger.initialized?say("Đã đọc sổ chung · phiên bản ","Shared ledger loaded · revision ")+ledger.revision:say("Tài khoản chưa có sổ chung. Có thể tạo bản sao một lần từ sổ trình duyệt hiện tại.","No shared ledger for this account. You can create a one-time copy of this browser ledger.");
        revision=ledger.revision;status.dataset.revision=String(revision);editor.clear();advanced?.clear();view?.clear();recovery?.clear();
        if(ledger.initialized){renderTotals(ledger.currencyTotals,ledger.counts);if(ledger.backup){editor.render(ledger.backup);advanced?.render(ledger.backup);view?.render(ledger.backup);recovery?.render(ledger.backup,ledger.revision,ledger.digest);}}
    }
    async function run(fn:(s:Session,valid:()=>boolean)=>Promise<void>){
        if(busy)return;const session=getSession();if(!session.active)return;
        const version=generation,valid=()=>version===generation&&key(getSession())===key(session)&&!document.hidden;
        busy=true;editor.busy(true);advanced?.busy(true);recovery?.busy(true);for(const b of [check,prepare,commit])b.disabled=true;
        try{await fn(session,valid);}catch(error){if(valid()){clear();status.dataset.state="error";status.textContent=error instanceof Error&&error.message==="LEDGER_CONFLICT"?say("Sổ đã thay đổi ở trình duyệt khác. Đọc lại trước khi sửa; không tự ghi đè.","Ledger changed in another browser. Reload before editing; no automatic overwrite."):error instanceof Error&&error.message==="LEDGER_EXISTS"?say("Sổ chung đã tồn tại; không ghi đè. Đọc lại sổ.","Shared ledger already exists; no overwrite. Read it again."):say("Không hoàn tất được thao tác. Kiểm tra phiên tài khoản và tính toàn vẹn sổ. Sổ trình duyệt không thay đổi.","Could not complete. Check account session and ledger integrity. Browser ledger unchanged.");}}
        finally{busy=false;editor.busy(false);advanced?.busy(false);recovery?.busy(false);for(const b of [check,prepare,commit])b.disabled=false;}
    }
    function load(){if(busy)return;clear();void run(async(s,valid)=>{const ledger=await api("read",{},s);if(valid())display(ledger);});}
    check.onclick=load;
    prepare.onclick=()=>void run(async(s,valid)=>{
        const target=await api("status",{},s);if(!valid())return;if(target.initialized){const ledger=await api("read",{},s);if(valid())display(ledger);return;}
        const db=await openDatabase();let snapshot:FinanceBackup;try{snapshot=await createBackup(db);}finally{db.close();}
        if(!valid())return;if(!inspectFinanceIntegrity(snapshot).ok)throw Error("LEDGER_INVALID");
        pending=snapshot;renderTotals(buildFinanceOverview(snapshot).currencyTotals,BACKUP_STORES.map(store=>({store,count:snapshot[store].length})));
        status.dataset.state="preview";status.textContent=say("Bản xem trước: sao chép nguyên sổ trình duyệt này vào tài khoản ","Preview: copy this browser ledger into account ")+(s.active?s.user.handle:"")+say(". Không xóa bản gốc.",". Original stays intact.");commit.hidden=false;
    });
    commit.onclick=()=>void run(async(s,valid)=>{
        const snapshot=pending;if(!snapshot||!s.active||!valid())return;
        if(!window.confirm(say("Khởi tạo sổ chung cho tài khoản ","Initialize a shared ledger for ")+s.user.handle+say("? Không ghi đè, không đồng bộ cloud.","? No overwrite or cloud synchronization.")))return;
        const db=await openDatabase();let live:FinanceBackup;try{live=await createBackup(db);}finally{db.close();}
        if(!valid())return;if(!BACKUP_STORES.every(store=>sameRecordSet(live[store],snapshot[store])))throw Error("STALE_PREVIEW");
        await api("initialize",{confirm:true,backup:snapshot},s);
        if(valid()){const ledger=await api("read",{},s);if(valid())display(ledger);}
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
