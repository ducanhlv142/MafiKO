import { ask } from "./ask.js";
import { asCategoryTree } from "../categories/category-picker.js";
import type {FinanceBackup} from "../../storage/backup";
import type {SharedCommand} from "../../application/commands/shared-ledger-command";
import type {Account} from "../../domain/finance/account";
import {accountKinds} from "../../domain/finance/account.js";
import {supportedCurrencies,isValidCurrency} from "../../domain/finance/currency.js";
import {parseMoney,minorToDecimalString,formatMoney} from "../../domain/finance/money.js";
import {buildFinanceOverview} from "../../domain/finance/finance-overview.js";

export function mountLedgerEditor(parent:HTMLElement,language:"vi"|"en",submit:(command:SharedCommand)=>void,storage:"sqlite"|"mobile"="sqlite"){
    const say=(vi:string,en:string)=>language==="en"?en:vi;
    const box=document.createElement("section");box.id="shared-ledger-editor";box.hidden=true;
    let data:FinanceBackup|undefined;
    const title=document.createElement("h4");title.textContent=say("Ghi chép trực tiếp vào sổ chung","Edit shared ledger");
    const notice=document.createElement("p");notice.textContent=storage==="mobile"?say("Chỉ ghi sổ tài khoản trên thiết bị này. Đọc lại sau khi đồng bộ.","Writes only this device account ledger. Read again after sync."):say("Các thay đổi bên dưới chỉ ghi SQLite. Trang nghiệp vụ cũ không đồng bộ. Tải lại sổ trước khi chỉnh sửa trên trình duyệt khác.","Changes below write SQLite only. Legacy finance pages do not sync. Reload the shared ledger before editing in another browser.");
    const form=document.createElement("form");form.id="shared-command-form";
    const error=document.createElement("p");error.id="shared-editor-error";error.setAttribute("role","status");
    const field=(id:string,label:string,element:HTMLInputElement|HTMLSelectElement)=>{
        const wrap=document.createElement("label");wrap.textContent=label;wrap.append(element);element.id=id;form.append(wrap);return wrap;
    };
    const select=()=>document.createElement("select");
    const input=(type="text")=>{const e=document.createElement("input");e.type=type;return e;};
    function options(el:HTMLSelectElement,items:readonly (readonly [string,string])[],preferred=""){
        el.replaceChildren();for(const [value,label] of items){const option=document.createElement("option");option.value=value;option.textContent=label;el.append(option);}
        if(items.some(i=>i[0]===preferred))el.value=preferred;
    }
    const operation=select();field("shared-command-type",say("Thao tác","Action"),operation);
    options(operation,[["transaction.create",say("Thêm giao dịch","Add transaction")],["transaction.update",say("Sửa giao dịch","Edit transaction")],["transaction.delete",say("Xóa giao dịch","Delete transaction")],["account.create",say("Thêm tài khoản tài chính","Add financial account")],["account.rename",say("Đổi tên tài khoản","Rename account")],["account.delete",say("Xóa tài khoản không có liên kết","Delete unreferenced account")]]);
    const account=select(),accountField=field("shared-command-account",say("Tài khoản","Account"),account);
    const transaction=select(),txField=field("shared-command-transaction",say("Giao dịch","Transaction"),transaction);
    const name=input(),nameField=field("shared-command-name",say("Tên tài khoản","Account name"),name);name.maxLength=100;
    const accountKind=select(),accountKindField=field("shared-command-account-kind",say("Loại tài khoản","Account kind"),accountKind);
    options(accountKind,accountKinds.map(k=>[k,k]));
    const currency=select(),currencyField=field("shared-command-currency",say("Tiền tệ","Currency"),currency);options(currency,supportedCurrencies.map(c=>[c,c]),"VND");
    const kind=select(),kindField=field("shared-command-kind",say("Loại giao dịch","Transaction kind"),kind);options(kind,[["expense",say("Chi","Expense")],["income",say("Thu","Income")]]);
    const category=select(),categoryField=field("shared-command-category",say("Danh mục","Category"),category);
    const amount=input(),amountField=field("shared-command-amount",say("Số tiền (đơn vị tiền tệ)","Amount (major currency units)"),amount);amount.inputMode="decimal";amount.maxLength=32;
    const date=input("date"),dateField=field("shared-command-date",say("Ngày","Date"),date);
    const note=input(),noteField=field("shared-command-note",say("Ghi chú","Note"),note);note.maxLength=1000;
    const button=document.createElement("button");button.id="shared-command-submit";button.type="submit";button.textContent=storage==="mobile"?say("Lưu sổ mobile","Save mobile ledger"):say("Lưu vào SQLite","Save to SQLite");form.append(button);
    const list=document.createElement("ul");list.id="shared-account-balances";
    function selectedAccount(){return data?.accounts.find(a=>a.id===account.value);}
    function selectedTx(){return data?.transactions.find(t=>t.id===transaction.value);}
    function ordinary(t:FinanceBackup["transactions"][number]){
        return !t.id.startsWith("recurring:")&&t.refundOfId===undefined&&t.allocations===undefined&&!data?.transactions.some(x=>x.refundOfId===t.id);
    }
    function categories(preferred=""){
        options(category,[["",say("Không phân loại","Uncategorized")],...(data?.categories.filter(c=>c.kind===kind.value&&(!c.archived||c.id===preferred)).map(c=>[c.id,c.name+(c.archived?" (archived)":"")] as [string,string])??[])],preferred);
        asCategoryTree(category,data?.categories??[]);
    }
    function today(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");}
    function fill(){
        const op=operation.value,createAccount=op==="account.create",rename=op==="account.rename",createTx=op==="transaction.create",update=op==="transaction.update",delTx=op==="transaction.delete",delAccount=op==="account.delete";
        accountField.hidden=!(createTx||rename||delAccount);txField.hidden=!(update||delTx);
        nameField.hidden=!(createAccount||rename);accountKindField.hidden=currencyField.hidden=!createAccount;
        kindField.hidden=categoryField.hidden=noteField.hidden=!(createTx||update);amountField.hidden=dateField.hidden=!(createAccount||createTx||update);
        date.max=today();date.value=today();amount.value="";note.value="";name.value=rename?selectedAccount()?.name??"":"";
        if(update){const t=selectedTx(),a=data?.accounts.find(a=>a.id===t?.accountId);if(t&&a){kind.value=t.kind;amount.value=minorToDecimalString(t.amountMinor,a.currency);date.value=t.date;note.value=t.note;categories(t.categoryId??"");}else categories();}
        else categories();
        button.disabled=!data||((createTx||rename||delAccount)&&!selectedAccount())||((update||delTx)&&!selectedTx());
        error.textContent="";
    }
    operation.onchange=fill;account.onchange=fill;transaction.onchange=fill;kind.onchange=()=>categories();
    form.onsubmit=async event=>{
        event.preventDefault();if(!data||button.disabled)return;
        try{
            const op=operation.value;let command:SharedCommand;
            if(op==="account.create"){
                if(!isValidCurrency(currency.value))throw Error();
                command={type:op,name:name.value,kind:accountKind.value as Account["kind"],currency:currency.value,openingBalanceMinor:parseMoney(amount.value,currency.value),openingBalanceDate:date.value};
            }else if(op==="account.rename"||op==="account.delete"){
                const a=selectedAccount();if(!a)throw Error();
                command=op==="account.rename"?{type:op,id:a.id,name:name.value}:{type:op,id:a.id};
            }else if(op==="transaction.create"||op==="transaction.update"){
                const t=selectedTx(),a=op==="transaction.create"?selectedAccount():data.accounts.find(a=>a.id===t?.accountId);if(!a||(op==="transaction.update"&&!t))throw Error();
                const values={kind:kind.value as "income"|"expense",amountMinor:parseMoney(amount.value,a.currency),date:date.value,note:note.value,categoryId:category.value||null};
                command=op==="transaction.create"?{type:op,accountId:a.id,...values}:{type:op,id:t!.id,...values};
            }else if(op==="transaction.delete"){const t=selectedTx();if(!t)throw Error();command={type:op,id:t.id};}
            else throw Error();
            if(!await ask({title:say("Ghi thay đổi này?","Save this change?"),text:storage==="mobile"?say("Thay đổi được ghi vào sổ mobile.","The change goes to the mobile ledger."):say("Thay đổi được ghi vào sổ SQLite trên PC.","The change goes to the SQLite ledger on this PC."),action:say("Ghi vào sổ","Save to ledger")}))return;
            submit(command);
        }catch{error.textContent=say("Kiểm tra số tiền, tài khoản và các trường nhập.","Check the amount, account and input fields.");}
    };
    box.append(title,notice,list,form,error);parent.append(box);
    return {
        clear(){data=undefined;box.hidden=true;list.replaceChildren();account.replaceChildren();transaction.replaceChildren();category.replaceChildren();for(const e of [name,amount,date,note])e.value="";error.textContent="";},
        render(backup:FinanceBackup){
            data=backup;box.hidden=false;list.replaceChildren();
            for(const p of buildFinanceOverview(backup).positions.filter(p=>p.kind==="account")){
                const li=document.createElement("li");li.textContent=p.record.name+" · "+formatMoney(p.balanceMinor,p.currency,language==="en"?"en-US":"vi-VN");list.append(li);
            }
            options(account,backup.accounts.map(a=>[a.id,a.name+" ("+a.currency+")"]));
            options(transaction,backup.transactions.filter(ordinary).map(t=>[t.id,t.date+" · "+(backup.accounts.find(a=>a.id===t.accountId)?.name??"")+" · "+t.kind+" · "+minorToDecimalString(t.amountMinor,backup.accounts.find(a=>a.id===t.accountId)!.currency)+" · "+t.note.slice(0,80)]));
            fill();
        },
        busy(value:boolean){for(const el of form.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>("input,select,button"))el.disabled=value;if(!value&&data)button.disabled=(!selectedAccount()&&["account.rename","account.delete","transaction.create"].includes(operation.value))||(!selectedTx()&&["transaction.update","transaction.delete"].includes(operation.value));}
    };
}
