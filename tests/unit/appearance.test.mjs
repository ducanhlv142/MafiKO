import {describe,it,expect,vi,afterEach} from "vitest";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {normalizeSeason,readSeason,saveSeason,applySeason,effectiveSeason,applyTheme,readTheme,SEASON_KEY,THEME_KEY} from "../../src/presentation/shared/theme.js";

const earlyScript=readFileSync(new URL("../../frontend/scripts/theme-init.js",import.meta.url),"utf8");
const date=(month,day)=>new Date(2026,month-1,day,12);
afterEach(()=>vi.unstubAllGlobals());
describe("Appearance preferences",()=>{
    it.each([[12,14,"classic"],[12,15,"christmas"],[12,22,"christmas"],[12,26,"christmas"],[12,27,"classic"],[1,1,"classic"],[7,22,"classic"]])("resolves automatic season for %i/%i",(month,day,expected)=>{
        expect(effectiveSeason("auto",date(month,day))).toBe(expected);
        expect(effectiveSeason("classic",date(month,day))).toBe("classic");
        expect(effectiveSeason("christmas",date(month,day))).toBe("christmas");
    });
    it("keeps color and season independent and removes attributes for defaults",()=>{
        const root={dataset:{}};
        applyTheme("dark",root);applySeason("christmas",root);
        expect(root.dataset).toEqual({theme:"dark",season:"christmas"});
        applyTheme("system",root);expect(root.dataset).toEqual({season:"christmas"});
        applySeason("classic",root);expect(root.dataset).toEqual({});
    });
    it("writes only the season preference and handles restricted storage",()=>{
        const root={dataset:{theme:"light"}};
        const setItem=vi.fn();vi.stubGlobal("document",{documentElement:root});
        vi.stubGlobal("localStorage",{getItem:k=>k===THEME_KEY?"light":"bogus",setItem});
        expect(readTheme()).toBe("light");expect(readSeason()).toBe("auto");
        saveSeason("christmas");expect(setItem).toHaveBeenCalledExactlyOnceWith(SEASON_KEY,"christmas");
        vi.stubGlobal("localStorage",{getItem(){throw Error("blocked")},setItem(){throw Error("blocked")}});
        expect(readSeason()).toBe("auto");expect(readTheme()).toBe("system");
        expect(()=>saveSeason("classic")).not.toThrow();expect(root.dataset).toEqual({theme:"light"});
    });
    it("keeps prepaint script consistent with runtime for explicit, invalid and blocked preferences",()=>{
        for(const d of [date(12,14),date(12,15),date(12,26),date(12,27),date(1,1)]){
            for(const season of [null,"auto","classic","christmas","unknown","blocked"]){
                for(const theme of [null,"light","dark","system"]){
                    const root={dataset:{}},keys=[];
                    runInNewContext(earlyScript,{
                        Date:class{constructor(){return d;}},
                        document:{documentElement:root},
                        localStorage:{getItem(key){keys.push(key);if(season==="blocked")throw Error("blocked");return key===THEME_KEY?theme:season;}}
                    });
                    const expected={dataset:{}};
                    applyTheme(season==="blocked"?"system":theme==="light"||theme==="dark"?theme:"system",expected);
                    applySeason(normalizeSeason(season),expected,d);
                    expect(root.dataset).toEqual(expected.dataset);
                    expect(keys).toEqual([THEME_KEY,SEASON_KEY]);
                }
            }
        }
    });
});
