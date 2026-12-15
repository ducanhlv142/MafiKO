type Profile={id:string;handle:string;createdAt:number;provider:"local"};
type AccountSession={active:false}|{active:true;user:Profile;csrf:string;expiresAt:number};
type ResponseData={apiVersion:1;session:AccountSession;error?:string};
export function initAccountPanel(language:"vi"|"en"){
    const main=document.querySelector("main");if(!main)return;
    const say=(vi:string,en:string)=>language==="en"?en:vi;
    const panel=document.createElement("section");panel.className="pwa-panel";panel.id="identity-panel";
    const heading=document.createElement("h2");heading.textContent=say("Tài khoản MafiKO","MafiKO account");
    const notice=document.createElement("p");notice.textContent=say("Giai đoạn nền tảng: tài khoản local được dùng chung qua các trình duyệt kết nối cùng server PC. Sổ tài chính vẫn riêng từng trình duyệt, chưa gắn vào tài khoản. Đăng xuất không khóa sổ hiện tại. Không tải dữ liệu lên cloud.","Foundation stage: local accounts are shared by browsers using the same PC server. The ledger is still browser-specific and not bound to the account. Signing out does not lock the existing ledger. No cloud upload.");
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
    let current:AccountSession={active:false},busy=false;
    function render(session:AccountSession){current=session;form.hidden=session.active;logout.hidden=!session.active;status.dataset.state=session.active?"active":"inactive";status.textContent=session.active?say("Đã đăng nhập local: ","Local account: ")+session.user.handle:say("Chưa đăng nhập. Có thể tiếp tục dùng sổ ngoại tuyến.","Not signed in. You can still use the offline ledger.");}
    async function api(path:string,input?:object,csrf?:string):Promise<ResponseData>{
        const res=await fetch("/api/v1/account/"+path,{method:input?"POST":"GET",headers:{"X-MafiKO-Client":"1",...(input?{"Content-Type":"application/json"}:{}),...(csrf?{"X-MafiKO-Account-CSRF":csrf}:{})},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000),...(input?{body:JSON.stringify(input)}:{})});
        if(!res.headers.get("content-type")?.startsWith("application/json"))throw Error("UNAVAILABLE");
        const data=await res.json();
        if(!res.ok)throw Error(data.error||"UNAVAILABLE");
        if(data.apiVersion!==1||typeof data.session?.active!=="boolean")throw Error("UNAVAILABLE");
        return data;
    }
    async function run(fn:()=>Promise<void>){
        if(busy)return;busy=true;for(const item of [login,register,check,logout,handle,password])item.disabled=true;
        try{await fn();}catch(error){
            const code=error instanceof Error?error.message:"UNAVAILABLE";
            const messages:Record<string,string>={LOGIN_FAILED:say("Tên đăng nhập hoặc mật khẩu không đúng.","Incorrect username or password."),HANDLE_UNAVAILABLE:say("Tên này đã được sử dụng.","Username unavailable."),INVALID_CREDENTIALS:say("Kiểm tra tên đăng nhập và mật khẩu.","Check username and password."),TRY_LATER:say("Quá nhiều lần thử, thử lại sau một phút.","Too many attempts, retry in a minute."),ACCOUNT_DISABLED:say("Backend tài khoản chưa bật trên bản này.","Account backend is not enabled in this build.")};
            status.dataset.state="error";status.textContent=messages[code]??say("Không truy cập được backend tài khoản. Sổ hiện tại không bị thay đổi.","Account backend unavailable. Existing ledger is unchanged.");
        }finally{password.value="";busy=false;for(const item of [login,register,check,logout,handle,password])item.disabled=false;}
    }
    check.onclick=()=>void run(async()=>render((await api("status")).session));
    function authenticate(operation:"register"|"login"){
        if(!form.reportValidity())return;
        if(operation==="register"&&!window.confirm(say("Tạo tài khoản local riêng? Chưa chuyển hoặc gắn dữ liệu tài chính.","Create a local account? This does not move or bind your ledger.")))return;
        const input={handle:handle.value,password:password.value};password.value="";
        void run(async()=>render((await api(operation,input)).session));
    }
    form.onsubmit=event=>{event.preventDefault();authenticate("login");};
    register.onclick=()=>authenticate("register");
    logout.onclick=()=>void run(async()=>{if(!current.active){render((await api("status")).session);return;}render((await api("logout",{},current.csrf)).session);});
    panel.append(heading,notice,status,form,actions);main.prepend(panel);
    if(location.protocol==="http:"&&location.hostname==="127.0.0.1"){status.textContent=say("Kiểm tra backend tài khoản local để bắt đầu.","Check the local account backend to begin.");}
    else{check.disabled=true;status.textContent=say("Bản web tĩnh chưa có backend tài khoản. Sổ ngoại tuyến vẫn dùng được.","Static build has no account backend yet. Offline ledger remains usable.");}
}
