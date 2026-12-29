// Synthetic Cloudflare API for phat-hanh-smoke.ps1. Loopback only; no real account, token or upload.
import {createServer} from "node:http";
const account={id:"a".repeat(32),name:"Synthetic account"},now=new Date().toISOString();
const page={result_info:{page:1,per_page:50,total_pages:1,count:1,total_count:1}};
let published=false;
createServer((req,res)=>{
    req.resume();req.on("end",()=>{
        const path=req.url.split("?")[0].replace("/client/v4","").replace("/accounts/"+account.id,""),write=req.method!=="GET";
        const send=(status,body)=>{res.writeHead(status,{"Content-Type":"application/json"});res.end(JSON.stringify({messages:[],errors:[],success:status<400,...body}));};
        const ok=(result,extra)=>send(200,{result,...extra});
        const version={id:"v".repeat(32),number:1,startup_time_ms:1,metadata:{created_on:now,source:"wrangler"},annotations:{},resources:{bindings:[],script:{etag:"e"},script_runtime:{}}};
        console.log(req.method+" "+path);
        if(path==="/user")return ok({id:"u",email:"owner@example.test"});
        if(path.endsWith("/tokens/verify"))return ok({id:"t",status:"active"});
        if(path==="/accounts")return ok([account],page);
        if(path==="/memberships")return ok([{id:"m",account,roles:["Administrator"]}],page);
        if(path==="/workers/subdomain")return ok({subdomain:"thu-nghiem"});
        if(path.endsWith("/assets-upload-session"))return ok({jwt:"a.e30.c",buckets:[]});
        if(path.endsWith("/subdomain"))return ok({enabled:true,previews_enabled:false});
        if(write&&path==="/workers/scripts/mafiko"){published=true;return ok({id:"mafiko",tag:"t",etag:"e",startup_time_ms:1,version_id:version.id});}
        if(!published)return send(404,{result:null,errors:[{code:10007,message:"This Worker does not exist on your account."}]});
        if(path.includes("/versions"))return ok(version);
        if(path.endsWith("/deployments"))return ok(write?{id:"d"}:{deployments:[{id:"d",source:"wrangler",strategy:"percentage",created_on:now,annotations:{},versions:[{version_id:version.id,percentage:100}]}]});
        if(path==="/workers/services/mafiko")return ok({id:"mafiko",default_environment:{environment:"production",script:{id:"mafiko",tag:"t",last_deployed_from:"wrangler"}}});
        return ok({id:"mafiko",name:"mafiko",subdomain:{enabled:true,previews_enabled:false}});
    });
}).listen(8787,"127.0.0.1",()=>console.log("Synthetic Cloudflare API ready"));
