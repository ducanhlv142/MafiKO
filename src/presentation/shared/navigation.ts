import type { MessageKey } from "./localization";
export const navigation = [
    {key:"home",href:"index.html",icon:"dashboard",group:"overview"},
    {key:"mind",href:"mind.html",icon:"mind",group:"overview"},
    {key:"accounts",href:"account-demo.html",icon:"wallet",group:"money"},
    {key:"transactions",href:"transactions.html",icon:"arrows",group:"money"},
    {key:"adjustments",href:"adjustments.html",icon:"adjust",group:"money"},
    {key:"budgets",href:"budgets.html",icon:"chart",group:"planning"},
    {key:"loans",href:"loans.html",icon:"loan",group:"planning"},
    {key:"savings",href:"savings.html",icon:"saving",group:"planning"},
    {key:"goals",href:"goals.html",icon:"target",group:"planning"},
    {key:"recurring",href:"recurring.html",icon:"repeat",group:"planning"},
    {key:"categories",href:"categories.html",icon:"layers",group:"system"},
    {key:"integrity",href:"integrity.html",icon:"shield",group:"system"},
    {key:"history",href:"history.html",icon:"history",group:"system"},
] as const satisfies readonly {key:MessageKey;href:string;icon:string;group:string}[];
export type NavEntry = typeof navigation[number];
export function normalizeSearch(value:string):string {
    return value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/đ/g,"d").trim().replace(/\s+/g," ");
}
export function searchNavigation(query:string,label:(key:MessageKey)=>string):NavEntry[] {
    const tokens=normalizeSearch(query).split(" ").filter(Boolean);
    return navigation.filter(item=>{
        const haystack=normalizeSearch(label(item.key)+" "+item.key+" "+item.href);
        return tokens.every(token=>haystack.includes(token));
    });
}
export function currentPage(path:string):NavEntry {
    const filename=path.split("/").pop()||"index.html";
    return navigation.find(n=>n.href===filename)??navigation[0];
}
