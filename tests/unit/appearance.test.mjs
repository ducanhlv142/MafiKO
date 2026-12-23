import {describe,it,expect,vi,afterEach} from "vitest";
import {readFileSync} from "node:fs";
import {compileFunction} from "node:vm";
import {normalizeSeason,normalizeTheme,readSeason,saveSeason,applySeason,effectiveSeason,applyTheme,applyMode,applySwitches,readSwitches,saveSwitches,readTheme,SEASON_KEY,THEME_KEY,DECOR_KEY,MOTION_KEY,CALM_KEY} from "../../src/presentation/shared/theme.js";
import {themes} from "../../src/presentation/themes/theme-catalog.js";

const earlyScript=readFileSync(new URL("../../frontend/scripts/theme-init.js",import.meta.url),"utf8");
// Compiled once: a new VM context for each of ~12,800 days is slower than the test limit on CI.
const runEarlyScript=compileFunction(earlyScript,["Date","document","matchMedia","localStorage"]);
const date=(month,day,year=2026)=>new Date(year,month-1,day,12);
afterEach(()=>vi.unstubAllGlobals());
/** Run the pre-paint script against a fake document and return the attributes it set. */
function prepaint(stored,now,{blocked=false,dark=false}={}){
    const root={dataset:{}};
    runEarlyScript(
        Object.assign(class{constructor(){return now;}},{UTC:Date.UTC}),
        {documentElement:root},()=>({matches:dark}),
        {getItem(key){if(blocked)throw Error("blocked");return stored[key]??null;}}
    );
    return {...root.dataset};
}
function runtime(stored,now,{dark=false}={}){
    const root={dataset:{}},theme=normalizeTheme(stored[THEME_KEY]);
    applyTheme(theme,root);applyMode(theme,root,dark);applySeason(normalizeSeason(stored[SEASON_KEY]),root,now);
    applySwitches({decor:stored[DECOR_KEY]!=="off",motion:stored[MOTION_KEY]!=="reduced",calm:stored[CALM_KEY]==="on"},root);
    return root.dataset;
}
describe("Appearance preferences",()=>{
    it.each([[12,14,"classic"],[12,15,"christmas"],[12,26,"christmas"],[12,27,"new-year"],[1,5,"new-year"],[1,6,"classic"],[3,20,"sakura"],[4,21,"classic"],[7,22,"ocean"],[10,1,"autumn"],[11,16,"classic"]])("resolves the automatic theme for %i/%i",(month,day,expected)=>{
        expect(effectiveSeason("auto",date(month,day))).toBe(expected);
        expect(effectiveSeason("classic",date(month,day))).toBe("classic");
        expect(effectiveSeason("tet",date(month,day))).toBe("tet");
    });
    it("places Tết by the Vietnamese lunar calendar",()=>{
        // Tết 2027 is 6 February; the theme runs from eight days before to the 7th day.
        for(const [month,day,expected] of [[1,28,"classic"],[1,29,"tet"],[2,6,"tet"],[2,12,"tet"],[2,13,"classic"]])expect(effectiveSeason("auto",date(month,day,2027))).toBe(expected);
        // 2030 starts on 2 February in Vietnam, not 3 February as in China.
        expect(effectiveSeason("auto",date(1,25,2030))).toBe("tet");expect(effectiveSeason("auto",date(2,9,2030))).toBe("classic");
    });
    it("keeps color mode and theme independent and removes attributes for defaults",()=>{
        const root={dataset:{}};
        applyTheme("dark",root);applySeason("christmas",root);
        expect(root.dataset).toEqual({theme:"dark",season:"christmas"});
        applyTheme("system",root);expect(root.dataset).toEqual({season:"christmas"});
        applySeason("classic",root);expect(root.dataset).toEqual({});
        applyMode("system",root,true);expect(root.dataset).toEqual({mode:"dark"});
        applyMode("light",root,true);expect(root.dataset).toEqual({mode:"light"});
    });
    it("writes only the season preference and handles restricted storage",()=>{
        const root={dataset:{theme:"light"}};
        const setItem=vi.fn();vi.stubGlobal("document",{documentElement:root});
        vi.stubGlobal("localStorage",{getItem:k=>k===THEME_KEY?"light":"bogus",setItem});
        expect(readTheme()).toBe("light");expect(readSeason()).toBe("auto");
        saveSeason("christmas");expect(setItem).toHaveBeenCalledExactlyOnceWith(SEASON_KEY,"christmas");
        vi.stubGlobal("localStorage",{getItem(){throw Error("blocked")},setItem(){throw Error("blocked")}});
        expect(readSeason()).toBe("auto");expect(readTheme()).toBe("system");expect(readSwitches()).toEqual({decor:true,motion:true,calm:false});
        expect(()=>saveSeason("classic")).not.toThrow();expect(()=>saveSwitches({decor:false,motion:false,calm:true})).not.toThrow();
        expect(root.dataset).toEqual({theme:"light",decor:"off",motion:"reduced",calm:"on"});
    });
    it("keeps preferences saved by v1.0.0-rc.1 valid",()=>{
        expect(["auto","classic","christmas"].map(normalizeSeason)).toEqual(["auto","classic","christmas"]);
        expect(["unknown",null,undefined,"__proto__"].map(normalizeSeason)).toEqual(["auto","auto","auto","auto"]);
    });
    it("keeps the pre-paint script consistent with the runtime for every preference",()=>{
        const seasons=[undefined,"auto","unknown",...themes.map(t=>t.id)];
        for(const now of [date(12,14),date(12,15),date(12,27),date(1,1),date(2,8)])for(const season of seasons)for(const theme of [undefined,"light","dark","system"])for(const dark of [false,true]){
            const stored={[SEASON_KEY]:season,[THEME_KEY]:theme};
            expect(prepaint(stored,now,{dark})).toEqual(runtime(stored,now,{dark}));
        }
        const all={[DECOR_KEY]:"off",[MOTION_KEY]:"reduced",[CALM_KEY]:"on"};
        expect(prepaint(all,date(5,5))).toEqual(runtime(all,date(5,5)));
        expect(prepaint({},date(5,5),{blocked:true})).toEqual(runtime({},date(5,5)));
    });
    it("agrees on the automatic theme for every day from 2026 to 2060",()=>{
        const wrong=[];
        for(let t=Date.UTC(2026,0,1);t<=Date.UTC(2060,11,31);t+=86400000){
            const d=new Date(t),now=date(d.getUTCMonth()+1,d.getUTCDate(),d.getUTCFullYear());
            if((prepaint({},now).season??"classic")!==effectiveSeason("auto",now))wrong.push(d.toISOString().slice(0,10));
        }
        expect(wrong).toEqual([]);
    });
});
