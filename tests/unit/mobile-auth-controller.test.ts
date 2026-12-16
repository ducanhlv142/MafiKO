import {describe,it,expect} from "vitest";
import {MobileAuthController,type MobileAuthTransport} from "../../src/application/mobile-auth-controller.js";
import {MobileOAuthFlow} from "../../src/application/mobile-oauth-flow.js";
const redirect="https://mobile.example.test/oauth-callback.html";
const identity={issuer:"https://example.test/auth/v1",subject:"owner-a",expiresAt:2000};
function setup(exchange?:MobileAuthTransport["exchange"]){
    const map=new Map<string,string>();
    let now=1000;
    const flow=new MobileOAuthFlow({getItem:k=>map.get(k)??null,setItem:(k,v)=>{map.set(k,v)},removeItem:k=>{map.delete(k)}},redirect,()=>now);
    const controller=new MobileAuthController(flow,{
        authorize:(r,s)=>r+"?code=example&state="+s,
        exchange:exchange??(async()=>({identity,accessToken:"synthetic-token"}))
    },()=>now);
    return {controller,map,expire:()=>{now=2000}};
}
describe("mobile auth coordinator",()=>{
    it("scrubs callback before exchange and keeps token out of storage",async()=>{
        let scrubbed=false;
        const {controller,map}=setup(async()=>{expect(scrubbed).toBe(true);return {identity,accessToken:"synthetic-token"}});
        const url=await controller.startGoogle();
        expect(await controller.finishGoogle(url,()=>{scrubbed=true})).toBe(true);
        expect(map.size).toBe(0);
        expect(await controller.withAuthorization(async (id,token)=>[id.subject,token])).toEqual(["owner-a","synthetic-token"]);
        controller.signOut();
        await expect(controller.withAuthorization(async()=>true)).rejects.toThrow();
    });
    it("rejects replay and clears prior authorization",async()=>{
        const {controller}=setup();
        const url=await controller.startGoogle();
        expect(await controller.finishGoogle(url,()=>{})).toBe(true);
        expect(await controller.finishGoogle(url,()=>{})).toBe(false);
        expect(controller.state.status).toBe("signed-out");
    });
    it("does not restore credentials after logout during exchange",async()=>{
        let resolve!:(v:{identity:typeof identity;accessToken:string})=>void;
        const pending=new Promise<{identity:typeof identity;accessToken:string}>(r=>{resolve=r});
        const {controller}=setup(()=>pending);
        const url=await controller.startGoogle();
        const result=controller.finishGoogle(url,()=>{});
        controller.signOut();
        resolve({identity,accessToken:"synthetic-token"});
        expect(await result).toBe(false);
        expect(controller.state.status).toBe("signed-out");
    });
    it("aborts active operations on logout and rejects stale results",async()=>{
        const {controller}=setup();
        await controller.finishGoogle(await controller.startGoogle(),()=>{});
        let resolve!:(v:boolean)=>void;
        let observed:AbortSignal|undefined;
        const pending=new Promise<boolean>(r=>{resolve=r});
        const operation=controller.withAuthorization(async (_id,_token,signal)=>{observed=signal;return pending});
        controller.signOut();
        expect(observed?.aborted).toBe(true);
        resolve(true);
        await expect(operation).rejects.toThrow();
    });
    it("denies access after expiry",async()=>{
        const {controller,expire}=setup();
        await controller.finishGoogle(await controller.startGoogle(),()=>{});
        expire();
        expect(controller.state.status).toBe("expired");
        await expect(controller.withAuthorization(async()=>true)).rejects.toThrow();
    });
});
