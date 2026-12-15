import { uiIcon } from "../presentation/shared/ui-icons.js";
import { buildDashboard, dashboardCurrencies } from "../application/queries/dashboard.js";
import type { DashboardDue, DashboardSnapshot } from "../application/queries/dashboard";
import { isValidCurrency } from "../domain/finance/currency.js";
import { currentLanguage, formatDisplayMoney, formatBusinessDate, localizedError } from "../presentation/shared/localization.js";
import { openDatabase } from "./database.js";
import { readDashboardSnapshot } from "../infrastructure/indexeddb/finance-query.js";

const vi={
    title:"Tổng quan tài chính",subtitle:"Tài sản theo sổ, từng loại tiền tệ.",refresh:"Tải lại",filters:"Bộ lọc",currency:"Tiền tệ",month:"Tháng báo cáo",trend:"Xu hướng",six:"6 tháng",twelve:"12 tháng",
    worth:"Tài sản ròng",assets:"Tổng tài sản",liabilities:"Nợ phải trả",period:"Thu chi ròng",income:"Thu nhập",expense:"Chi phí ròng",net:"Chênh lệch",
    reportNote:"Gồm lãi đã nhập gốc, giảm trừ hoàn tiền; không bao gồm chuyển nội bộ và gốc vay/tiết kiệm.",
    monthly:"Xu hướng thu chi",historyWorth:"Xu hướng tài sản ròng",historical:"Tái dựng theo ngày hiệu lực của dữ liệu hiện còn, không phải ảnh chụp lịch sử bất biến.",
    spending:"Chi tiêu theo danh mục",positions:"Phân bổ tài sản / nợ",allocation:"Cơ cấu tài sản dương",budgets:"Ngân sách",goals:"Mục tiêu tài chính",openBudgets:"Quản lý ngân sách",openGoals:"Quản lý mục tiêu",
    due:"Đến hạn trong 30 ngày và quá hạn",dueNote:"Kỳ định kỳ chưa xử lý sớm nhất; khoản vay hiển thị gốc còn lại, không phải số tiền trả góp dự kiến.",
    health:"Chỉ số tài chính",healthNote:"Chỉ số mô tả dữ liệu đã ghi, không phải điểm tín dụng hay khuyến nghị đầu tư. Không quy đổi ngoại tệ.",
    liquid:"Số dư ròng tài khoản không gồm thẻ",savings:"Số dư tiết kiệm",ratio:"Nợ / tài sản",margin:"Chênh lệch / thu nhập",exceeded:"Ngân sách vượt hạn mức",overdue:"Mục quá hạn",
    name:"Tên",type:"Loại",date:"Ngày",amount:"Số tiền",remaining:"Còn thiếu",account:"Tài khoản",loan:"Khoản vay / cho vay",saving:"Sổ tiết kiệm",
    uncategorized:"Chưa phân loại",empty:"Chưa có dữ liệu.",noCurrency:"Chưa có tài khoản, ngân sách hoặc mục tiêu. Hãy tạo dữ liệu trước.",loading:"Đang đọc dữ liệu...",asOf:"Tính đến",
    recurringIncome:"Thu định kỳ",recurringExpense:"Chi định kỳ",loanPayable:"Nợ gốc đến hạn",loanReceivable:"Gốc cho vay đến hạn",savingsMaturity:"Tiết kiệm đáo hạn",goal:"Hạn mục tiêu",
    normal:"Bình thường",warning:"Gần hạn mức",reached:"Chạm hạn mức",exceededStatus:"Vượt hạn mức",active:"Đang thực hiện",completed:"Đã đạt",overdueStatus:"Quá hạn",
    openAccounts:"Tạo tài khoản",today:"Hôm nay",days:"ngày",dueIn:"Còn",overdueBy:"Quá",through:"Đến hết",
};
type Key=keyof typeof vi;
const en:Record<Key,string>={
    title:"Financial dashboard",subtitle:"Book values, separated by currency.",refresh:"Refresh",filters:"Filters",currency:"Currency",month:"Report month",trend:"Trend",six:"6 months",twelve:"12 months",
    worth:"Net worth",assets:"Total assets",liabilities:"Liabilities",period:"Net income and expenses",income:"Income",expense:"Net expenses",net:"Net result",
    reportNote:"Includes capitalized interest and refunds; excludes internal transfers and loan/savings principal.",
    monthly:"Income and expense trend",historyWorth:"Net worth trend",historical:"Reconstructed from currently retained effective-date records, not immutable historical statements.",
    spending:"Spending by category",positions:"Asset / liability positions",allocation:"Positive asset composition",budgets:"Budgets",goals:"Financial goals",openBudgets:"Manage budgets",openGoals:"Manage goals",
    due:"Due within 30 days and overdue",dueNote:"Earliest unresolved recurring occurrence; loans show outstanding principal, not predicted installments.",
    health:"Financial indicators",healthNote:"Descriptive book-data indicators, not a credit score or investment recommendation. No currency conversion.",
    liquid:"Net non-card account balances",savings:"Savings balance",ratio:"Liabilities / assets",margin:"Net result / income",exceeded:"Budgets exceeded",overdue:"Overdue items",
    name:"Name",type:"Type",date:"Date",amount:"Amount",remaining:"Remaining",account:"Account",loan:"Loan / receivable",saving:"Savings plan",
    uncategorized:"Uncategorized",empty:"No records.",noCurrency:"No accounts, budgets or goals yet. Create records first.",loading:"Reading data...",asOf:"As of",
    recurringIncome:"Recurring income",recurringExpense:"Recurring expense",loanPayable:"Loan principal due",loanReceivable:"Receivable principal due",savingsMaturity:"Savings maturity",goal:"Goal deadline",
    normal:"Normal",warning:"Near limit",reached:"Limit reached",exceededStatus:"Over limit",active:"In progress",completed:"Completed",overdueStatus:"Overdue",
    openAccounts:"Create account",today:"Today",days:"days",dueIn:"In",overdueBy:"Overdue by",through:"Through",
};
const lang=currentLanguage(),words=lang==="en"?en:vi;
const tr=(key:Key)=>words[key];
for(const node of document.querySelectorAll<HTMLElement>("[data-dash]"))node.textContent=tr(node.dataset.dash as Key);
for(const node of document.querySelectorAll<HTMLElement>("[data-panel-icon]")){const marker=document.createElement("span");marker.className="panel-icon";marker.append(uiIcon(node.dataset.panelIcon!));node.prepend(marker);}
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const filters=el<HTMLFieldSetElement>("filters"),currency=el<HTMLSelectElement>("currency"),month=el<HTMLInputElement>("month"),trend=el<HTMLSelectElement>("trend"),result=el("result"),status=el("status"),refreshButton=el<HTMLButtonElement>("refresh");
refreshButton.classList.add("refresh-control");refreshButton.setAttribute("aria-label",tr("refresh"));refreshButton.title=tr("refresh");const refreshLabel=document.createElement("span");refreshLabel.textContent=tr("refresh");refreshButton.replaceChildren(uiIcon("refresh"),refreshLabel);
let db:IDBDatabase|undefined,snapshot:DashboardSnapshot|undefined,busy=false;
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
function append(parent:HTMLElement,tag:string,text:string,cls?:string){const node=document.createElement(tag);node.textContent=text;if(cls)node.className=cls;parent.append(node);return node;}
function metric(parent:HTMLElement,label:string,value:string,cls?:string){const card=document.createElement("div");card.className="metric";const top=document.createElement("div");top.className="metric-top";const symbol=document.createElement("span");symbol.className="metric-icon";const key=label===tr("worth")?"dashboard":label===tr("assets")?"wallet":label===tr("liabilities")?"loan":label===tr("income")?"income":label===tr("expense")?"expense":label===tr("savings")?"saving":label===tr("overdue")?"calendar":"chart";symbol.append(uiIcon(key));top.append(symbol);append(top,"span",label);card.append(top);append(card,"strong",value,cls);parent.append(card);}
function table(id:string,headers:string[],rows:string[][]){
    const table=el<HTMLTableElement>(id);table.replaceChildren();
    const header=table.createTHead().insertRow();
    for(const label of headers){const th=document.createElement("th");th.scope="col";th.textContent=label;header.append(th);}
    const body=table.createTBody();
    for(const row of rows){const r=body.insertRow();for(const v of row)r.insertCell().textContent=v;}
    if(!rows.length){const td=body.insertRow().insertCell();td.colSpan=headers.length;td.textContent=tr("empty");}
}
function bar(parent:HTMLElement,percent:number){const track=document.createElement("span");track.className="track";track.setAttribute("aria-hidden","true");const fill=document.createElement("i");fill.style.width=Math.max(0,Math.min(100,percent))+"%";track.append(fill);parent.append(track);}
function entry(parent:HTMLElement,label:string,amount:string,description?:string,percent?:number,cls?:string){
    const item=document.createElement("div");item.className="entry";const row=document.createElement("div");
    append(row,"span",label);append(row,"strong",amount,cls);item.append(row);
    if(percent!==undefined)bar(item,percent);
    if(description)append(item,"p",description,"muted");parent.append(item);
}
function svgNode<K extends keyof SVGElementTagNameMap>(name:K,attrs:Record<string,string|number>){
    const n=document.createElementNS("http://www.w3.org/2000/svg",name);for(const [key,v] of Object.entries(attrs))n.setAttribute(key,String(v));return n;
}
type Data=ReturnType<typeof buildDashboard>;
function chart(parent:HTMLElement,data:Data,worth:boolean){
    parent.replaceChildren();
    const W=620,H=178,L=12,R=10,T=12,B=32,plot=H-T-B;
    const values=data.trend.flatMap(t=>worth?[t.netWorthMinor]:[t.incomeMinor,t.expenseMinor]);
    const min=Math.min(0,...values),max=Math.max(0,...values);
    const span=max-min||1,y=(v:number)=>T+(max-v)/span*plot;
    const step=(W-L-R)/data.trend.length;
    const svg=svgNode("svg",{viewBox:"0 0 "+W+" "+H,role:"img","aria-label":tr(worth?"historyWorth":"monthly")});
    for(let j=0;j<=4;j++){const gy=T+plot*j/4;svg.append(svgNode("line",{x1:L,x2:W-R,y1:gy,y2:gy,stroke:"var(--border)","stroke-width":.8,"stroke-dasharray":"3 5"}));}
    svg.append(svgNode("line",{x1:L,x2:W-R,y1:y(0),y2:y(0),stroke:"var(--strong-border)","stroke-width":1}));
    if(worth){const coords=data.trend.map((t,i)=>[L+step*(i+.5),y(t.netWorthMinor)]);const line=coords.map(([x,v],i)=>(i?"L":"M")+x+" "+v).join(" ");const area=line+" L"+coords.at(-1)![0]+" "+y(0)+" L"+coords[0][0]+" "+y(0)+" Z";svg.append(svgNode("path",{d:area,fill:"var(--chart-worth)",opacity:.10}));svg.append(svgNode("path",{d:line,fill:"none",stroke:"var(--chart-worth)","stroke-width":2.8,"stroke-linejoin":"round","stroke-linecap":"round",class:"worth-line"}));}
    for(const [i,t] of data.trend.entries()){
        const x=L+step*(i+.5);
        const series=worth?[[t.netWorthMinor,"var(--chart-worth)"] as const]:[[t.incomeMinor,"var(--chart-income)"] as const,[t.expenseMinor,"var(--chart-expense)"] as const];
        for(const [j,[value,color]] of series.entries()){
            const width=Math.min(18,step/(worth?2:3));
            if(worth){const point=svgNode("circle",{cx:x,cy:y(value),r:4,fill:color,stroke:"var(--surface)","stroke-width":1.7});const tip=svgNode("title",{});tip.textContent=t.month+": "+formatDisplayMoney(value,data.currency,lang);point.append(tip);svg.append(point);continue;}
            const rect=svgNode("rect",{x:x+(worth?-width/2:(j-1)*width),y:Math.min(y(0),y(value)),width:Math.max(1,width-2),height:Math.abs(y(value)-y(0)),fill:color,rx:2});
            const tip=svgNode("title",{});tip.textContent=t.month+": "+formatDisplayMoney(value,data.currency,lang);rect.append(tip);svg.append(rect);
        }
        const label=svgNode("text",{x,y:H-10,"font-size":10,fill:"var(--muted)","text-anchor":"middle"});
        label.textContent=t.month.slice(5)+"/"+t.month.slice(2,4);svg.append(label);
    }
    parent.append(svg);
    if(!worth){const legend=document.createElement("div");legend.className="legend";for(const [key,color] of [["income","var(--chart-income)"],["expense","var(--chart-expense)"]] as const){const s=append(legend,"span",tr(key));s.style.setProperty("--swatch",color);}parent.append(legend);}
}
function allocationChart(parent:HTMLElement,data:Data){
    parent.replaceChildren();
    const positive=data.positions.filter(p=>p.netMinor>0);
    const categories=[
        {label:tr("account"),value:positive.filter(p=>p.kind==="account").reduce((a,p)=>a+p.netMinor,0),color:"var(--chart-worth)"},
        {label:tr("saving"),value:positive.filter(p=>p.kind==="savings").reduce((a,p)=>a+p.netMinor,0),color:"var(--chart-income)"},
        {label:tr("loan"),value:positive.filter(p=>p.kind==="loan").reduce((a,p)=>a+p.netMinor,0),color:"var(--chart-expense)"},
    ].filter(p=>p.value>0);
    const total=data.total.assetsMinor;
    if(total===0){append(parent,"p",tr("empty"),"muted");return;}
    const svg=svgNode("svg",{viewBox:"0 0 120 120",role:"img","aria-label":tr("allocation")});
    svg.append(svgNode("circle",{cx:60,cy:60,r:43,fill:"none",stroke:"var(--border)","stroke-width":14}));
    let offset=0;
    const legend=document.createElement("div");legend.className="allocation-legend";
    for(const part of categories){
        const percent=part.value/total*100;
        const arc=svgNode("circle",{cx:60,cy:60,r:43,fill:"none",stroke:part.color,"stroke-width":14,pathLength:100,"stroke-dasharray":percent+" "+(100-percent),"stroke-dashoffset":-offset,transform:"rotate(-90 60 60)"});
        const tip=svgNode("title",{});tip.textContent=part.label+": "+formatDisplayMoney(part.value,data.currency,lang);arc.append(tip);svg.append(arc);offset+=percent;
        const line=document.createElement("div"),marker=document.createElement("i");marker.style.background=part.color;line.append(marker);
        append(line,"span",part.label);append(line,"strong",percent.toFixed(1)+"%");append(line,"small",formatDisplayMoney(part.value,data.currency,lang));legend.append(line);
    }
    const label=svgNode("text",{x:60,y:56,"text-anchor":"middle","font-size":11,fill:"var(--muted)"});label.textContent=data.currency;svg.append(label);
    const value=svgNode("text",{x:60,y:72,"text-anchor":"middle","font-size":14,"font-weight":750,fill:"var(--ink)"});value.textContent="100%";svg.append(value);
    parent.append(svg,legend);
}
function render(){
    if(!snapshot||!isValidCurrency(currency.value)){result.hidden=true;return;}
    const data=buildDashboard(snapshot,{currency:currency.value,asOf:today(),month:month.value,trendMonths:trend.value==="12"?12:6});
    const money=(v:number)=>formatDisplayMoney(v,data.currency,lang),pct=(v:number|null)=>v===null?"—":new Intl.NumberFormat(lang==="en"?"en-US":"vi-VN",{maximumFractionDigits:1}).format(v)+"%";
    const signed=(v:number)=>v<0?"negative":v>0?"positive":undefined;
    el("as-of").textContent=tr("asOf")+" "+formatBusinessDate(data.asOf,lang);
    el("period-label").textContent=data.month;
    for(const id of ["worth","period","categories","budgets","goals","health"])el(id).replaceChildren();
    metric(el("worth"),tr("worth"),money(data.total.netWorthMinor),signed(data.total.netWorthMinor));
    metric(el("worth"),tr("assets"),money(data.total.assetsMinor));metric(el("worth"),tr("liabilities"),money(data.total.liabilitiesMinor));
    metric(el("period"),tr("income"),money(data.period.incomeMinor));metric(el("period"),tr("expense"),money(data.period.expenseMinor));
    metric(el("period"),tr("net"),money(data.period.netMinor),signed(data.period.netMinor));
    chart(el("flow-chart"),data,false);chart(el("worth-chart"),data,true);
    table("trend-table",[tr("month"),tr("through"),tr("income"),tr("expense"),tr("net"),tr("worth")],
        data.trend.map(t=>[t.month,t.through,money(t.incomeMinor),money(t.expenseMinor),money(t.netMinor),money(t.netWorthMinor)]));
    const largest=Math.max(1,...data.categories.map(c=>Math.abs(c.amountMinor)));
    for(const c of data.categories)entry(el("categories"),c.label??tr("uncategorized"),money(c.amountMinor),undefined,Math.abs(c.amountMinor)/largest*100,c.amountMinor<0?"positive":undefined);
    if(!data.categories.length)append(el("categories"),"p",tr("empty"),"muted");
    allocationChart(el("allocation-chart"),data);
    table("positions",[tr("name"),tr("type"),tr("amount")],data.positions.map(p=>[
        p.kind==="loan"?p.record.counterparty:p.record.name,tr(p.kind==="savings"?"saving":p.kind),money(p.netMinor),
    ]));
    for(const b of data.budgets)entry(el("budgets"),b.label,money(b.spentMinor)+" / "+money(b.budget.limitMinor),tr(b.status==="exceeded"?"exceededStatus":b.status)+" · "+pct(b.usagePercent),b.usagePercent);
    if(!data.budgets.length)append(el("budgets"),"p",tr("empty"),"muted");
    for(const g of data.goals)entry(el("goals"),g.goal.name,money(g.savedMinor)+" / "+money(g.goal.targetMinor),tr(g.status==="overdue"?"overdueStatus":g.status)+" · "+pct(g.percent)+" · "+tr("remaining")+": "+money(g.remainingMinor),g.percent);
    if(!data.goals.length)append(el("goals"),"p",tr("empty"),"muted");
    const destinations:Record<DashboardDue["kind"],string>={recurringIncome:"recurring.html",recurringExpense:"recurring.html",loanPayable:"loans.html",loanReceivable:"loans.html",savingsMaturity:"savings.html",goal:"goals.html"};
    table("due",[tr("date"),tr("type"),tr("name"),tr("amount")],data.due.map(d=>[
        d.date+" · "+(d.daysRemaining===0?tr("today"):d.daysRemaining<0?tr("overdueBy")+" "+(-d.daysRemaining)+" "+tr("days"):tr("dueIn")+" "+d.daysRemaining+" "+tr("days")),tr(d.kind),d.name,money(d.amountMinor),
    ]));
    const dueRows=el<HTMLTableElement>("due").tBodies[0].rows;
    data.due.forEach((d,i)=>{const cell=dueRows[i].cells[2],link=document.createElement("a");link.href="./"+destinations[d.kind];link.textContent=d.name;cell.replaceChildren(link);});
    const h=el("health");
    metric(h,tr("liquid"),money(data.health.liquidNetMinor));metric(h,tr("savings"),money(data.health.savingsMinor));
    metric(h,tr("ratio"),pct(data.health.liabilityAssetPercent));metric(h,tr("margin"),pct(data.health.netIncomePercent));
    metric(h,tr("exceeded"),String(data.health.budgetsExceeded));metric(h,tr("overdue"),String(data.health.overdueItems));
    result.hidden=false;
}
function safeRender(){try{render();status.textContent="";}catch(e){result.hidden=true;status.textContent=localizedError(e,lang);}}
async function refresh(){
    if(busy)return;busy=true;filters.disabled=true;refreshButton.disabled=true;result.hidden=true;el("welcome").hidden=true;status.textContent=tr("loading");
    try{
        db??=await openDatabase();const next=await readDashboardSnapshot(db);snapshot=next;
        const previous=currency.value,codes=dashboardCurrencies(next);
        currency.replaceChildren(...codes.map(c=>new Option(c,c)));
        if(isValidCurrency(previous)&&codes.includes(previous))currency.value=previous;else if(codes.includes("VND"))currency.value="VND";
        month.max=today().slice(0,7);if(!month.value||month.value>month.max)month.value=month.max;
        if(!codes.length){
            status.textContent="";
            el("welcome-title").textContent=lang==="en"?"Start managing your money":"Bắt đầu quản lý tài chính";
            el("welcome-copy").textContent=lang==="en"?"Add your first account or restore a backup to see your actual financial overview.":"Thêm tài khoản đầu tiên hoặc khôi phục bản sao để xem tổng quan tài chính thực tế.";
            el("welcome-account").textContent=lang==="en"?"Add account":"Thêm tài khoản";
            el("welcome-restore").textContent=lang==="en"?"Restore backup":"Khôi phục bản sao";
            el("welcome").hidden=false;
        }
        else safeRender();
    }catch(e){snapshot=undefined;status.textContent=localizedError(e,lang);}
    finally{busy=false;filters.disabled=!snapshot||!currency.value;refreshButton.disabled=false;}
}
for(const control of [currency,month,trend])control.onchange=()=>{if(!busy)safeRender();};
refreshButton.onclick=()=>void refresh();
window.addEventListener("focus",()=>void refresh());
window.addEventListener("pagehide",()=>{db?.close();db=undefined;});
void refresh();