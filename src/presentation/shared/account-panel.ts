import {mountAccountCaptcha,type CaptchaPolicy} from "./account-captcha.js";
import {mountAutomation} from "./automation-panel.js";
import {initAiPanel} from "./ai-panel.js";
import {mountCloudSync} from "./cloud-sync-panel.js";
import {mountSharedLedger} from "./shared-ledger-panel.js";
type Profile={id:string;handle:string;createdAt:number;provider:"local"|"google"|"email";issuer?:string};
type AccountSession={active:false}|{active:true;user:Profile;csrf:string;expiresAt:number};
type SessionInfo={ref:string;current:boolean;expiresAt:number;idleExpiresAt:number};
type ResponseData={storage?:{connected:boolean;initialized:boolean;revision:number};sessions?:SessionInfo[];apiVersion:1;session:AccountSession;error?:string;providers?:{local:boolean;google:boolean;email:boolean};authorizationUrl?:string;captcha?:CaptchaPolicy};
export function initAccountPanel(language:"vi"|"en",options:{sharedWorkspace?:boolean}={}){
    const main=document.querySelector("main");if(!main)return;
    const say=(vi:string,en:string)=>language==="en"?en:vi;
    const panel=document.createElement("section");panel.className="pwa-panel";panel.id="identity-panel";
    const heading=document.createElement("h2");heading.textContent=say("Tài khoản MafiKO","MafiKO account");
    const notice=document.createElement("p");notice.textContent=options.sharedWorkspace?say("Các trang trong chế độ sổ chung chỉ đọc SQLite theo tài khoản. Đăng nhập để truy cập; đồng bộ cloud chỉ khi xác nhận thủ công. Sổ riêng IndexedDB không bị thay đổi.","Shared workspace pages use the account-bound SQLite ledger only. Sign in to access it; cloud sync is manual and explicit. The browser ledger is unchanged."):say("Sổ chung SQLite có thể chỉnh sửa trong khung riêng và được gắn với tài khoản. Các trang nghiệp vụ cũ vẫn sử dụng sổ riêng từng trình duyệt. Đăng xuất không khóa sổ IndexedDB cũ. Không tự tải dữ liệu lên cloud.","The editable shared SQLite workspace is account-bound. Existing finance pages still use browser-specific ledgers. Signing out does not lock the legacy IndexedDB ledger. No automatic cloud upload.");
    const status=document.createElement("p");status.id="identity-status";status.setAttribute("role","status");
    const form=document.createElement("form");form.autocomplete="on";form.hidden=true;
    const field=(id:string,label:string,type:string,auto:string)=>{const wrap=document.createElement("label");wrap.textContent=label;const input=document.createElement("input");input.id=id;input.type=type;input.setAttribute("autocomplete",auto);input.required=true;wrap.append(input);form.append(wrap);return input;};
    const handle=field("identity-handle",say("Tên đăng nhập local","Local username"),"text","username");handle.minLength=3;handle.maxLength=32;handle.pattern="[a-zA-Z0-9][a-zA-Z0-9_.\\-]{2,31}";
    const password=field("identity-password",say("Mật khẩu local (ít nhất 12 ký tự)","Local password (at least 12 characters)"),"password","current-password");password.minLength=12;password.maxLength=256;
    const actions=document.createElement("div");actions.className="actions";
    function button(id:string,label:string,container:HTMLElement=actions){const b=document.createElement("button");b.id=id;b.type="button";b.textContent=label;container.append(b);return b;}
    const login=button("identity-login",say("Đăng nhập","Sign in"),form);login.type="submit";
    const register=button("identity-register",say("Tạo tài khoản local","Create local account"),form);
    const check=button("identity-check",say("Kiểm tra tài khoản","Check account"));
    const logout=button("identity-logout",say("Đăng xuất","Sign out"));logout.hidden=true;
    const google=button("identity-google",say("Google — chưa cấu hình","Google — not configured"));google.disabled=true;
    const email=button("identity-email",say("Email — chưa cấu hình","Email — not configured"));email.disabled=true;
    const cloudForm=document.createElement("form");cloudForm.hidden=true;
    const cloudEmail=document.createElement("input");cloudEmail.type="email";cloudEmail.required=true;cloudEmail.maxLength=254;cloudEmail.setAttribute("autocomplete","email");cloudEmail.setAttribute("aria-label",say("Email đăng nhập","Sign-in email"));
    const cloudCode=document.createElement("input");cloudCode.type="text";cloudCode.inputMode="numeric";cloudCode.maxLength=10;cloudCode.setAttribute("autocomplete","one-time-code");cloudCode.setAttribute("aria-label",say("Mã xác thực","Verification code"));cloudCode.placeholder=say("Mã xác thực email","Email verification code");
    cloudForm.append(cloudEmail,cloudCode);
    const sendCode=button("identity-send-code",say("Gửi mã email","Send email code"),cloudForm);
    const verifyCode=button("identity-verify-code",say("Xác minh mã","Verify code"),cloudForm);
    cloudEmail.id="identity-cloud-email";cloudCode.id="identity-cloud-code";
    const security=document.createElement("section");security.hidden=true;security.id="identity-security";
    const securityTitle=document.createElement("h3");securityTitle.textContent=say("Bảo mật tài khoản","Account security");
    const list=document.createElement("ul");list.id="identity-sessions";
    const listButton=button("identity-list-sessions",say("Xem phiên đăng nhập","View sessions"),security);
    const revokeButton=button("identity-revoke-others",say("Đăng xuất các phiên khác","Sign out other sessions"),security);
    const changeForm=document.createElement("form");changeForm.hidden=true;
    function passwordField(id:string,label:string,auto:string){const wrap=document.createElement("label");wrap.textContent=label;const field=document.createElement("input");field.id=id;field.type="password";field.required=true;field.minLength=12;field.maxLength=256;field.setAttribute("autocomplete",auto);wrap.append(field);changeForm.append(wrap);return field;}
    const oldPassword=passwordField("identity-old-password",say("Mật khẩu hiện tại","Current password"),"current-password");
    const newPassword=passwordField("identity-new-password",say("Mật khẩu mới","New password"),"new-password");
    const confirmPassword=passwordField("identity-confirm-password",say("Nhập lại mật khẩu mới","Confirm new password"),"new-password");
    const changeButton=button("identity-change-password",say("Đổi mật khẩu và đăng xuất mọi phiên","Change password and sign out all sessions"),changeForm);changeButton.type="submit";
    const probe=button("identity-cloud-probe",say("Kiểm tra kết nối kho cloud","Check cloud storage connection"),security);probe.hidden=true;
    const probeStatus=document.createElement("p");probeStatus.id="identity-cloud-probe-status";probeStatus.setAttribute("role","status");security.append(probeStatus);
    let probeGeneration=0;
    function clearProbe(){probeGeneration++;probeStatus.textContent="";delete probeStatus.dataset.state;}
    document.addEventListener("visibilitychange",()=>{if(document.hidden)clearProbe();});window.addEventListener("pagehide",clearProbe);
    security.prepend(securityTitle);security.append(list,changeForm);
    let enabled={google:false,email:false},captchaPolicy:CaptchaPolicy={required:false,providerEmail:false};
    const captcha=mountAccountCaptcha(language);
    let current:AccountSession={active:false},busy=false;
    const shared=mountSharedLedger(security,language,()=>current,options.sharedWorkspace===true);
    const sync=mountCloudSync(security,language,()=>current,()=>shared.load());
    const assistant=options.sharedWorkspace&&(location.pathname==="/"||location.pathname==="/index.html")?initAiPanel(language,{parent:security,getSession:()=>current}):undefined;
    function controls(){
        google.disabled=busy||current.active||!enabled.google;email.disabled=busy||current.active||!enabled.email;
        google.textContent=enabled.google?say("Tiếp tục với Google","Continue with Google"):say("Google — chưa cấu hình","Google — not configured");
        email.textContent=enabled.email?say("Tiếp tục với Email","Continue with Email"):say("Email — chưa cấu hình","Email — not configured");
        if(current.active||!enabled.email)cloudForm.hidden=true;
        probe.hidden=!current.active||current.user.provider==="local";probe.disabled=busy;
        security.hidden=!current.active;changeForm.hidden=!current.active||current.user.provider!=="local";
        if(!current.active)list.replaceChildren();
        for(const item of [cloudEmail,cloudCode,sendCode,verifyCode,listButton,revokeButton,changeButton,oldPassword,newPassword,confirmPassword])item.disabled=busy;
        for(const item of list.querySelectorAll("button"))item.disabled=busy;
    }
    const automation=options.sharedWorkspace&&(location.pathname==="/"||location.pathname==="/index.html")?mountAutomation(language,{parent:security,getSession:()=>current}):undefined;
    function render(session:AccountSession){captcha.cancel();current=session;shared.reset();sync.reset();assistant?.reset();automation?.reset();if(options.sharedWorkspace&&session.active)shared.load();form.hidden=session.active;logout.hidden=!session.active;status.dataset.state=session.active?"active":"inactive";controls();status.textContent=session.active?say("Đã đăng nhập: ","Signed in: ")+session.user.handle+" ("+session.user.provider+")":say("Chưa đăng nhập. Có thể tiếp tục dùng sổ ngoại tuyến.","Not signed in. You can still use the offline ledger.");}
    async function api(path:string,input?:object,csrf?:string):Promise<ResponseData>{
        const res=await fetch("/api/v1/account/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{"Content-Type":"application/json"}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{})},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000),...(input?{body:JSON.stringify(input)}:{})});
        if(!res.headers.get("content-type")?.startsWith("application/json"))throw Error("UNAVAILABLE");
        const data=await res.json();
        if(!res.ok)throw Error(data.error||"UNAVAILABLE");
        if(data.apiVersion!==1||typeof data.session?.active!=="boolean")throw Error("UNAVAILABLE");
        return data;
    }
    async function run(fn:()=>Promise<void>){
        if(busy)return;clearProbe();shared.reset();sync.reset();assistant?.reset();automation?.reset();busy=true;for(const item of [login,register,check,logout,handle,password])item.disabled=true;controls();
        try{await fn();}catch(error){
            const code=error instanceof Error?error.message:"UNAVAILABLE";
            const messages:Record<string,string>={CAPTCHA_REQUIRED:say("Cần xác minh CAPTCHA. Kiểm tra tài khoản lại rồi thử.","CAPTCHA required. Refresh account status and retry."),CAPTCHA_FAILED:say("CAPTCHA không hợp lệ hoặc đã hết hạn. Thử lại.","CAPTCHA invalid or expired. Try again."),CAPTCHA_UNAVAILABLE:say("Không xác minh được CAPTCHA. Kiểm tra Internet hoặc cấu hình; đăng nhập không được bỏ qua xác minh.","CAPTCHA unavailable. Check internet or configuration; verification cannot be bypassed."),CAPTCHA_CANCELLED:say("Đã hủy xác minh.","Verification cancelled."),CLOUD_STORAGE_UNAVAILABLE:say("Không đọc được metadata cloud. Kiểm tra cấu hình hoặc migration Supabase.","Cloud metadata unavailable. Check Supabase configuration or migration."),CLOUD_IDENTITY_MISMATCH:say("Định danh cloud không khớp. Đăng nhập lại.","Cloud identity mismatch. Sign in again."),CLOUD_AUTH_FAILED:say("Phiên cloud không còn hợp lệ. Đăng nhập lại.","Cloud session no longer valid. Sign in again."),ACCOUNT_REQUIRED:say("Phiên đã hết hạn. Kiểm tra tài khoản hoặc đăng nhập lại.","Session expired. Check account or sign in again."),PASSWORD_UNCHANGED:say("Mật khẩu mới phải khác mật khẩu hiện tại.","New password must differ from the current password."),CREDENTIAL_CONFLICT:say("Mật khẩu đã thay đổi ở phiên khác. Đăng nhập lại.","Password changed in another session. Sign in again."),LOGIN_FAILED:say("Tên đăng nhập hoặc mật khẩu không đúng.","Incorrect username or password."),HANDLE_UNAVAILABLE:say("Tên này đã được sử dụng.","Username unavailable."),INVALID_CREDENTIALS:say("Kiểm tra tên đăng nhập và mật khẩu.","Check username and password."),TRY_LATER:say("Quá nhiều lần thử, thử lại sau một phút.","Too many attempts, retry in a minute."),ACCOUNT_DISABLED:say("Backend tài khoản chưa bật trên bản này.","Account backend is not enabled in this build.")};
            if(["ACCOUNT_REQUIRED","CLOUD_AUTH_FAILED","CLOUD_IDENTITY_MISMATCH"].includes(code)){render({active:false});}
            cloudCode.value="";status.dataset.state="error";status.textContent=messages[code]??say("Không truy cập được backend tài khoản. Sổ hiện tại không bị thay đổi.","Account backend unavailable. Existing ledger is unchanged.");
        }finally{password.value="";clearSecrets();busy=false;for(const item of [login,register,check,logout,handle,password])item.disabled=false;controls();}
    }
    async function refresh(){const data=await api("status");enabled=data.providers??{google:false,email:false};captchaPolicy=data.captcha??{required:false,providerEmail:false};render(data.session);}
    check.onclick=()=>void run(refresh);
    probe.onclick=()=>void run(async()=>{
        if(!current.active||current.user.provider==="local")return;
        const generation=probeGeneration,csrf=current.csrf;
        const data=await api("cloud/probe",{},csrf);
        if(!current.active||current.csrf!==csrf||generation!==probeGeneration||document.hidden)return;
        if(data.storage?.connected!==true)throw Error("CLOUD_STORAGE_UNAVAILABLE");
        render(data.session);
        probeStatus.dataset.state="ready";
        probeStatus.textContent=data.storage.initialized?say("Kho cloud kết nối được · revision ","Cloud storage connected · revision ")+data.storage.revision:say("Kho cloud kết nối được; chưa có sổ cloud.","Cloud storage connected; no cloud ledger yet.");
    });
    function clearSecrets(){oldPassword.value=newPassword.value=confirmPassword.value="";}
    async function sessions(){
        if(!current.active)return;
        const data=await api("sessions",{},current.csrf);
        render(data.session);list.replaceChildren();
        for(const item of data.sessions??[]){
            const li=document.createElement("li");li.textContent=(item.current?say("Phiên hiện tại","Current session"):say("Phiên khác","Other session"))+" · "+say("Hết hạn: ","Expires: ")+new Date(item.idleExpiresAt).toLocaleString(language==="en"?"en-US":"vi-VN");
            if(!item.current){const revoke=document.createElement("button");revoke.type="button";revoke.textContent=say("Thu hồi","Revoke");revoke.onclick=()=>void run(async()=>{if(!current.active)return;await api("revoke-session",{ref:item.ref},current.csrf);await sessions();});li.append(" ",revoke);}
            list.append(li);
        }
    }
    listButton.onclick=()=>void run(sessions);
    revokeButton.onclick=()=>void run(async()=>{if(!current.active||!window.confirm(say("Đăng xuất tất cả phiên MafiKO khác trên server này?","Sign out all other MafiKO sessions on this server?")))return;render((await api("revoke-others",{},current.csrf)).session);await sessions();});
    changeForm.onsubmit=event=>{event.preventDefault();if(!current.active||current.user.provider!=="local"||!changeForm.reportValidity())return;
        if(newPassword.value!==confirmPassword.value){status.textContent=say("Mật khẩu mới không khớp.","New passwords do not match.");clearSecrets();return;}
        if(!window.confirm(say("Đổi mật khẩu sẽ kết thúc mọi phiên đăng nhập local của tài khoản này.","Changing the password ends all local sessions for this account.")))return;
        const input={currentPassword:oldPassword.value,newPassword:newPassword.value},csrf=current.csrf;clearSecrets();
        void run(async()=>{render((await api("change-password",input,csrf)).session);status.textContent=say("Đã đổi mật khẩu. Hãy đăng nhập lại.","Password changed. Sign in again.");});
    };
    google.onclick=()=>void run(async()=>{
        if(!enabled.google||current.active)return;
        const data=await api("cloud/google",await captcha.tokens(captchaPolicy,"google"));
        const url=new URL(data.authorizationUrl??"");
        if(url.protocol!=="https:"||! /^[a-z0-9]{20}\.supabase\.co$/.test(url.hostname)||url.port||url.username||url.password||url.pathname!=="/auth/v1/authorize")throw Error("UNAVAILABLE");
        if(options.sharedWorkspace)sessionStorage.setItem("mafiko.oauth.workspace","shared");else sessionStorage.removeItem("mafiko.oauth.workspace");
        location.assign(url.href);
    });
    email.onclick=()=>{if(enabled.email&&!current.active)cloudForm.hidden=!cloudForm.hidden;};
    cloudForm.onsubmit=event=>event.preventDefault();
    sendCode.onclick=()=>{if(!cloudEmail.reportValidity()||!enabled.email||current.active)return;void run(async()=>{
        await api("cloud/email/send",{email:cloudEmail.value,...await captcha.tokens(captchaPolicy,"email_send")});status.textContent=say("Đã yêu cầu mã. Kiểm tra email của bạn.","Code requested. Check your email.");
    });};
    verifyCode.onclick=()=>{if(!cloudEmail.reportValidity()||!enabled.email||current.active||!/^\d{6,10}$/.test(cloudCode.value))return;const input={email:cloudEmail.value,code:cloudCode.value};cloudCode.value="";void run(async()=>render((await api("cloud/email/verify",{...input,...await captcha.tokens(captchaPolicy,"email_verify")})).session));};
    function authenticate(operation:"register"|"login"){
        if(!form.reportValidity())return;
        if(operation==="register"&&!window.confirm(say("Tạo tài khoản local riêng? Chưa chuyển hoặc gắn dữ liệu tài chính.","Create a local account? This does not move or bind your ledger.")))return;
        const input={handle:handle.value,password:password.value};password.value="";
        void run(async()=>render((await api(operation,{...input,...await captcha.tokens(captchaPolicy,operation)})).session));
    }
    form.onsubmit=event=>{event.preventDefault();authenticate("login");};
    register.onclick=()=>authenticate("register");
    logout.onclick=()=>void run(async()=>{if(!current.active){render((await api("status")).session);return;}render((await api("logout",{},current.csrf)).session);});
    panel.append(heading,notice,status,form,actions,cloudForm,captcha.root,security);main.prepend(panel);
    if(location.protocol==="http:"&&location.hostname==="127.0.0.1"){status.textContent=say("Kiểm tra backend tài khoản local để bắt đầu.","Check the local account backend to begin.");const url=new URL(location.href);const result=url.searchParams.get("account");if(result==="connected"||result==="failed"){url.searchParams.delete("account");history.replaceState(history.state,"",url);void run(async()=>{await refresh();if(result==="failed"&&!current.active)status.textContent=say("Không xác thực được Google. Hãy thử lại.","Google authentication failed. Try again.");});}else if(options.sharedWorkspace)void run(refresh);}
    else{check.disabled=true;status.textContent=say("Bản web tĩnh chưa có backend tài khoản. Sổ ngoại tuyến vẫn dùng được.","Static build has no account backend yet. Offline ledger remains usable.");}
}
