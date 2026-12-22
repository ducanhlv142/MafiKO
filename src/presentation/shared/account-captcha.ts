// The provider's scripts must NEVER execute in the financial workspace's origin.
export type CaptchaPolicy={required:boolean;providerEmail:boolean};
type Action="login"|"register"|"google"|"email_send"|"email_verify";
type Kind="local"|"provider";
export function mountAccountCaptcha(language:"en"|"vi"){
    const say=(vi:string,en:string)=>language==="en"?en:vi;
    const root=document.createElement("section");root.id="identity-captcha";root.hidden=true;
    const status=document.createElement("p");status.setAttribute("role","status");
    const cancel=document.createElement("button");cancel.id="identity-captcha-cancel";cancel.type="button";cancel.textContent=say("Hủy xác minh","Cancel verification");
    const slot=document.createElement("div");root.append(status,slot,cancel);
    let abort: (()=>void)|undefined;
    function challenge(action:Action,kind:Kind):Promise<string>{
        if(location.protocol!=="http:"||location.hostname!=="127.0.0.1"||!location.port||document.hidden||abort)throw Error("CAPTCHA_UNAVAILABLE");
        const origin="http://localhost:"+location.port;
        const frame=document.createElement("iframe");
        frame.title=say("Xác minh chống bot Cloudflare","Cloudflare anti-bot verification");
        frame.setAttribute("sandbox","allow-scripts allow-same-origin");
        frame.referrerPolicy="no-referrer";frame.style.width="100%";frame.style.height="180px";frame.style.border="0";
        status.textContent=kind==="provider"?say("Hoàn tất xác minh riêng cho dịch vụ email Supabase.","Complete the separate verification for Supabase email."):say("Hoàn tất xác minh chống bot để tiếp tục. Cần Internet.","Complete anti-bot verification to continue. Internet required.");
        root.hidden=false;
        return new Promise((resolve,reject)=>{
            const finish=(error?:string,token?:string)=>{
                if(!abort)return;
                abort=undefined;clearTimeout(timer);
                window.removeEventListener("message",receive);window.removeEventListener("pagehide",cancelRequest);
                document.removeEventListener("visibilitychange",checkVisibility);
                cancel.onclick=null;slot.replaceChildren();root.hidden=true;
                if(error||!token)reject(Error(error??"CAPTCHA_FAILED"));else resolve(token);
            };
            const cancelRequest=()=>finish("CAPTCHA_CANCELLED");
            const checkVisibility=()=>{if(document.hidden)cancelRequest();};
            const receive=(e:MessageEvent)=>{
                if(e.origin!==origin||e.source!==frame.contentWindow)return;
                const data=e.data;
                if(!data||data.type!=="mafiko-captcha-v1"||data.action!==action||data.kind!==kind)return;
                if(data.error==="CAPTCHA_UNAVAILABLE"||data.error==="CAPTCHA_FAILED"){finish(data.error);return;}
                if(typeof data.token!=="string"||data.token.length<1||data.token.length>2048||!/^[A-Za-z0-9._~-]+$/.test(data.token)){finish("CAPTCHA_FAILED");return;}
                finish(undefined,data.token);
            };
            const timer=window.setTimeout(()=>finish("CAPTCHA_UNAVAILABLE"),120000);
            abort=cancelRequest;cancel.onclick=cancelRequest;
            window.addEventListener("message",receive);window.addEventListener("pagehide",cancelRequest);
            document.addEventListener("visibilitychange",checkVisibility);
            frame.src=origin+"/captcha/"+action+"/"+kind;slot.replaceChildren(frame);
        });
    }
    return {root,cancel:()=>abort?.(),
        async tokens(policy:CaptchaPolicy,action:Action):Promise<{captchaToken?:string;providerCaptchaToken?:string}>{
            if(!policy.required)return {};
            // For email, provider redemption must be of a different token. Do not persist either.
            const captchaToken=await challenge(action,"local");
            const providerCaptchaToken=policy.providerEmail&&action==="email_send"?await challenge(action,"provider"):undefined;
            return {captchaToken,...(providerCaptchaToken?{providerCaptchaToken}:{})};
        }
    };
}
