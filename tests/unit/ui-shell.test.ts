import {describe,it,expect,vi} from "vitest";
import {navigation,currentPage,normalizeSearch,searchNavigation} from "../../src/presentation/shared/navigation.js";
import {normalizeTheme,readTheme,applyTheme,THEME_KEY} from "../../src/presentation/shared/theme.js";
import {translate} from "../../src/presentation/shared/localization.js";
describe("MafiKO UI shell",()=>{
    it("provides a unique stable destination for all thirteen pages",()=>{
        expect(navigation).toHaveLength(13);
        expect(new Set(navigation.map(n=>n.href)).size).toBe(13);
        expect(currentPage("/mafiko/")).toBe(navigation[0]);
        expect(currentPage("/mafiko/savings.html").key).toBe("savings");
    });
    it("searches translated page names without accents, not financial records",()=>{
        const label=(key:Parameters<typeof translate>[0])=>translate(key,"vi");
        expect(normalizeSearch("  ĐỊNH   kỳ ")).toBe("dinh ky");
        expect(searchNavigation("dinh ky",label).map(n=>n.key)).toEqual(["recurring"]);
        expect(searchNavigation("tiet kiem",label).map(n=>n.key)).toEqual(["savings"]);
        expect(searchNavigation("unmatched",label)).toEqual([]);
        expect(searchNavigation("",label)).toHaveLength(13);
    });
    it("supports English aliases independently of active language",()=>{
        expect(searchNavigation("savings",k=>translate(k,"vi")).map(n=>n.key)).toEqual(["savings"]);
    });
    it("validates appearance preferences and defaults safely",()=>{
        expect(["light","dark","system",null,"bad"].map(normalizeTheme)).toEqual(["light","dark","system","system","system"]);
        vi.stubGlobal("localStorage",{getItem:(key:string)=>key===THEME_KEY?"dark":null});
        try{expect(readTheme()).toBe("dark");}finally{vi.unstubAllGlobals();}
    });
    it("removes explicit theme for system mode",()=>{
        const root={dataset:{}} as HTMLElement;
        applyTheme("dark",root);expect(root.dataset.theme).toBe("dark");
        applyTheme("light",root);expect(root.dataset.theme).toBe("light");
        applyTheme("system",root);expect(root.dataset.theme).toBeUndefined();
    });
    it("falls back when storage is unavailable",()=>{
        vi.stubGlobal("localStorage",{getItem(){throw new Error("blocked");}});
        try{expect(readTheme()).toBe("system");}finally{vi.unstubAllGlobals();}
    });
});