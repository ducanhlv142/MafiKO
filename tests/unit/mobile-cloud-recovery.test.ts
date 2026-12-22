import {describe,it,expect} from "vitest";
import {MobileAuthController} from "../../src/application/mobile-auth-controller.js";
import {MobileOAuthFlow} from "../../src/application/mobile-oauth-flow.js";
import {MobileSupabaseAuth} from "../../src/infrastructure/cloud/mobile-supabase-auth.js";
const issuer="https://abcdefghijklmnopqrst.supabase.co/auth/v1",subject="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const main="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",backup="cccccccc-cccc-4ccc-8ccc-cccccccccccc",challenge="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const primary={id:main,status:"verified",factor_type:"totp",friendly_name:"Main phone"};
const secondary={id:backup,status:"verified",factor_type:"totp",friendly_name:"Backup phone"};
const seed="JBSWY3DPEHPK3PXP";
function setup(two=false){
    let factors=two?[{...primary},{...secondary}]:[{...primary}];
    let deletes=0,logout=0,failDelete=false,failLogout=false,dropTarget=false,wrongSubject=false;
    const storage=new Map<string,string>();
    const tokens=(aal:string)=>Response.json({access_token:"e30."+btoa(JSON.stringify({iss:issuer,sub:wrongSubject?challenge:subject,aal,exp:600})).replace(/=/g,"")+".mock",expires_in:600,token_type:"bearer",refresh_token:"private-refresh"});
    const fetcher:typeof fetch=async(input,options)=>{
        const path=new URL(String(input)).pathname,body=options?.body?JSON.parse(String(options.body)):undefined;
        if(path==="/auth/v1/token")return tokens("aal1");
        const bearer=new Headers(options?.headers).get("Authorization")!.slice(7),claims=JSON.parse(atob(bearer.split(".")[1]));
        if(path==="/auth/v1/user")return Response.json({id:claims.sub,email_confirmed_at:"2026-01-01",app_metadata:{provider:"google"},factors});
        if(path==="/auth/v1/factors"){
            expect(claims.aal).toBe("aal2");expect(body.friendly_name).toBe("Backup phone");
            factors.push({...secondary,status:"unverified"});return Response.json({id:backup,totp:{secret:seed}});
        }
        if(path==="/auth/v1/logout"){expect(new URL(String(input)).searchParams.get("scope")).toBe("global");logout++;return new Response(null,{status:failLogout?503:204});}
        const match=/^\/auth\/v1\/factors\/([^/]+)(?:\/(challenge|verify))?$/.exec(path);
        if(!match)throw Error("Unexpected path");
        const factor=factors.find(f=>f.id===match[1]);if(!factor)return Response.json({}, {status:404});
        if(match[2]==="challenge")return Response.json({id:challenge});
        if(match[2]==="verify"){
            expect(body.challenge_id).toBe(challenge);
            if(body.code!==(factor.id===main?"123456":"654321"))return Response.json({}, {status:400});
            factor.status="verified";
            if(dropTarget){factors=factors.filter(f=>f.id!==main);dropTarget=false;}
            return tokens("aal2");
        }
        if(options?.method==="DELETE"){
            expect(claims.aal).toBe("aal2");deletes++;factors=factors.filter(f=>f.id!==factor.id);
            if(failDelete)throw Error("Network failed after deletion");
            return Response.json({id:factor.id});
        }
        throw Error("Unexpected request");
    };
    const transport=new MobileSupabaseAuth({url:issuer.replace("/auth/v1",""),key:"sb_publishable_synthetic_test"},fetcher,()=>1000);
    const redirect="https://example.test/mobile-cloud.html";
    const flow=new MobileOAuthFlow({getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v)},removeItem:k=>{storage.delete(k)}},redirect,()=>1000);
    const controller=new MobileAuthController(flow,transport,()=>1000);
    const login=async(factor?:string)=>{const url=new URL(await controller.startGoogle());const callback=new URL(url.searchParams.get("redirect_to")!);callback.searchParams.set("code","synthetic");expect(await controller.finishGoogle(callback.href,()=>{})).toBe(true);if(factor)expect(await controller.confirmMfa(factor,factor===main?"123456":"654321")).toBe(true);};
    const add=(code="123456")=>controller.startMfa({name:"Backup phone",proofFactorId:main,code});
    const remove=(code="654321")=>controller.removeMfa({factorId:main,proofFactorId:backup,code});
    return {controller,storage,login,add,remove,counts:()=>({deletes,logout}),failDelete:()=>failDelete=true,failLogout:()=>failLogout=true,dropTarget:()=>dropTarget=true,wrongSubject:()=>wrongSubject=true};
}
describe("mobile cloud authenticator recovery",()=>{
    it("requires existing TOTP proof, adds backup, logs in using backup, then removes lost device",async()=>{
        const {controller,storage,login,add,remove,counts}=setup();
        await login();
        expect(controller.state.status).toBe("mfa-required");
        await expect(add()).rejects.toThrow();await expect(remove()).rejects.toThrow();
        await controller.confirmMfa(main,"123456");
        await expect(controller.startMfa({name:"Backup phone"})).rejects.toThrow();
        await expect(add("000000")).rejects.toThrow();
        expect(await add()).toEqual({id:backup,setupKey:seed});
        expect(controller.mfaFactors.map(f=>f.id)).toEqual([main]);
        await controller.cancelMfa();
        expect(await add()).toEqual({id:backup,setupKey:seed});
        expect(await controller.confirmMfa(backup,"654321")).toBe(true);
        expect(controller.mfaFactors.map(f=>f.label)).toEqual(["Main phone","Backup phone"]);
        await login(backup);await controller.refreshMfa();
        expect(await remove()).toEqual({removed:true,sessionsRevoked:true});
        expect(counts()).toEqual({deletes:2,logout:1});expect(controller.state.status).toBe("signed-out");expect(storage.size).toBe(0);
        await login();expect(controller.state).toEqual({status:"mfa-required",factors:[{id:backup,label:"Backup phone"}]});
        await expect(controller.confirmMfa(main,"123456")).rejects.toThrow();
        await controller.confirmMfa(backup,"654321");
        await expect(controller.removeMfa({factorId:backup,proofFactorId:backup,code:"654321"})).rejects.toThrow();
        expect(counts().deletes).toBe(2);
    });
    it("denies same factor, wrong code, stale provider list and mismatched subject",async()=>{
        const {controller,login,remove,counts,dropTarget,wrongSubject}=setup(true);await login(backup);
        await expect(controller.removeMfa({factorId:main,proofFactorId:main,code:"123456"})).rejects.toThrow();
        await expect(remove("000000")).rejects.toThrow();
        wrongSubject();await expect(remove()).rejects.toThrow();
        expect(counts().deletes).toBe(0);
        const fresh=setup(true);await fresh.login(backup);fresh.dropTarget();
        await expect(fresh.remove()).rejects.toThrow();expect(fresh.counts().deletes).toBe(0);
    });
    it("signs out after ambiguous deletion and reports logout failure separately",async()=>{
        const a=setup(true);await a.login(backup);a.failDelete();
        expect(await a.remove()).toEqual({removed:false,sessionsRevoked:false});expect(a.controller.state.status).toBe("signed-out");
        const b=setup(true);await b.login(backup);b.failLogout();
        expect(await b.remove()).toEqual({removed:true,sessionsRevoked:false});expect(b.controller.state.status).toBe("signed-out");
        await expect(b.controller.withAuthorization(async()=>true)).rejects.toThrow();
    });
});
