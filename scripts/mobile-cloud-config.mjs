// Public mobile project configuration. Never accept service-role or secret keys.
export function validateMobileCloud(url="",key=""){
    if(!url&&!key)return null;
    if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url)||!/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(key))
        throw Error("Invalid mobile Supabase public configuration");
    return {url:url.replace(/\/$/,""),key};
}
export function mobileCloudFromEnv(env=process.env){
    return validateMobileCloud(env.MAFIKO_MOBILE_SUPABASE_URL,env.MAFIKO_MOBILE_SUPABASE_PUBLISHABLE_KEY);
}
export function mobileCloudHtml(template,config){
    return template.replace('name="mafiko-supabase-url" content=""','name="mafiko-supabase-url" content="'+(config?.url??"")+'"')
        .replace('name="mafiko-supabase-key" content=""','name="mafiko-supabase-key" content="'+(config?.key??"")+'"');
}
export function parseMobileCloudHtml(html){
    const url=/<meta name="mafiko-supabase-url" content="([^"]*)">/.exec(html);
    const key=/<meta name="mafiko-supabase-key" content="([^"]*)">/.exec(html);
    if(!url||!key)throw Error("Missing mobile cloud configuration metadata");
    return validateMobileCloud(url[1],key[1]);
}
export function mobileCloudCsp(base,config){
    if(!config)return base;
    const verified=validateMobileCloud(config.url,config.key);
    if(!base.includes("connect-src 'self';"))throw Error("Unexpected base CSP");
    return base.replace("connect-src 'self';","connect-src 'self' "+verified.url+";");
}
