import {readFileSync} from "node:fs";
// Public cloud project configuration, from the environment or cloud.config.json. Never accept service-role or secret keys.
export function validateMobileCloud(url="",key=""){
    if(!url&&!key)return null;
    if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url)||!/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(key))
        throw Error("Invalid mobile Supabase public configuration");
    return {url:url.replace(/\/$/,""),key};
}
const ownerFile=new URL("../cloud.config.json",import.meta.url);
export function mobileCloudFromEnv(env=process.env,file=ownerFile){
    if(!env.MAFIKO_MOBILE_SUPABASE_URL&&!env.MAFIKO_MOBILE_SUPABASE_PUBLISHABLE_KEY){
        if(env.MAFIKO_CLOUD_CONFIG==="none")return null;
        let text;try{text=readFileSync(file,"utf8");}catch(error){if(error.code==="ENOENT")return null;throw error;}
        const value=JSON.parse(text),url=String(value.supabaseUrl??"").trim(),key=String(value.supabasePublishableKey??"").trim();
        // The address may be filled in before the key: sign-in simply stays off.
        return url&&key?validateMobileCloud(url,key):null;
    }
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
