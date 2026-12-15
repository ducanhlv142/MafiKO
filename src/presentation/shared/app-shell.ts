import {isSharedWorkspace,workspaceHref} from "./workspace-mode.js";
import { localizeStaticWorkspace, workspaceText } from "./workspace-localization.js";
import { currentLanguage, readLanguagePreference, saveLanguagePreference, translate } from "./localization.js";
import type { Language, MessageKey } from "./localization";
import { navigation, currentPage, searchNavigation } from "./navigation.js";
import type { NavEntry } from "./navigation";
import { readTheme, applyTheme, saveTheme, normalizeTheme, THEME_KEY } from "./theme.js";
import { uiIcon } from "./ui-icons.js";

const lang=currentLanguage(),english=lang==="en";
const label=(key:MessageKey)=>translate(key,lang);
const say=(vi:string,en:string)=>english?en:vi;
const active=currentPage(location.pathname),shared=isSharedWorkspace(location.search);
const header=document.querySelector<HTMLElement>("#app-header");
const nav=document.querySelector<HTMLElement>("#app-nav");
const page=document.querySelector<HTMLElement>("main");
applyTheme(readTheme());
window.addEventListener("storage",e=>{if(e.key===THEME_KEY||e.key===null){const next=readTheme();applyTheme(next);const control=document.querySelector<HTMLSelectElement>("#app-theme");if(control)control.value=next;}});
function element<K extends keyof HTMLElementTagNameMap>(tag:K,cls?:string,text?:string){
    const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;
}
function navLink(item:NavEntry,cls="nav-link"){
    const a=element("a",cls);a.href=shared?workspaceHref(item.href,true):"./"+item.href;a.append(uiIcon(item.icon),element("span",undefined,label(item.key)));
    if(active.href===item.href)a.setAttribute("aria-current","page");return a;
}
function button(text:string,icon:string,cls="icon-button"){
    const b=element("button",cls);b.type="button";b.setAttribute("aria-label",text);b.title=text;b.append(uiIcon(icon));return b;
}
function selectControl(id:string,title:string,options:readonly (readonly [string,string])[],value:string,change:(v:string)=>void){
    const wrap=element("label","shell-control");wrap.append(element("span","sr-only",title));
    const select=element("select");select.id=id;select.setAttribute("aria-label",title);
    for(const [key,text] of options)select.add(new Option(text,key));
    select.value=value;select.onchange=()=>change(select.value);wrap.append(select);return wrap;
}
if(nav&&header&&page){
    const workspace=page, navigationPane=nav;
    localizeStaticWorkspace(page,lang);
    document.title=workspaceText(document.title,lang);
    document.body.classList.add("shell-ready");
    nav.replaceChildren();
    nav.classList.remove("fallback-nav");
    nav.classList.add("app-nav");
    const brand=element("a","brand");brand.href=shared?workspaceHref("index.html",true):"./index.html";const logo=element("img","brand-logo");logo.src="./assets/mafiko-mark.svg";logo.alt="";logo.width=42;logo.height=42;brand.append(logo,element("span","brand-name","MafiKO"));
    nav.append(brand);
    const groups={overview:say("Tổng quan","Overview"),money:say("Dòng tiền","Money"),planning:say("Kế hoạch","Planning"),system:say("Hệ thống","System")};
    for(const group of Object.keys(groups) as (keyof typeof groups)[]){
        const section=element("div","nav-group");section.append(element("p","nav-caption",groups[group]));
        for(const item of navigation.filter(n=>n.group===group))section.append(navLink(item));nav.append(section);
    }
    const privacy=element("div","local-note");privacy.append(uiIcon("lock"),element("span",undefined,say("Dữ liệu trên thiết bị","Local data")));nav.append(privacy);
    header.className="app-header";
    const mobile=button(say("Mở điều hướng","Open navigation"),"menu");mobile.id="nav-toggle";mobile.setAttribute("aria-controls","app-nav");mobile.setAttribute("aria-expanded","false");
    const crumb=element("div","breadcrumb");crumb.append(element("span","crumb-brand","MafiKO"),uiIcon("chevron"),element("strong",undefined,label(active.key)));
    const search=button(say("Tìm chức năng","Find a page"),"search","search-trigger");search.id="app-search";
    search.append(element("span",undefined,say("Tìm chức năng","Search pages")),element("kbd",undefined,"Ctrl K"));
    const quick=element("a","quick-create");quick.href=shared?workspaceHref("transactions.html#shared-command-form",true):"./transactions.html#entry";quick.append(uiIcon("plus"),element("span",undefined,say("Giao dịch","Transaction")));quick.title=say("Mở form giao dịch mới","Open new transaction form");
    function flag(code:Language|"auto"){
        if(code==="auto")return uiIcon("globe");
        const img=element("img","language-flag");img.src="./assets/flag-"+(code==="vi"?"vn":"gb")+".svg";img.alt="";img.width=26;img.height=18;return img;
    }
    const languageButton=element("button","language-trigger");languageButton.type="button";languageButton.id="app-language";
    languageButton.setAttribute("aria-label",label("language"));languageButton.setAttribute("aria-haspopup","dialog");languageButton.setAttribute("aria-expanded","false");languageButton.setAttribute("aria-controls","language-dialog");
    const preference=readLanguagePreference();languageButton.dataset.preference=preference;
    languageButton.append(flag(lang),element("span","language-code",lang.toUpperCase()),uiIcon("down"));
    const languageDialog=element("dialog","language-dialog");languageDialog.id="language-dialog";languageDialog.setAttribute("aria-labelledby","language-title");
    const languageTitle=element("h2",undefined,label("language"));languageTitle.id="language-title";languageDialog.append(languageTitle);
    const languageClose=button(say("Đóng","Close"),"close");languageClose.classList.add("language-close");languageClose.onclick=()=>languageDialog.close();languageDialog.append(languageClose);
    for(const [code,name,description] of [["vi","Tiếng Việt","Vietnamese"],["en","English","English"],["auto",say("Tự động","Automatic"),say("Theo ngôn ngữ trình duyệt","Browser language")]] as const){
        const choice=element("button","language-option");choice.type="button";choice.dataset.language=code;
        choice.setAttribute("aria-pressed",String(preference===code));
        const text=element("span","language-option-text");text.append(element("strong",undefined,name),element("small",undefined,description));
        choice.append(flag(code),text);if(preference===code)choice.append(uiIcon("check"));
        choice.onclick=()=>{if(preference===code){languageDialog.close();return;}saveLanguagePreference(code);location.reload();};
        languageDialog.append(choice);
    }
    document.body.append(languageDialog);
    languageButton.onclick=()=>{languageDialog.showModal();languageButton.setAttribute("aria-expanded","true");};
    languageDialog.addEventListener("close",()=>{languageButton.setAttribute("aria-expanded","false");languageButton.focus();});
    header.append(mobile,crumb,search,quick,languageButton,
        selectControl("app-theme",say("Giao diện","Appearance"),[["system",say("Tự động","System")],["light",say("Sáng","Light")],["dark",say("Tối","Dark")]],readTheme(),v=>saveTheme(normalizeTheme(v))));
    // Thumb-reachable mobile navigation. The sidebar still exposes every workspace.
    const bottom=element("nav","mobile-tabs");bottom.id="mobile-tabs";bottom.setAttribute("aria-label",say("Điều hướng nhanh","Quick navigation"));
    const tabLabels={home:say("Tổng quan","Overview"),accounts:say("Ví","Wallets"),transactions:say("Thu chi","Ledger"),budgets:say("Ngân sách","Budget")};
    for(const key of ["home","accounts","transactions","budgets"] as const){
        const entry=navigation.find(item=>item.key===key)!;
        const link=navLink(entry,"mobile-tab");
        link.querySelector("span")!.textContent=tabLabels[key];bottom.append(link);
    }
    const more=button(say("Thêm chức năng","More pages"),"menu","mobile-tab");more.id="mobile-more";
    more.setAttribute("aria-controls","app-nav");more.setAttribute("aria-expanded","false");
    more.append(element("span",undefined,say("Thêm","More")));bottom.append(more);document.body.append(bottom);
    const shade=element("button","nav-shade");shade.type="button";shade.tabIndex=-1;shade.setAttribute("aria-label",say("Đóng điều hướng","Close navigation"));shade.hidden=true;document.body.append(shade);
    function setNav(open:boolean,restore=false){
        shade.hidden=!open;
        document.body.classList.toggle("nav-open",open);mobile.setAttribute("aria-expanded",String(open));
        workspace.inert=open;bottom.inert=open;more.setAttribute("aria-expanded",String(open));
        // Keep the visible disclosure control focused when opening. The first
        // Tab moves into the drawer; focus is never attempted on a hidden link.
        if(open||restore)mobile.focus({preventScroll:true});
    }
    mobile.onclick=()=>{const open=!document.body.classList.contains("nav-open");setNav(open,!open);};
    more.onclick=()=>setNav(true);
    shade.onclick=()=>setNav(false,true);
    nav.addEventListener("click",e=>{if((e.target as Element).closest("a"))setNav(false);});
    const mobileMedia=matchMedia("(max-width: 900px)");
    mobileMedia.addEventListener("change",()=>setNav(false));
    // Native modal provides focus containment and Escape; only navigation is searched.
    const palette=element("dialog","command-palette");palette.id="app-palette";palette.setAttribute("aria-labelledby","palette-title");
    const heading=element("div","palette-heading"),title=element("h2",undefined,say("Đi đến chức năng","Go to a page"));title.id="palette-title";
    const close=button(say("Đóng","Close"),"close");heading.append(title,close);
    const input=element("input");input.type="search";input.placeholder=say("Nhập tên trang…","Search pages…");input.setAttribute("aria-label",title.textContent!);
    const results=element("div","palette-results");const hint=element("p","muted",say("Enter để mở • Esc để đóng","Enter to open • Esc to close"));
    palette.append(heading,input,results,hint);document.body.append(palette);
    function renderMatches(){results.replaceChildren();for(const item of searchNavigation(input.value,label))results.append(navLink(item,"palette-link"));if(!results.children.length)results.append(element("p","muted",label("empty")));}
    function openPalette(){if(palette.open)return;setNav(false);input.value="";renderMatches();palette.showModal();input.focus();}
    search.onclick=openPalette;close.onclick=()=>palette.close();input.oninput=renderMatches;
    input.onkeydown=e=>{if(e.key==="Enter"){const first=results.querySelector<HTMLAnchorElement>("a");if(first){e.preventDefault();first.click();}}else if(e.key==="ArrowDown"){e.preventDefault();results.querySelector<HTMLAnchorElement>("a")?.focus();}};
    palette.addEventListener("close",()=>search.focus());
    document.addEventListener("keydown",e=>{
        if(document.body.classList.contains("nav-open")){
            if(e.key==="Escape"){e.preventDefault();setNav(false,true);}
            if(e.key==="Tab"){
                const targets=[mobile,...navigationPane.querySelectorAll<HTMLAnchorElement>("a[href]")];
                const index=targets.indexOf(document.activeElement as HTMLButtonElement|HTMLAnchorElement);
                const next=index<0?(e.shiftKey?targets.length-1:0):(index+(e.shiftKey?-1:1)+targets.length)%targets.length;
                e.preventDefault();targets[next].focus({preventScroll:true});
            }
        }
        if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"&&!document.querySelector("dialog[open]:not(#app-palette)")){e.preventDefault();openPalette();}
    });
    const headingIcon=page.querySelector("h1");if(headingIcon&&active.key!=="home"){headingIcon.classList.add("page-title");const marker=element("span","page-title-icon");marker.append(uiIcon(active.icon));const key=headingIcon.dataset.i18n as MessageKey|undefined;if(key){headingIcon.textContent=label(key);headingIcon.removeAttribute("data-i18n");}headingIcon.prepend(marker);}
    // Native table semantics are retained; wrappers only provide local horizontal scroll.
    for(const table of page.querySelectorAll("table")){
        if(table.parentElement?.matches(".table-scroll,.scroll,.table-frame"))continue;
        const wrap=element("div","table-frame");table.before(wrap);wrap.append(table);
    }
    // Give existing static forms a stable layout without replacing controllers or values.
    page.querySelectorAll<HTMLFormElement>(".legacy-form").forEach(form=>form.classList.add("form-surface"));
    const skip=document.querySelector<HTMLElement>(".skip-link");if(skip)skip.textContent=say("Đến nội dung chính","Skip to content");
    page.tabIndex=-1;
}
document.documentElement.lang=lang;
for(const node of document.querySelectorAll<HTMLElement>("[data-i18n]")){
    const key=node.dataset.i18n as MessageKey|undefined;if(key)node.textContent=label(key);
}
