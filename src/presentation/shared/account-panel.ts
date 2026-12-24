import { ask } from "./ask.js";
import {isAccountActive} from "../../storage/active-account.js";
import {mountAccountCaptcha,type CaptchaPolicy} from "./account-captcha.js";
import {mountAutomation} from "./automation-panel.js";
import {initAiPanel} from "./ai-panel.js";
import {mountCloudSync} from "./cloud-sync-panel.js";
import {mountSharedLedger} from "./shared-ledger-panel.js";
type CloudDevice={id:string;label:string};
type Profile={id:string;handle:string;createdAt:number;provider:"local"|"google"|"email";issuer?:string;mfaEnabled?:boolean};
type AccountSession={active:false;mfaRequired?:false}|{active:false;mfaRequired:true;csrf:string;factors:{id:string;label:string}[];expiresAt:number}|{active:true;mfaRequired?:false;user:Profile;csrf:string;expiresAt:number;factors?:CloudDevice[];mfaSetupPending?:boolean};
type SessionInfo={ref:string;current:boolean;expiresAt:number;idleExpiresAt:number};
type ResponseData={storage?:{connected:boolean;initialized:boolean;revision:number};sessions?:SessionInfo[];apiVersion:1;session:AccountSession;error?:string;providers?:{local:boolean;google:boolean;email:boolean};authorizationUrl?:string;captcha?:CaptchaPolicy;enrollment?:{id:string;setupKey:string;expiresAt:number};recoveryCodes?:string[];removed?:boolean;sessionsRevoked?:boolean};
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
    const loginMfa=field("identity-mfa-code",say("Mã Authenticator hoặc mã khôi phục (nếu đã bật 2FA)","Authenticator or recovery code (if 2FA enabled)"),"password","one-time-code");loginMfa.required=false;loginMfa.maxLength=32;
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
    const cloudMfa=document.createElement("section");cloudMfa.hidden=true;cloudMfa.id="identity-cloud-mfa";
    const cloudMfaTitle=document.createElement("h3");cloudMfaTitle.textContent=say("Xác thực Authenticator cho tài khoản cloud","Cloud account authenticator");
    const cloudMfaHint=document.createElement("p");
    const cloudFactors=document.createElement("select");cloudFactors.setAttribute("aria-label",say("Thiết bị xác thực","Authenticator"));
    const cloudMfaKey=document.createElement("code");cloudMfaKey.style.overflowWrap="anywhere";cloudMfaKey.style.userSelect="all";
    const cloudMfaCode=document.createElement("input");cloudMfaCode.id="identity-cloud-mfa-code";cloudMfaCode.type="password";cloudMfaCode.inputMode="numeric";cloudMfaCode.maxLength=6;cloudMfaCode.autocomplete="one-time-code";cloudMfaCode.setAttribute("aria-label",say("Mã Authenticator 6 số","Six-digit authenticator code"));
    cloudMfa.append(cloudMfaTitle,cloudMfaHint,cloudFactors,cloudMfaKey,cloudMfaCode);
    const cloudMfaStart=button("identity-cloud-mfa-start",say("Bật Google Authenticator","Set up Google Authenticator"),cloudMfa);
    const cloudMfaConfirm=button("identity-cloud-mfa-confirm",say("Xác minh mã","Verify code"),cloudMfa);
    const cloudMfaCancel=button("identity-cloud-mfa-cancel",say("Hủy thiết lập","Cancel setup"),cloudMfa);
    const deviceSettings=document.createElement("div");deviceSettings.id="identity-cloud-devices";
    const deviceName=document.createElement("input");deviceName.id="identity-cloud-device-name";deviceName.type="text";deviceName.maxLength=48;deviceName.placeholder=say("VD: Điện thoại dự phòng","e.g. Backup phone");
    const deviceProof=document.createElement("select");deviceProof.id="identity-cloud-device-proof";
    const deviceCode=document.createElement("input");deviceCode.id="identity-cloud-device-code";deviceCode.type="password";deviceCode.inputMode="numeric";deviceCode.maxLength=6;deviceCode.autocomplete="one-time-code";
    const deviceTarget=document.createElement("select");deviceTarget.id="identity-cloud-device-target";
    function deviceField(label:string,control:HTMLElement){const wrap=document.createElement("label");wrap.textContent=label;wrap.append(control);deviceSettings.append(wrap);return wrap;}
    const nameField=deviceField(say("Tên Authenticator mới","New authenticator name"),deviceName);
    const proofField=deviceField(say("Thiết bị còn hoạt động dùng để xác thực","Working authenticator for verification"),deviceProof);
    const codeField=deviceField(say("Mã 6 số từ thiết bị xác thực","Six-digit code from working authenticator"),deviceCode);
    const targetField=deviceField(say("Thiết bị bị mất cần gỡ","Lost authenticator to remove"),deviceTarget);
    const deviceRefresh=button("identity-cloud-device-refresh",say("Làm mới danh sách","Refresh devices"),deviceSettings);
    const deviceRemove=button("identity-cloud-device-remove",say("Gỡ thiết bị đã mất","Remove lost device"),deviceSettings);
    cloudMfa.insertBefore(deviceSettings,cloudMfaStart);
    let cloudSetupId="",cloudMfaEpoch=0;
    function wipeCloudMfa(){cloudMfaEpoch++;cloudSetupId="";cloudMfaKey.textContent="";cloudMfaCode.value=deviceCode.value="";}
    document.addEventListener("visibilitychange",()=>{if(document.hidden){cloudMfaEpoch++;cloudMfaKey.textContent="";cloudMfaCode.value=deviceCode.value="";}});
    window.addEventListener("pagehide",wipeCloudMfa);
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
    const rotateCode=passwordField("identity-password-mfa",say("Mã xác thực mới hoặc mã khôi phục","Fresh authenticator or recovery code"),"one-time-code");rotateCode.minLength=6;rotateCode.maxLength=32;rotateCode.required=false;
    const changeButton=button("identity-change-password",say("Đổi mật khẩu và đăng xuất mọi phiên","Change password and sign out all sessions"),changeForm);changeButton.type="submit";
    const mfa=document.createElement("details");mfa.id="identity-mfa";
    const mfaHeading=document.createElement("summary");mfaHeading.textContent=say("Xác thực hai lớp (Google Authenticator)","Two-factor authentication (Google Authenticator)");
    const mfaStatus=document.createElement("p");mfaStatus.id="identity-mfa-status";mfaStatus.setAttribute("role","status");
    const mfaHint=document.createElement("p");mfaHint.textContent=say("Dùng mã 6 số theo thời gian hoặc mã khôi phục dùng một lần. Chỉ áp dụng tài khoản local.","Use a time-based six-digit code or a single-use recovery code. Local accounts only.");
    function mfaField(parent:HTMLElement,id:string,label:string,max:number,auto:string){
        const wrap=document.createElement("label");wrap.textContent=label;const input=document.createElement("input");input.id=id;input.type="password";input.maxLength=max;input.setAttribute("autocomplete",auto);wrap.append(input);parent.append(wrap);return input;
    }
    const settings=document.createElement("div");
    const mfaPassword=mfaField(settings,"identity-mfa-password",say("Mật khẩu hiện tại","Current password"),256,"current-password");
    const disableCode=mfaField(settings,"identity-mfa-disable-code",say("Mã Authenticator mới hoặc mã khôi phục","Fresh authenticator or recovery code"),32,"one-time-code");
    const mfaStart=button("identity-mfa-start",say("Thiết lập Authenticator","Set up Authenticator"),settings);
    const mfaDisable=button("identity-mfa-disable",say("Tắt 2FA và đăng xuất","Disable 2FA and sign out"),settings);
    const enrollment=document.createElement("div");enrollment.hidden=true;
    const instructions=document.createElement("p");
    instructions.textContent=say("Trong Google Authenticator, bấm +, chọn Nhập khóa thiết lập, đặt tên MafiKO, chọn Theo thời gian và nhập khóa bên dưới. Sau đó nhập mã 6 số để bật 2FA.","In Google Authenticator, tap +, choose Enter a setup key, name it MafiKO, choose Time based, and enter the key below. Then enter the six-digit code to enable 2FA.");
    const setupKey=document.createElement("code");setupKey.id="identity-mfa-setup-key";setupKey.style.overflowWrap="anywhere";setupKey.style.userSelect="all";
    enrollment.append(instructions,setupKey);
    const confirmCode=mfaField(enrollment,"identity-mfa-confirm-code",say("Mã 6 số từ ứng dụng","Six-digit authenticator code"),6,"one-time-code");confirmCode.inputMode="numeric";
    const mfaConfirm=button("identity-mfa-confirm",say("Xác minh và bật 2FA","Verify and enable 2FA"),enrollment);
    const mfaCancel=button("identity-mfa-cancel",say("Hủy thiết lập","Cancel setup"),enrollment);
    const recoveries=document.createElement("div");recoveries.hidden=true;
    const recoveryHint=document.createElement("p");recoveryHint.textContent=say("Lưu 10 mã này ở nơi an toàn, riêng với mật khẩu. Mỗi mã chỉ dùng được một lần và không hiển thị lại.","Save these 10 codes securely, separately from your password. Each works once and will not be displayed again.");
    const recoveryList=document.createElement("pre");recoveryList.id="identity-mfa-recovery-codes";recoveryList.style.whiteSpace="pre-wrap";recoveryList.style.overflowWrap="anywhere";
    const mfaDismiss=button("identity-mfa-dismiss",say("Đã lưu mã khôi phục","I saved my recovery codes"),recoveries);
    recoveries.prepend(recoveryHint,recoveryList);
    mfa.append(mfaHeading,mfaStatus,mfaHint,settings,enrollment,recoveries);
    let enrollmentId="",mfaGeneration=0;
    function clearMfaDisplay(){mfaGeneration++;enrollmentId="";setupKey.textContent=recoveryList.textContent="";enrollment.hidden=recoveries.hidden=true;confirmCode.value=mfaPassword.value=disableCode.value="";}
    document.addEventListener("visibilitychange",()=>{if(document.hidden){
        mfaGeneration++;setupKey.textContent=recoveryList.textContent="";recoveries.hidden=true;
        mfaPassword.value=disableCode.value=confirmCode.value="";
        if(enrollmentId)mfaStatus.textContent=say("Đã ẩn khóa. Nhập mã nếu đã thêm vào Authenticator, hoặc bắt đầu lại.","Setup key hidden. Enter a code if already added to Authenticator, or start again.");
    }});
    window.addEventListener("pagehide",clearMfaDisplay);
    const probe=button("identity-cloud-probe",say("Kiểm tra kết nối kho cloud","Check cloud storage connection"),security);probe.hidden=true;
    const probeStatus=document.createElement("p");probeStatus.id="identity-cloud-probe-status";probeStatus.setAttribute("role","status");security.append(probeStatus);
    let probeGeneration=0;
    function clearProbe(){probeGeneration++;probeStatus.textContent="";delete probeStatus.dataset.state;}
    document.addEventListener("visibilitychange",()=>{if(document.hidden)clearProbe();});window.addEventListener("pagehide",clearProbe);
    security.prepend(securityTitle);security.append(list,changeForm,mfa);
    let enabled={google:false,email:false},captchaPolicy:CaptchaPolicy={required:false,providerEmail:false};
    const captcha=mountAccountCaptcha(language);
    let current:AccountSession={active:false},busy=false;
    const shared=mountSharedLedger(security,language,()=>current,options.sharedWorkspace===true);
    const sync=mountCloudSync(security,language,()=>current,()=>shared.load());
    const assistant=options.sharedWorkspace&&(location.pathname==="/"||location.pathname==="/index.html")?initAiPanel(language,{parent:security,getSession:()=>current}):undefined;
    function controls(){
        const pending=!current.active&&current.mfaRequired===true;
        const cloudActive=current.active&&current.user.provider!=="local";
        const enrolled=current.active&&current.user.mfaEnabled===true;
        google.disabled=busy||current.active||pending||!enabled.google;email.disabled=busy||current.active||pending||!enabled.email;
        cloudMfa.hidden=!pending&&!cloudActive;
        const devices=current.active?current.factors??[]:[];
        const setupPending=!!cloudSetupId||current.active&&current.mfaSetupPending===true;
        cloudMfaStart.hidden=!cloudActive||setupPending;
        cloudMfaStart.textContent=enrolled?say("Thêm Authenticator dự phòng","Add backup authenticator"):say("Bật Google Authenticator","Set up Google Authenticator");
        cloudMfaCancel.hidden=!cloudActive||!setupPending;
        cloudFactors.hidden=!pending;
        cloudMfaCode.hidden=cloudMfaConfirm.hidden=!pending&&!cloudSetupId;
        deviceSettings.hidden=!cloudActive||setupPending;
        nameField.hidden=false;proofField.hidden=codeField.hidden=!enrolled;
        targetField.hidden=deviceRemove.hidden=devices.length<2;
        deviceRefresh.hidden=!enrolled;
        cloudMfaHint.textContent=pending?say("Chọn Authenticator còn hoạt động và nhập mã để mở sổ. Nếu mất tất cả thiết bị, liên hệ quản trị viên; email không thay thế 2FA.","Select a working authenticator and enter its code. If all devices are lost, contact the administrator; email cannot replace 2FA."):cloudSetupId?say("Nhập khóa vào Authenticator mới, sau đó xác minh mã 6 số trong 5 phút.","Enter the key in the new authenticator, then verify its six-digit code within five minutes."):setupPending?say("Thiết lập chưa hoàn tất. Hủy trước khi thử lại.","Setup incomplete. Cancel before trying again."):enrolled?say("2FA cloud đang bật · "+devices.length+" Authenticator. Thêm một thiết bị độc lập để dự phòng. Gỡ thiết bị cần mã mới từ thiết bị khác.","Cloud 2FA enabled · "+devices.length+" authenticator(s). Add an independent backup device. Removal requires a fresh code from a different device."):say("Bật 2FA riêng cho tài khoản Google/Email. Khuyến nghị thêm thiết bị dự phòng sau khi bật.","Enable separate 2FA for your Google/email account. Add a backup device after setup.");
        for(const control of [cloudMfaStart,cloudMfaConfirm,cloudMfaCancel,cloudMfaCode,cloudFactors,deviceName,deviceProof,deviceCode,deviceTarget,deviceRefresh,deviceRemove])control.disabled=busy;
        if(pending&&!cloudFactors.options.length)cloudMfaConfirm.disabled=true;
        if(enrolled&&!devices.length)cloudMfaStart.disabled=true;
        deviceRemove.disabled=busy||devices.length<2||deviceTarget.value===deviceProof.value;
        google.textContent=enabled.google?say("Tiếp tục với Google","Continue with Google"):say("Google — chưa cấu hình","Google — not configured");
        email.textContent=enabled.email?say("Tiếp tục với Email","Continue with Email"):say("Email — chưa cấu hình","Email — not configured");
        if(current.active||pending||!enabled.email)cloudForm.hidden=true;
        probe.hidden=!current.active||current.user.provider==="local";probe.disabled=busy;
        security.hidden=!current.active;changeForm.hidden=!current.active||current.user.provider!=="local";
        const local=current.active&&current.user.provider==="local",hasMfa=current.active&&current.user.provider==="local"&&current.user.mfaEnabled===true;
        mfa.hidden=!local;mfaHeading.textContent=say("Xác thực hai lớp (Google Authenticator)","Two-factor authentication (Google Authenticator)")+(hasMfa?say(" · Đã bật"," · On"):say(" · Chưa bật"," · Off"));mfaStart.hidden=!!hasMfa;mfaDisable.hidden=disableCode.parentElement!.hidden=!hasMfa;
        rotateCode.parentElement!.hidden=!hasMfa;rotateCode.required=!!hasMfa;
        if(!enrollmentId&&!recoveries.hidden)mfa.open=true;
        for(const control of [mfaPassword,disableCode,mfaStart,mfaDisable,confirmCode,mfaConfirm,mfaCancel,mfaDismiss,rotateCode])control.disabled=busy;
        if(!current.active)list.replaceChildren();
        for(const item of [cloudEmail,cloudCode,sendCode,verifyCode,listButton,revokeButton,changeButton,oldPassword,newPassword,confirmPassword])item.disabled=busy;
        for(const item of list.querySelectorAll("button"))item.disabled=busy;
    }
    const automation=options.sharedWorkspace&&(location.pathname==="/"||location.pathname==="/index.html")?mountAutomation(language,{parent:security,getSession:()=>current}):undefined;
    function render(session:AccountSession){wipeCloudMfa();cloudFactors.replaceChildren();deviceProof.replaceChildren();deviceTarget.replaceChildren();deviceName.value="";
        function addDevice(select:HTMLSelectElement,factor:CloudDevice){const option=document.createElement("option");option.value=factor.id;option.textContent=factor.label+" · "+factor.id.slice(-6);select.append(option);}
        if(!session.active&&session.mfaRequired)for(const factor of session.factors)addDevice(cloudFactors,factor);
        if(session.active)for(const factor of session.factors??[]){addDevice(deviceProof,factor);addDevice(deviceTarget,factor);}
        if(deviceTarget.options.length>1)deviceTarget.selectedIndex=1;
        clearMfaDisplay();mfaStatus.textContent=session.active&&session.user.provider==="local"?(session.user.mfaEnabled?say("2FA đang bật","2FA enabled"):say("2FA chưa bật","2FA not enabled")):"";captcha.cancel();current=session;shared.reset();sync.reset();assistant?.reset();automation?.reset();if(options.sharedWorkspace&&session.active)shared.load();form.hidden=session.active||session.mfaRequired===true;logout.hidden=!session.active&&!session.mfaRequired;status.dataset.state=session.active?"active":"inactive";controls();status.textContent=session.active?say("Đã đăng nhập: ","Signed in: ")+session.user.handle+" ("+session.user.provider+")":session.mfaRequired?say("Đã xác thực bước một. Cần mã Authenticator.","First factor verified. Authenticator code required."):say("Chưa đăng nhập. Có thể tiếp tục dùng sổ ngoại tuyến.","Not signed in. You can still use the offline ledger.");}
    async function api(path:string,input?:object,csrf?:string):Promise<ResponseData>{
        const res=await fetch("/api/v1/account/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{"Content-Type":"application/json"}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{})},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000),...(input?{body:JSON.stringify(input)}:{})});
        if(!res.headers.get("content-type")?.startsWith("application/json"))throw Error("UNAVAILABLE");
        const data=await res.json();
        if(!res.ok)throw Error(data.error||"UNAVAILABLE");
        if(data.apiVersion!==1||typeof data.session?.active!=="boolean")throw Error("UNAVAILABLE");
        return data;
    }
    async function run(fn:()=>Promise<void>){
        if(busy)return;clearProbe();shared.reset();sync.reset();assistant?.reset();automation?.reset();busy=true;for(const item of [login,register,check,logout,handle,password,loginMfa])item.disabled=true;controls();
        try{await fn();}catch(error){
            const code=error instanceof Error?error.message:"UNAVAILABLE";
            const messages:Record<string,string>={MFA_PROOF_REQUIRED:say("Cần mã mới từ Authenticator đã xác minh.","A fresh code from a verified authenticator is required."),MFA_DISTINCT_FACTOR_REQUIRED:say("Thiết bị gỡ phải khác thiết bị xác thực.","The device to remove must differ from the proof device."),MFA_LAST_FACTOR:say("Không được gỡ Authenticator cuối cùng.","The last authenticator cannot be removed."),MFA_FACTOR_LIMIT:say("Đã đạt giới hạn thiết bị của Supabase.","Supabase authenticator limit reached."),INVALID_FACTOR_NAME:say("Tên thiết bị không hợp lệ (1–48 ký tự).","Invalid device name (1–48 characters)."),CLOUD_MFA_REQUIRED:say("Tài khoản cloud yêu cầu xác thực Authenticator. Đăng nhập lại.","Cloud account requires authenticator verification. Sign in again."),MFA_SETUP_IN_PROGRESS:say("Đã có thiết lập đang chờ. Hủy thiết lập cũ trước.","Setup already pending. Cancel the old setup first."),MFA_REQUIRED:say("Nhập mật khẩu và mã Google Authenticator hoặc mã khôi phục.","Enter your password and Google Authenticator or recovery code."),MFA_INVALID:say("Mã xác thực sai, hết hạn hoặc đã dùng. Hãy đợi mã mới.","Code invalid, expired or already used. Wait for a new code."),MFA_SETUP_EXPIRED:say("Thiết lập hết hạn. Bắt đầu lại.","Setup expired. Start again."),MFA_ALREADY_ENABLED:say("2FA đã bật. Kiểm tra lại trạng thái.","2FA already enabled. Refresh account status."),MFA_UNAVAILABLE:say("Không xác minh được kho 2FA; dùng mã khôi phục nếu có.","Unable to verify the 2FA vault; use a recovery code if available."),CAPTCHA_REQUIRED:say("Cần xác minh CAPTCHA. Kiểm tra tài khoản lại rồi thử.","CAPTCHA required. Refresh account status and retry."),CAPTCHA_FAILED:say("CAPTCHA không hợp lệ hoặc đã hết hạn. Thử lại.","CAPTCHA invalid or expired. Try again."),CAPTCHA_UNAVAILABLE:say("Không xác minh được CAPTCHA. Kiểm tra Internet hoặc cấu hình; đăng nhập không được bỏ qua xác minh.","CAPTCHA unavailable. Check internet or configuration; verification cannot be bypassed."),CAPTCHA_CANCELLED:say("Đã hủy xác minh.","Verification cancelled."),CLOUD_STORAGE_UNAVAILABLE:say("Không đọc được metadata cloud. Kiểm tra cấu hình hoặc migration Supabase.","Cloud metadata unavailable. Check Supabase configuration or migration."),CLOUD_IDENTITY_MISMATCH:say("Định danh cloud không khớp. Đăng nhập lại.","Cloud identity mismatch. Sign in again."),CLOUD_AUTH_FAILED:say("Phiên cloud không còn hợp lệ. Đăng nhập lại.","Cloud session no longer valid. Sign in again."),ACCOUNT_REQUIRED:say("Phiên đã hết hạn. Kiểm tra tài khoản hoặc đăng nhập lại.","Session expired. Check account or sign in again."),PASSWORD_UNCHANGED:say("Mật khẩu mới phải khác mật khẩu hiện tại.","New password must differ from the current password."),CREDENTIAL_CONFLICT:say("Mật khẩu đã thay đổi ở phiên khác. Đăng nhập lại.","Password changed in another session. Sign in again."),LOGIN_FAILED:say("Tên đăng nhập hoặc mật khẩu không đúng.","Incorrect username or password."),HANDLE_UNAVAILABLE:say("Tên này đã được sử dụng.","Username unavailable."),INVALID_CREDENTIALS:say("Kiểm tra tên đăng nhập và mật khẩu.","Check username and password."),TRY_LATER:say("Quá nhiều lần thử, thử lại sau một phút.","Too many attempts, retry in a minute."),ACCOUNT_DISABLED:say("Backend tài khoản chưa bật trên bản này.","Account backend is not enabled in this build.")};
            if(["ACCOUNT_REQUIRED","CLOUD_AUTH_FAILED","CLOUD_IDENTITY_MISMATCH","CLOUD_MFA_REQUIRED"].includes(code)){render({active:false});}
            if(code==="MFA_SETUP_EXPIRED")clearMfaDisplay();if(code.startsWith("MFA_")&&current.active)mfaStatus.textContent=messages[code]??code;cloudCode.value="";status.dataset.state="error";status.textContent=messages[code]??say("Không truy cập được backend tài khoản. Sổ hiện tại không bị thay đổi.","Account backend unavailable. Existing ledger is unchanged.");
        }finally{password.value=loginMfa.value=mfaPassword.value=disableCode.value=confirmCode.value=cloudMfaCode.value=deviceCode.value="";clearSecrets();busy=false;for(const item of [login,register,check,logout,handle,password,loginMfa])item.disabled=false;controls();}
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
    function clearSecrets(){oldPassword.value=newPassword.value=confirmPassword.value=rotateCode.value="";}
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
    revokeButton.onclick=()=>void run(async()=>{if(!current.active||!await ask({title:say("Đăng xuất các phiên khác?","Sign out other sessions?"),action:say("Đăng xuất phiên khác","Sign out others"),text:say("Mọi phiên MafiKO khác trên server này sẽ kết thúc. Phiên hiện tại vẫn giữ.","Every other MafiKO session on this server ends. This one stays.")}))return;render((await api("revoke-others",{},current.csrf)).session);await sessions();});
    changeForm.onsubmit=async event=>{event.preventDefault();if(!current.active||current.user.provider!=="local"||!changeForm.reportValidity())return;
        if(newPassword.value!==confirmPassword.value){status.textContent=say("Mật khẩu mới không khớp.","New passwords do not match.");clearSecrets();return;}
        if(!await ask({title:say("Đổi mật khẩu?","Change the password?"),action:say("Đổi mật khẩu","Change password"),text:say("Mọi phiên đăng nhập của tài khoản này sẽ kết thúc.","All sessions of this account will end.")}))return;
        const input={currentPassword:oldPassword.value,newPassword:newPassword.value,...(current.user.mfaEnabled?{code:rotateCode.value.trim()}:{})},csrf=current.csrf;clearSecrets();
        void run(async()=>{render((await api("change-password",input,csrf)).session);status.textContent=say("Đã đổi mật khẩu. Hãy đăng nhập lại.","Password changed. Sign in again.");});
    };
    mfaStart.onclick=()=>{
        if(!current.active||current.user.provider!=="local"||current.user.mfaEnabled)return;
        if(mfaPassword.value.length<12){mfaStatus.textContent=say("Nhập mật khẩu hiện tại.","Enter your current password.");return;}
        const password=mfaPassword.value,csrf=current.csrf;
        clearMfaDisplay();const generation=mfaGeneration;
        void run(async()=>{
            const data=await api("mfa/start",{password},csrf);
            if(generation!==mfaGeneration||document.hidden||!data.enrollment||!current.active||current.csrf!==csrf)return;
            enrollmentId=data.enrollment.id;setupKey.textContent=data.enrollment.setupKey;enrollment.hidden=false;
            mfaStatus.textContent=say("Nhập khóa vào Authenticator trong 5 phút.","Enter the setup key into your authenticator within five minutes.");
        });
    };
    mfaConfirm.onclick=()=>{
        if(!current.active||!enrollmentId)return;
        if(!/^\d{6}$/.test(confirmCode.value)){mfaStatus.textContent=say("Nhập mã 6 số từ Authenticator.","Enter the six-digit authenticator code.");return;}
        const input={enrollmentId,code:confirmCode.value},csrf=current.csrf,generation=mfaGeneration;
        void run(async()=>{
            if(!await ask({title:say("Bật xác thực hai lớp?","Turn on two-step verification?"),action:say("Bật","Turn on"),text:say("Các phiên cũ sẽ kết thúc. Hãy lưu mã khôi phục được hiện ra.","Older sessions end. Save the recovery codes that appear.")}))return;
            const data=await api("mfa/confirm",input,csrf);
            const visible=generation===mfaGeneration&&!document.hidden;
            render(data.session);
            if(visible&&data.recoveryCodes?.length===10&&data.session.active){
                recoveryList.textContent=data.recoveryCodes.join("\n");recoveries.hidden=false;mfa.open=true;
            }else status.textContent=say("2FA đã bật. Nếu chưa lưu mã khôi phục, hãy thiết lập lại khi còn truy cập Authenticator.","2FA enabled. If recovery codes were not saved, set up again while you can access the authenticator.");
        });
    };
    mfaCancel.onclick=()=>{if(!current.active)return;const csrf=current.csrf;clearMfaDisplay();void run(async()=>{await api("mfa/cancel",{},csrf);mfaStatus.textContent=say("Đã hủy thiết lập.","Setup cancelled.");});};
    mfaDismiss.onclick=()=>{recoveries.hidden=true;recoveryList.textContent="";};
    mfaDisable.onclick=async()=>{
        if(!current.active||!current.user.mfaEnabled)return;
        if(mfaPassword.value.length<12||!disableCode.value.trim()){mfaStatus.textContent=say("Nhập mật khẩu hiện tại và mã xác thực mới hoặc mã khôi phục.","Enter your current password and a fresh authenticator or recovery code.");return;}
        if(!await ask({title:say("Tắt xác thực hai lớp?","Turn off two-step verification?"),action:say("Tắt","Turn off"),text:say("Mã khôi phục sẽ bị xóa và mọi phiên sẽ đăng xuất.","Recovery codes are deleted and all sessions are signed out."),cancel:say("Giữ bật","Keep it on"),danger:true}))return;
        const input={password:mfaPassword.value,code:disableCode.value.trim()},csrf=current.csrf;
        void run(async()=>{render((await api("mfa/disable",input,csrf)).session);status.textContent=say("Đã tắt 2FA. Đăng nhập lại.","2FA disabled. Sign in again.");});
    };
    deviceProof.onchange=deviceTarget.onchange=controls;
    deviceRefresh.onclick=()=>{if(!current.active)return;const csrf=current.csrf;void run(async()=>render((await api("cloud/mfa/devices",{},csrf)).session));};
    cloudMfaStart.onclick=async()=>{
        if(!current.active||current.user.provider==="local"||current.mfaSetupPending)return;
        const enrolled=current.user.mfaEnabled===true,name=deviceName.value.trim()||(!enrolled?"MafiKO":""),code=deviceCode.value,proofFactorId=deviceProof.value;
        if(!name||enrolled&&(!proofFactorId||!/^\d{6}$/.test(code))){status.textContent=say("Nhập tên thiết bị mới và mã từ Authenticator hiện tại (nếu đã bật 2FA).","Enter a new device name and a code from your existing authenticator (if MFA is enabled).");return;}
        if(!await ask({title:enrolled?say("Thêm thiết bị dự phòng?","Add a backup device?"):say("Bật xác thực hai lớp trên cloud?","Turn on cloud two-step verification?"),text:enrolled?say("Cần mã từ thiết bị hiện tại.","You need a code from the existing device."):say("Hãy thêm thiết bị dự phòng sau khi bật.","Add a backup device afterwards."),action:say("Tiếp tục","Continue")}))return;
        const csrf=current.csrf,epoch=cloudMfaEpoch;
        deviceCode.value="";
        void run(async()=>{const data=await api("cloud/mfa/start",{name,...(enrolled?{proofFactorId,code}:{})},csrf);if(!data.enrollment||!current.active||current.csrf!==csrf)return;
            const visible=epoch===cloudMfaEpoch&&!document.hidden;
            render(data.session);cloudSetupId=data.enrollment.id;if(visible)cloudMfaKey.textContent=data.enrollment.setupKey;
            status.textContent=say("Thiết lập trong 5 phút.","Complete setup within five minutes.");});
    };
    cloudMfaCancel.onclick=()=>{if(!current.active)return;const csrf=current.csrf;void run(async()=>render((await api("cloud/mfa/cancel",{},csrf)).session));};
    deviceRemove.onclick=async()=>{
        if(!current.active||!current.user.mfaEnabled)return;
        const factorId=deviceTarget.value,proofFactorId=deviceProof.value,code=deviceCode.value,csrf=current.csrf;
        if(!factorId||!proofFactorId||factorId===proofFactorId||!/^\d{6}$/.test(code)){status.textContent=say("Chọn hai thiết bị khác nhau và nhập mã mới.","Select two distinct devices and enter a fresh code.");return;}
        const label=deviceTarget.selectedOptions[0]?.textContent??"";
        if(!await ask({title:say("Gỡ thiết bị xác thực?","Remove this device?"),action:say("Gỡ thiết bị","Remove device"),text:say("Mọi phiên cloud sẽ bị đăng xuất.","All cloud sessions will be signed out."),details:[[say("Thiết bị","Device"),label]],danger:true}))return;
        deviceCode.value="";
        void run(async()=>{const result=await api("cloud/mfa/remove",{factorId,proofFactorId,code},csrf);render(result.session);
            status.textContent=result.removed?(result.sessionsRevoked?say("Đã gỡ thiết bị và thu hồi phiên. Đăng nhập lại bằng Authenticator còn lại.","Device removed and sessions revoked. Sign in with the remaining authenticator."):say("Đã gỡ thiết bị nhưng chưa xác nhận thu hồi phiên cloud. Đăng nhập lại và kiểm tra.","Device removed, but cloud session revocation not confirmed. Sign in and check.")):say("Chưa xác nhận gỡ thiết bị. Đã đóng phiên local; đăng nhập lại để kiểm tra danh sách.","Removal unconfirmed. Local sessions closed; sign in again to check devices.");
        });
    };
    cloudMfaConfirm.onclick=()=>{if(!current.active&&!current.mfaRequired)return;
        const factorId=current.active?cloudSetupId:cloudFactors.value,code=cloudMfaCode.value,csrf=current.csrf;
        if(!factorId||!/^\d{6}$/.test(code))return;
        cloudMfaCode.value="";void run(async()=>render((await api("cloud/mfa/confirm",{factorId,code},csrf)).session));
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
    async function authenticate(operation:"register"|"login"){
        if(!form.reportValidity())return;
        if(operation==="register"&&!await ask({title:say("Tạo tài khoản trên PC này?","Create an account on this PC?"),action:say("Tạo tài khoản","Create account"),text:say("Dữ liệu tài chính chưa được chuyển hay gắn vào tài khoản.","No financial data is moved or linked yet.")}))return;
        const input={handle:handle.value,password:password.value,...(operation==="login"&&loginMfa.value.trim()?{code:loginMfa.value.trim()}:{})};password.value=loginMfa.value="";
        void run(async()=>render((await api(operation,{...input,...await captcha.tokens(captchaPolicy,operation)})).session));
    }
    form.onsubmit=event=>{event.preventDefault();authenticate("login");};
    register.onclick=()=>authenticate("register");
    logout.onclick=()=>void run(async()=>{if(!current.active&&!current.mfaRequired){render((await api("status")).session);return;}render((await api("logout",{},current.csrf)).session);});
    panel.append(heading,notice,status,form,actions,cloudForm,cloudMfa,captcha.root,security);if(options.sharedWorkspace)main.prepend(panel);else (document.querySelector("#system-tools-body")??main).append(panel);
    const jump=document.querySelector<HTMLAnchorElement>("#dashboard-account-link");
    if(jump)jump.hidden=isAccountActive;
    if(location.protocol==="http:"&&location.hostname==="127.0.0.1"){
        status.textContent=say("Kiểm tra backend tài khoản local để bắt đầu.","Check the local account backend to begin.");
        const url=new URL(location.href),result=url.searchParams.get("account"),receipt=url.searchParams.get("receipt");
        if(result==="ready"||result==="connected"||result==="failed"){
            const validReceipt=url.searchParams.getAll("account").length===1&&url.searchParams.getAll("receipt").length===1&&/^[A-Za-z0-9_-]{43}$/.test(receipt??"");
            url.searchParams.delete("account");url.searchParams.delete("receipt");history.replaceState(history.state,"",url);
            void run(async()=>{
                await refresh();
                if(result==="ready"&&validReceipt&&!current.active&&!current.mfaRequired){
                    // Never complete from a cross-site navigation or replace an
                    // active/pending identity. Server checks the Strict cookie again.
                    render((await api("cloud/google/complete",{receipt})).session);
                }else if((result==="failed"||result==="ready")&&!current.active&&!current.mfaRequired)status.textContent=say("Không xác thực được Google. Hãy thử lại.","Google authentication failed. Try again.");
            }).then(()=>{if(!options.sharedWorkspace){const tools=panel.closest("details");if(tools)tools.open=true;}if(!options.sharedWorkspace)panel.scrollIntoView({block:"start",behavior:"instant"});});
        }else if(options.sharedWorkspace)void run(refresh);
    }
    else{check.disabled=true;status.textContent=say("Bản web tĩnh chưa có backend tài khoản. Sổ ngoại tuyến vẫn dùng được.","Static build has no account backend yet. Offline ledger remains usable.");}
}
