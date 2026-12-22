import {describe,it,expect} from "vitest";
import {MobileAuthController} from "../../src/application/mobile-auth-controller.js";
import {MobileOAuthFlow} from "../../src/application/mobile-oauth-flow.js";
import {MobileSupabaseAuth} from "../../src/infrastructure/cloud/mobile-supabase-auth.js";
const origin="https://abcdefghijklmnopqrst.supabase.co",issuer=origin+"/auth/v1";
const subject="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",id="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",challenge="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const other="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
function setup(enrolled=true){
    let now=1000,level="aal2",answerSubject=subject,status=enrolled?"verified":"unverified",hasFactor=enrolled,malformed=false;
    const storage=new Map<string,string>();
    const jwt=(aal:string,sub=subject)=>"e30."+btoa(JSON.stringify({iss:issuer,sub,aal,exp:600})).replace(/=/g,"")+".mock";
    const tokens=(aal:string,sub=subject)=>Response.json({access_token:jwt(aal,sub),expires_in:600,token_type:"bearer"});
    const fetcher:typeof fetch=async(input,options)=>{
        const path=new URL(String(input)).pathname,body=options?.body?JSON.parse(String(options.body)):undefined;
        if(path==="/auth/v1/token")return tokens("aal1");
        const bearer=new Headers(options?.headers).get("Authorization")!.slice(7);
        const claims=JSON.parse(atob(bearer.split(".")[1]));
        if(path==="/auth/v1/user")return Response.json({id:claims.sub,email_confirmed_at:"2026-01-01",app_metadata:{provider:"google"},factors:malformed?{}:hasFactor?[{id,status,factor_type:"totp"}]:[]});
        if(path==="/auth/v1/factors"){hasFactor=true;status="unverified";return Response.json({id,totp:{secret:"JBSWY3DPEHPK3PXP"}});}
        if(path==="/auth/v1/factors/"+id&&options?.method==="DELETE"){hasFactor=false;return Response.json({id});}
        if(path==="/auth/v1/factors/"+id+"/challenge")return Response.json({id:challenge});
        if(path==="/auth/v1/factors/"+id+"/verify"){
            expect(body.challenge_id).toBe(challenge);
            if(body.code!=="123456")return Response.json({}, {status:400});
            status="verified";return tokens(level,answerSubject);
        }
        throw Error("Unexpected path");
    };
    const transport=new MobileSupabaseAuth({url:origin,key:"sb_publishable_synthetic_test"},fetcher,()=>now);
    const redirect="https://example.test/mobile-cloud.html";
    const flow=new MobileOAuthFlow({getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v)},removeItem:k=>{storage.delete(k)}},redirect,()=>now);
    const controller=new MobileAuthController(flow,transport,()=>now);
    const login=async()=>{const url=new URL(await controller.startGoogle());const callback=new URL(url.searchParams.get("redirect_to")!);callback.searchParams.set("code","synthetic");return controller.finishGoogle(callback.href,()=>{});};
    return {controller,storage,login,setLevel:(v:string)=>level=v,setSubject:(v:string)=>answerSubject=v,expire:()=>now+=300001,enrollElsewhere:()=>{hasFactor=true;status="verified";},malform:()=>malformed=true};
}
describe("mobile native cloud MFA",()=>{
    it("denies authorization until same-subject verified AAL2, rejects wrong factor/code and stores no tokens",async()=>{
        const {controller,storage,login,setLevel,setSubject}=setup();
        expect(await login()).toBe(true);expect(controller.state.status).toBe("mfa-required");
        expect(storage.size).toBe(0);
        await expect(controller.withAuthorization(async()=>true)).rejects.toThrow();
        await expect(controller.confirmMfa(other,"123456")).rejects.toThrow();
        await expect(controller.confirmMfa(id,"000000")).rejects.toThrow();
        setLevel("aal1");await expect(controller.confirmMfa(id,"123456")).rejects.toThrow();
        setLevel("aal2");setSubject(other);await expect(controller.confirmMfa(id,"123456")).rejects.toThrow();
        setSubject(subject);expect(await controller.confirmMfa(id,"123456")).toBe(true);
        expect(controller.state.status).toBe("verified");expect(controller.mfaEnabled).toBe(true);
        expect(await controller.withAuthorization(async identity=>identity.subject)).toBe(subject);
        controller.signOut();await expect(controller.withAuthorization(async()=>true)).rejects.toThrow();
    });
    it("enrolls and cancels an unverified factor; validates setup before enabling",async()=>{
        const {controller,login}=setup(false);
        expect(await login()).toBe(true);expect(controller.state.status).toBe("verified");
        expect(await controller.startMfa()).toEqual({id,setupKey:"JBSWY3DPEHPK3PXP"});
        await controller.cancelMfa();await expect(controller.confirmMfa(id,"123456")).rejects.toThrow();
        await controller.startMfa();expect(await controller.confirmMfa(id,"123456")).toBe(true);
        expect(controller.mfaEnabled).toBe(true);
    });
    it("expires pending sessions and rejects malformed factor metadata",async()=>{
        const {controller,login,expire,malform}=setup();
        await login();expire();expect(controller.state.status).toBe("expired");
        await expect(controller.confirmMfa(id,"123456")).rejects.toThrow();
        malform();expect(await login()).toBe(false);
    });
    it("blocks stale AAL1 finance access when another device enrolls",async()=>{
        const {controller,login,enrollElsewhere}=setup(false);
        await login();enrollElsewhere();let called=false;
        await expect(controller.withAuthorization(async()=>{called=true;})).rejects.toThrow();
        expect(called).toBe(false);expect(controller.state.status).toBe("signed-out");
    });
});
