import type {FinanceBackup} from "../../storage/backup";
import {advancedFields} from "../../application/commands/advanced-ledger-command.js";
import type {AdvancedType,AdvancedCommand} from "../../application/commands/advanced-ledger-command";
import {supportedCurrencies,isValidCurrency} from "../../domain/finance/currency.js";
import {parseMoney,minorToDecimalString} from "../../domain/finance/money.js";
import {nextOccurrence} from "../../domain/finance/recurring.js";

const commands:Record<string,AdvancedType[]>={
    "transactions.html":["transfer.create","transfer.update","transfer.delete"],
    "budgets.html":["budget.save","budget.delete"],
    "loans.html":["loan.create","loan.payment","loan.payment.delete","loan.delete"],
    "savings.html":["savings.create","savings.movement","savings.movement.delete","savings.delete"],
    "goals.html":["goal.save","goal.delete"],
    "recurring.html":["recurring.create","recurring.pause","recurring.advance","recurring.delete"],
    "categories.html":["category.create","category.update"]
};
const titles:Record<AdvancedType,[string,string]>={
    "transfer.create":["Chuyển tiền","Add transfer"],"transfer.update":["Sửa chuyển tiền","Edit transfer"],"transfer.delete":["Xóa chuyển tiền","Delete transfer"],
    "budget.save":["Đặt / cập nhật hạn mức","Set / update budget"],"budget.delete":["Xóa ngân sách","Delete budget"],
    "loan.create":["Tạo khoản vay","Add loan"],"loan.payment":["Ghi thanh toán","Add payment"],"loan.payment.delete":["Xóa thanh toán","Delete payment"],"loan.delete":["Xóa khoản vay chưa có thanh toán","Delete loan without payments"],
    "savings.create":["Mở sổ tiết kiệm","Open savings plan"],"savings.movement":["Ghi biến động tiết kiệm","Add savings movement"],"savings.movement.delete":["Xóa biến động","Delete movement"],"savings.delete":["Xóa sổ chưa có lịch sử","Delete plan without movements"],
    "goal.save":["Tạo / cập nhật mục tiêu thủ công","Create / edit manual goal"],"goal.delete":["Xóa mục tiêu","Delete goal"],
    "recurring.create":["Tạo lịch định kỳ","Create recurring rule"],"recurring.pause":["Tạm dừng / tiếp tục","Pause / resume"],"recurring.advance":["Xử lý kỳ đến hạn","Process due occurrence"],"recurring.delete":["Xóa lịch","Delete rule"],
    "category.create":["Thêm danh mục","Add category"],"category.update":["Đổi tên / chuyển nhóm / lưu trữ","Rename / reparent / archive category"]
};
const names:Record<string,[string,string]>={
    id:["Bản ghi","Record"],name:["Tên","Name"],accountId:["Tài khoản","Account"],fromAccountId:["Từ tài khoản","From account"],toAccountId:["Đến tài khoản","To account"],amountMinor:["Số tiền","Amount"],date:["Ngày","Date"],note:["Ghi chú","Note"],month:["Tháng","Month"],currency:["Tiền tệ","Currency"],categoryId:["Danh mục","Category"],limitMinor:["Hạn mức","Limit"],direction:["Hướng khoản vay","Direction"],counterparty:["Đối tác","Counterparty"],principalMinor:["Tiền gốc","Principal"],startDate:["Ngày bắt đầu","Start date"],dueDate:["Ngày đến hạn (không bắt buộc)","Due date (optional)"],annualRateBps:["Lãi suất năm (%, ví dụ 5.25)","Annual interest (%, e.g. 5.25)"],loanId:["Khoản vay","Loan"],interestMinor:["Tiền lãi","Interest"],feeMinor:["Phí","Fee"],kind:["Loại","Kind"],initialMinor:["Tiền gửi ban đầu","Initial deposit"],maturityDate:["Ngày đáo hạn (sổ kỳ hạn)","Maturity date (fixed plan)"],interestMethod:["Cách tính lãi","Interest method"],savingsId:["Sổ tiết kiệm","Savings plan"],targetMinor:["Mục tiêu tiền","Target amount"],manualMinor:["Số tiền đã đạt","Saved amount"],deadline:["Hạn mục tiêu (không bắt buộc)","Deadline (optional)"],frequency:["Tần suất","Frequency"],endDate:["Ngày kết thúc (không bắt buộc)","End date (optional)"],paused:["Trạng thái","State"],action:["Xử lý kỳ","Occurrence action"],parentId:["Danh mục cha (tùy chọn)","Parent category (optional)"],archived:["Trạng thái","State"]
};
type Choice=readonly [string,string];
export function mountAdvancedEditor(parent:HTMLElement,language:"vi"|"en",page:string,submit:(command:AdvancedCommand)=>void){
    const en=language==="en",say=(vi:string,eng:string)=>en?eng:vi,ops=commands[page]??[];
    if(!ops.length)return undefined;
    const root=document.createElement("section");root.id="advanced-ledger-editor";root.hidden=true;
    const title=document.createElement("h4");title.textContent=say("Nghiệp vụ sổ chung","Shared ledger operations");
    const form=document.createElement("form"),select=document.createElement("select");form.id="advanced-command-form";select.id="advanced-command-type";select.setAttribute("aria-label",say("Nghiệp vụ","Operation"));
    for(const type of ops)select.add(new Option(titles[type][en?1:0],type));
    const fields=document.createElement("div"),error=document.createElement("p");error.id="advanced-command-error";error.setAttribute("role","status");
    const unit=document.createElement("p");unit.id="advanced-command-currency";
    const button=document.createElement("button");button.id="advanced-command-submit";button.type="submit";button.textContent=say("Lưu vào sổ chung","Save to shared ledger");
    form.append(select,fields,unit,button,error);root.append(title,form);parent.append(root);
    let backup:FinanceBackup|undefined,busy=false;
    const controls=new Map<string,HTMLInputElement|HTMLSelectElement>();
    const value=(key:string)=>controls.get(key)?.value??"";
    const op=()=>select.value as AdvancedType;
    const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");};
    function selectedCurrency(){
        const a=backup?.accounts.find(a=>a.id===(value("fromAccountId")||value("accountId")));
        const code=value("currency");return a?.currency??(isValidCurrency(code)?code:undefined);
    }
    function rowOptions(key:string):Choice[]|undefined{
        const b=backup;if(!b)return [];
        const type=op();
        const label=(vi:string,eng:string)=>say(vi,eng);
        const enumChoices=(items:string[]):Choice[]=>items.map(v=>[v,v]);
        if(["accountId","fromAccountId","toAccountId"].includes(key))return b.accounts.map(a=>[a.id,a.name+" ("+a.currency+")"]);
        if(key==="loanId")return b.loans.map(l=>[l.id,l.counterparty+" ("+l.currency+")"]);
        if(key==="savingsId")return b.savingsPlans.map(p=>[p.id,p.name+" ("+p.currency+")"]);
        if(key==="currency")return supportedCurrencies.map(c=>[c,c]);
        if(key==="categoryId")return [...(type==="recurring.create"?[["",label("Không phân loại","Uncategorized")] as Choice]:[]),...b.categories.filter(c=>!c.archived&&(type==="budget.save"?c.kind==="expense":c.kind===value("kind"))).map(c=>[c.id,c.name] as Choice)];
        if(key==="parentId")return [["",label("Không có","None")],...b.categories.filter(c=>(!c.archived||c.id===b.categories.find(x=>x.id===value("id"))?.parentId)&&c.id!==value("id")&&c.kind===(type==="category.update"?b.categories.find(x=>x.id===value("id"))?.kind:value("kind"))).map(c=>[c.id,c.name] as Choice)];
        if(key==="direction")return [["borrowed",label("Đi vay","Borrowed")],["lent",label("Cho vay","Lent")]];
        if(key==="kind"){
            if(type==="savings.create")return [["flexible",label("Linh hoạt","Flexible")],["fixed",label("Có kỳ hạn","Fixed")]];
            if(type==="savings.movement")return [["deposit",label("Gửi thêm","Deposit")],["withdrawal",label("Rút tiền","Withdrawal")],["interestCash",label("Lãi nhận tiền","Cash interest")],["interestCapitalized",label("Lãi nhập gốc","Capitalized interest")]];
            return [["expense",label("Chi","Expense")],["income",label("Thu","Income")]];
        }
        if(key==="interestMethod")return enumChoices(["simple","monthlyCompound"]);
        if(key==="frequency")return enumChoices(["daily","weekly","monthly","yearly"]);
        if(key==="paused")return [["true",label("Tạm dừng","Pause")],["false",label("Tiếp tục","Resume")]];
        if(key==="archived")return [["false",label("Đang dùng","Active")],["true",label("Lưu trữ","Archived")]];
        if(key==="action")return [["post",label("Ghi giao dịch","Post")],["skip",label("Bỏ qua kỳ","Skip")]];
        if(key==="id"){
            if(type.startsWith("transfer."))return b.transfers.map(t=>[t.id,t.date+" · "+b.accounts.find(a=>a.id===t.fromAccountId)?.name+" → "+b.accounts.find(a=>a.id===t.toAccountId)?.name+" · "+minorToDecimalString(t.amountMinor,t.currency)+" "+t.currency]);
            if(type.startsWith("budget."))return b.budgets.map(x=>[x.id,x.month+" · "+(b.categories.find(c=>c.id===x.categoryId)?.name??x.categoryId)+" · "+x.currency]);
            if(type==="loan.payment.delete")return b.loanPayments.map(p=>[p.id,p.date+" · "+b.loans.find(l=>l.id===p.loanId)?.counterparty+" · "+p.principalMinor]);
            if(type==="loan.delete")return b.loans.filter(l=>!b.loanPayments.some(p=>p.loanId===l.id)).map(l=>[l.id,l.counterparty+" ("+l.currency+")"]);
            if(type==="savings.movement.delete")return b.savingsMovements.map(m=>[m.id,m.date+" · "+b.savingsPlans.find(p=>p.id===m.savingsId)?.name+" · "+m.kind+" · "+m.amountMinor]);
            if(type==="savings.delete")return b.savingsPlans.filter(p=>!p.renewedFromId&&!b.savingsPlans.some(x=>x.renewedFromId===p.id)&&!b.savingsMovements.some(m=>m.savingsId===p.id)).map(p=>[p.id,p.name]);
            if(type==="goal.save")return [["",label("Mục tiêu mới","New goal")],...b.goals.filter(g=>g.sourceKind==="manual").map(g=>[g.id,g.name] as Choice)];
            if(type==="goal.delete")return b.goals.map(g=>[g.id,g.name]);
            if(type.startsWith("recurring."))return b.recurringRules.map(r=>[r.id,r.name+" · "+(nextOccurrence(r)??"—")]);
            if(type==="category.update")return b.categories.map(c=>[c.id,c.name+" ("+c.kind+")"]);
        }
        return undefined;
    }
    function choices(el:HTMLSelectElement,items:Choice[],preferred=""){
        el.replaceChildren();for(const [v,label] of items)el.add(new Option(label,v));
        if(items.some(i=>i[0]===preferred))el.value=preferred;
    }
    function updateOptions(key:string,preferred=value(key)){
        const el=controls.get(key),items=rowOptions(key);
        if(el instanceof HTMLSelectElement&&items)choices(el,items,preferred);
    }
    function set(key:string,v:string){const el=controls.get(key);if(el)el.value=v;}
    function prefill(){
        const b=backup;if(!b)return;
        if(op()==="transfer.update"){
            const r=b.transfers.find(t=>t.id===value("id"));if(r){set("fromAccountId",r.fromAccountId);set("toAccountId",r.toAccountId);set("amountMinor",minorToDecimalString(r.amountMinor,r.currency));set("date",r.date);set("note",r.note);}
        }
        if(op()==="category.update"){
            const r=b.categories.find(c=>c.id===value("id"));if(r){set("name",r.name);updateOptions("parentId",r.parentId??"");set("archived",String(r.archived));}
        }
        if(op()==="goal.save"){
            const r=b.goals.find(g=>g.id===value("id"));
            set("name",r?.name??"");set("currency",r?.currency??"VND");set("targetMinor",r?minorToDecimalString(r.targetMinor,r.currency):"");set("manualMinor",r?minorToDecimalString(r.manualMinor,r.currency):"0");set("deadline",r?.deadline??"");set("note",r?.note??"");
        }
        if(op()==="recurring.advance"){const r=b.recurringRules.find(r=>r.id===value("id"));set("date",r?nextOccurrence(r)??"":"");}
        if(op()==="recurring.pause"){const r=b.recurringRules.find(r=>r.id===value("id"));set("paused",String(!r?.paused));}
        currencyNotice();
    }
    function currencyNotice(){const c=selectedCurrency();unit.textContent=advancedFields[op()].some(k=>k.endsWith("Minor"))?say("Nhập tiền theo đơn vị: ","Enter amounts in: ")+(c??"—"):"";}
    function draw(){
        fields.replaceChildren();controls.clear();error.textContent="";
        for(const key of advancedFields[op()]){
            const wrap=document.createElement("label"),items=rowOptions(key);
            wrap.textContent=names[key]?.[en?1:0]??key;
            let el:HTMLInputElement|HTMLSelectElement;
            if(items){el=document.createElement("select");choices(el,items,key==="currency"?"VND":"");}
            else{
                const input=document.createElement("input");el=input;
                input.type=key==="month"?"month":["date","startDate","dueDate","maturityDate","deadline","endDate"].includes(key)?"date":"text";
                if(key==="date"||key==="startDate")input.value=today();
                if(key==="month")input.value=today().slice(0,7);
                if(["interestMinor","feeMinor","manualMinor","annualRateBps"].includes(key))input.value="0";
                if(key.endsWith("Minor")||key==="annualRateBps")input.inputMode="decimal";
                input.maxLength=key==="note"?1000:256;
            }
            el.id="advanced-field-"+key;controls.set(key,el);wrap.append(el);fields.append(wrap);
            el.onchange=()=>{
                if(key==="id")prefill();
                if(key==="kind"){updateOptions("categoryId");updateOptions("parentId");}
                // Changing currency must never silently reinterpret a previously entered amount.
                if(["accountId","fromAccountId","currency"].includes(key))for(const k of advancedFields[op()])if(k.endsWith("Minor"))set(k,"");
                currencyNotice();
            };
        }
        updateOptions("categoryId");updateOptions("parentId");prefill();currencyNotice();
        button.disabled=busy||!backup;
    }
    select.onchange=draw;
    form.onsubmit=event=>{
        event.preventDefault();if(!backup||busy)return;
        try{
            const command:AdvancedCommand={type:op()};
            const c=selectedCurrency();
            for(const key of advancedFields[op()]){
                const raw=value(key);
                if(key.endsWith("Minor")){if(!c||!raw.trim())throw Error("amount");command[key]=parseMoney(raw,c);}
                else if(key==="annualRateBps"){
                    if(!/^\d{1,6}(\.\d{1,2})?$/.test(raw))throw Error("rate");
                    const [whole,dec=""]=raw.split(".");command[key]=Number(whole)*100+Number(dec.padEnd(2,"0"));
                }else if(key==="paused"||key==="archived")command[key]=raw==="true";
                else command[key]=raw;
            }
            if(!window.confirm(say("Xác nhận "+titles[op()][0]+" vào sổ SQLite chung?","Confirm "+titles[op()][1]+" in the shared SQLite ledger?")))return;
            submit(command);
        }catch{error.textContent=say("Kiểm tra dữ liệu, tiền tệ và số tiền.","Check data, currency and amounts.");}
    };
    return {
        clear(){backup=undefined;root.hidden=true;fields.replaceChildren();controls.clear();unit.textContent=error.textContent="";},
        render(data:FinanceBackup){backup=data;root.hidden=false;draw();},
        busy(v:boolean){busy=v;select.disabled=v;for(const el of controls.values())el.disabled=v;button.disabled=v||!backup;}
    };
}
