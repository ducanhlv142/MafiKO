import { describe, expect, it } from "vitest";
import { MobileSupabaseAuth } from "../../src/infrastructure/cloud/mobile-supabase-auth.js";
import { MobileSession } from "../../src/application/mobile-session.js";
import { MobileOAuthFlow } from "../../src/application/mobile-oauth-flow.js";
const origin="https://abcdefghijklmnopqrst.supabase.co";
const config={url:origin,key:"sb_publishable_test123456789"};
const subject="12345678-1234-1234-1234-123456789abc";
const user={id:subject,email_confirmed_at:"2026-01-01",app_metadata:{provider:"google"}};
const token={access_token:"synthetic-token",token_type:"bearer",expires_in:600};
const verifier="a".repeat(43);
const signal=()=>new AbortController().signal;
describe("mobile Supabase auth transport",()=>{
    it("correlates the redirect instead of overriding upstream OAuth state",async()=>{
        const map=new Map<string,string>();
        const redirect="https://mobile.example.test/oauth-callback.html";
        const flow=new MobileOAuthFlow({getItem:k=>map.get(k)??null,setItem:(k,v)=>{map.set(k,v)},removeItem:k=>{map.delete(k)}},redirect);
        const pending=await flow.begin();
        const auth=new MobileSupabaseAuth(config);
        const url=new URL(auth.authorize(redirect,pending.state,pending.challenge));
        expect(url.origin).toBe(origin);
        expect(url.searchParams.has("state")).toBe(false);
        const callback=new URL(url.searchParams.get("redirect_to")!);
        callback.searchParams.set("code","example");
        const consumed=flow.consume(callback.href);
        expect(consumed.code).toBe("example");
    });
    it("verifies identity against the configured provider before establishing a session",async()=>{
        const calls:string[]=[];
        const fetcher:typeof fetch=async(input,init)=>{
            const url=String(input);calls.push(url);
            expect(init?.redirect).toBe("error");
            expect(init?.cache).toBe("no-store");
            if(url.endsWith("grant_type=pkce")){
                expect(JSON.parse(String(init?.body))).toEqual({auth_code:"example",code_verifier:verifier});
                return Response.json(token);
            }
            expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer synthetic-token");
            return Response.json(user);
        };
        const auth=new MobileSupabaseAuth(config,fetcher,()=>1000);
        const session=new MobileSession(()=>1000);
        expect(await session.authenticate({verify:async s=>(await auth.exchange("example",verifier,s)).identity})).toBe(true);
        expect(session.state).toEqual({status:"verified",identity:{issuer:origin+"/auth/v1",subject,expiresAt:601000}});
        expect(calls).toEqual([origin+"/auth/v1/token?grant_type=pkce",origin+"/auth/v1/user"]);
    });
    it("rejects invalid config and unconfirmed identity",async()=>{
        expect(()=>new MobileSupabaseAuth({...config,key:"sb_secret_test123456789"})).toThrow();
        const auth=new MobileSupabaseAuth(config,async input=>Response.json(String(input).endsWith("grant_type=pkce")?token:{...user,email_confirmed_at:null}));
        await expect(auth.exchange("example",verifier,signal())).rejects.toThrow();
    });
    it("rejects denied or oversized responses",async()=>{
        for(const response of [()=>new Response("",{status:401}),()=>new Response("x".repeat(131073))]){
            const auth=new MobileSupabaseAuth(config,async()=>response());
            await expect(auth.exchange("example",verifier,signal())).rejects.toThrow();
        }
    });
});
