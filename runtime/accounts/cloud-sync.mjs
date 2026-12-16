import {createHash} from "node:crypto";
import {AccountError} from "./identity-store.mjs";
export const MAX_SYNC_ENVELOPE=4*1024*1024;
const sha=s=>createHash("sha256").update(s).digest("hex");
const invalid=()=>new AccountError(400,"CLOUD_SYNC_INVALID");
const conflict=()=>new AccountError(409,"LEDGER_CONFLICT");
const hex=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
function metadata(r){if(!r||!Number.isSafeInteger(r.revision)||r.revision<1||!hex(r.digest)||typeof r.updated_at!=="string"||!Number.isFinite(Date.parse(r.updated_at)))throw new AccountError(503,"CLOUD_STORAGE_UNAVAILABLE");return {revision:r.revision,digest:r.digest,updatedAt:r.updated_at};}
function envelope(text){
    if(typeof text!=="string"||Buffer.byteLength(text)>MAX_SYNC_ENVELOPE)throw invalid();
    let e;try{e=JSON.parse(text);}catch{throw invalid();}
    if(!e||Object.keys(e).length!==8||e.app!=="MafiKO-ProtectedBackup"||e.version!==1||e.kdf!=="PBKDF2-SHA256"||e.iterations!==600000||e.cipher!=="AES-256-GCM"||typeof e.salt!=="string"||! /^[A-Za-z0-9+/]{22}==$/.test(e.salt)||typeof e.iv!=="string"||! /^[A-Za-z0-9+/]{16}$/.test(e.iv)||typeof e.ciphertext!=="string"||e.ciphertext.length<24||e.ciphertext.length%4!==0||! /^[A-Za-z0-9+/]+={0,2}$/.test(e.ciphertext))throw invalid();
    return text;
}
export function createCloudSync({url,key,fetcher,verify}){
    async function request(access,path,input){
        access.assertCurrent();let response;
        try{response=await fetcher(url+"/rest/v1/"+path,{method:input?"POST":"GET",headers:{apikey:key,Authorization:"Bearer "+access.accessToken,Accept:"application/json",...(input?{"Content-Type":"application/json"}:{})},...(input?{body:JSON.stringify(input)}:{}),cache:"no-store",redirect:"error",signal:AbortSignal.any([access.signal,AbortSignal.timeout(30000)])});}catch{throw new AccountError(503,"CLOUD_SYNC_UNCERTAIN");}
        access.assertCurrent();
        if(!response.ok){await response.body?.cancel();if(response.status===409)throw conflict();if(response.status===401||response.status===403)throw new AccountError(401,"CLOUD_AUTH_FAILED");throw new AccountError(503,"CLOUD_SYNC_UNCERTAIN");}
        const reader=response.body?.getReader();if(!reader)throw new AccountError(503,"CLOUD_SYNC_UNCERTAIN");
        const chunks=[];let length=0;try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>MAX_SYNC_ENVELOPE+65536){await reader.cancel();throw Error();}chunks.push(Buffer.from(value));}}
        catch{throw new AccountError(503,"CLOUD_SYNC_UNCERTAIN");}finally{reader.releaseLock();}
        access.assertCurrent();
        try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));}catch{throw new AccountError(503,"CLOUD_SYNC_UNCERTAIN");}
    }
    return {
        async read(access){
            await verify(access);
            const query=new URLSearchParams({select:"owner_id,revision,digest,updated_at,envelope",owner_id:"eq."+access.subject,limit:"2"});
            const rows=await request(access,"mafiko_ledgers?"+query);
            if(!Array.isArray(rows)||rows.length>1)throw new AccountError(503,"CLOUD_STORAGE_UNAVAILABLE");
            if(!rows.length)return {initialized:false,revision:0,digest:""};
            const r=rows[0];if(r?.owner_id!==access.subject)throw new AccountError(401,"CLOUD_IDENTITY_MISMATCH");
            const m=metadata(r);envelope(r.envelope);
            if(sha(r.envelope)!==m.digest)throw new AccountError(503,"CLOUD_STORAGE_UNAVAILABLE");
            return {initialized:true,...m,envelope:r.envelope};
        },
        async write(access,input,readLocal){
            if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||input.expectedRevision>=Number.MAX_SAFE_INTEGER||(input.expectedRevision===0?input.expectedDigest!=="":!hex(input.expectedDigest))||!Number.isSafeInteger(input.localRevision)||input.localRevision<1||!hex(input.localDigest)||input.confirm!==true)throw invalid();
            const encrypted=envelope(input.envelope),digest=sha(encrypted);
            await verify(access);
            const local=await readLocal();access.assertCurrent();
            if(!local.initialized||local.revision!==input.localRevision||local.digest!==input.localDigest)throw conflict();
            const rows=await request(access,"rpc/mafiko_write_ledger",{expected_revision:input.expectedRevision,expected_digest:input.expectedDigest,encrypted_envelope:encrypted});
            if(!Array.isArray(rows)||rows.length!==1)throw new AccountError(503,"CLOUD_SYNC_UNCERTAIN");
            const m=metadata(rows[0]);if(m.revision!==input.expectedRevision+1||m.digest!==digest)throw new AccountError(503,"CLOUD_SYNC_UNCERTAIN");
            return m;
        }
    };
}
