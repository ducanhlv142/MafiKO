import type {FinanceBackup} from "../../storage/backup";
import {parseBackup} from "../../storage/restore.js";
import {inspectFinanceIntegrity} from "../../storage/integrity.js";
import {protectBackup,unlockBackup} from "../../storage/protected-backup.js";

export const MAX_CLOUD_ENVELOPE_BYTES=4*1024*1024;
export type CloudRevision={revision:number;digest:string;updatedAt:string};
export type EncryptedCloudSnapshot=CloudRevision&{envelope:string};
export type CloudSnapshot=EncryptedCloudSnapshot&{backup:FinanceBackup};
export class CloudLedgerError extends Error{
    constructor(readonly code:"CONFIG"|"AUTH"|"CONFLICT"|"INVALID"|"SIZE"|"UNAVAILABLE"){super(code);this.name="CloudLedgerError";}
}
const bytes=(s:string)=>new TextEncoder().encode(s);
async function hash(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes(s))),b=>b.toString(16).padStart(2,"0")).join("");}
function validBackup(input:FinanceBackup):FinanceBackup{
    if(input?.formatVersion!==9)throw new CloudLedgerError("INVALID");
    try{const b=parseBackup(JSON.stringify(input));if(!inspectFinanceIntegrity(b).ok)throw Error();return b;}catch{throw new CloudLedgerError("INVALID");}
}
function size(s:string){if(bytes(s).length>MAX_CLOUD_ENVELOPE_BYTES)throw new CloudLedgerError("SIZE");}
function meta(row:unknown):CloudRevision{
    if(!row||typeof row!=="object")throw new CloudLedgerError("INVALID");
    const r=row as Record<string,unknown>;
    if(typeof r.revision!=="number"||!Number.isSafeInteger(r.revision)||r.revision<1||typeof r.digest!=="string"||!/^[a-f0-9]{64}$/.test(r.digest)||typeof r.updated_at!=="string"||!Number.isFinite(Date.parse(r.updated_at)))throw new CloudLedgerError("INVALID");
    return {revision:r.revision,digest:r.digest,updatedAt:r.updated_at};
}
// The same checked ciphertext can be kept as an encrypted, owner-scoped merge base.
export async function decodeCloudSnapshot(snapshot:EncryptedCloudSnapshot,password:string,signal?:AbortSignal):Promise<CloudSnapshot>{
    signal?.throwIfAborted();
    const m=meta({revision:snapshot.revision,digest:snapshot.digest,updated_at:snapshot.updatedAt});
    if(typeof snapshot.envelope!=="string")throw new CloudLedgerError("INVALID");
    size(snapshot.envelope);
    if(await hash(snapshot.envelope)!==m.digest)throw new CloudLedgerError("INVALID");
    const backup=validBackup(parseBackup(await unlockBackup(snapshot.envelope,password)));
    signal?.throwIfAborted();
    return {...m,envelope:snapshot.envelope,backup};
}
// No global session, credential persistence, UI wiring or background network.
// A future sync controller must supply a live provider access token and explicit consent.
export function createEncryptedLedgerTransport(config:{url:string;publishableKey:string},fetcher:typeof fetch=fetch){
    if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(config.url)||!/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(config.publishableKey))throw new CloudLedgerError("CONFIG");
    const base=config.url.replace(/\/$/,"")+"/rest/v1/";
    const key=config.publishableKey;
    async function request(path:string,accessToken:string,body?:object,signal?:AbortSignal):Promise<unknown>{
        if(typeof accessToken!=="string"||!accessToken||accessToken.length>32768||!/^[A-Za-z0-9_.-]+$/.test(accessToken))throw new CloudLedgerError("AUTH");
        let r:Response;
        try{r=await fetcher(base+path,{method:body?"POST":"GET",headers:{apikey:key,Authorization:"Bearer "+accessToken,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:"no-store",redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000)});}catch{throw new CloudLedgerError("UNAVAILABLE");}
        if(!r.ok){await r.body?.cancel();throw new CloudLedgerError(r.status===409?"CONFLICT":r.status===401||r.status===403?"AUTH":r.status===400?"INVALID":r.status===413?"SIZE":"UNAVAILABLE");}
        // Bound the decoded response before parsing; JSON escaping adds small overhead for a valid envelope.
        const reader=r.body?.getReader();if(!reader)throw new CloudLedgerError("INVALID");
        let total=0;const chunks:Uint8Array[]=[];
        try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX_CLOUD_ENVELOPE_BYTES+65536){await reader.cancel();throw new CloudLedgerError("SIZE");}chunks.push(value);}}
        finally{reader.releaseLock();}
        const all=new Uint8Array(total);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.length;}
        try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(all));}catch{throw new CloudLedgerError("INVALID");}
    }
    async function sealed(accessToken:string,owner?:string,signal?:AbortSignal):Promise<EncryptedCloudSnapshot|null>{
        if(owner!==undefined&&!/^[a-f0-9-]{36}$/i.test(owner))throw new CloudLedgerError("AUTH");
        signal?.throwIfAborted();
        const rows=await request(owner===undefined?"mafiko_ledgers?select=revision,digest,updated_at,envelope":"mafiko_ledgers?"+new URLSearchParams({select:"owner_id,revision,digest,updated_at,envelope",owner_id:"eq."+owner,limit:"2"}),accessToken,undefined,signal);
        if(!Array.isArray(rows)||rows.length>1)throw new CloudLedgerError("INVALID");if(!rows.length)return null;
        const r=rows[0],m=meta(r);if(owner!==undefined&&r.owner_id!==owner)throw new CloudLedgerError("AUTH");if(typeof r.envelope!=="string")throw new CloudLedgerError("INVALID");
        return {...m,envelope:r.envelope};
    }
    return {
        /** Fetch without decrypting: enough to tell whether another device has written. */
        readSealed:sealed,
        async read(accessToken:string,password:string,owner?:string,signal?:AbortSignal):Promise<CloudSnapshot|null>{
            const snapshot=await sealed(accessToken,owner,signal);
            return snapshot&&decodeCloudSnapshot(snapshot,password,signal);
        },
        async write(accessToken:string,password:string,backup:FinanceBackup,expected:{revision:number;digest:string},confirm:boolean,signal?:AbortSignal):Promise<CloudRevision>{
            if(confirm!==true||!Number.isSafeInteger(expected.revision)||expected.revision<0||expected.revision>=Number.MAX_SAFE_INTEGER||(expected.revision===0?expected.digest!=="":!/^[a-f0-9]{64}$/.test(expected.digest)))throw new CloudLedgerError("INVALID");
            signal?.throwIfAborted();const envelope=await protectBackup(JSON.stringify(validBackup(backup)),password);size(envelope);
            const digest=await hash(envelope);
            signal?.throwIfAborted();const result=await request("rpc/mafiko_write_ledger",accessToken,{expected_revision:expected.revision,expected_digest:expected.digest,encrypted_envelope:envelope},signal);
            if(!Array.isArray(result)||result.length!==1)throw new CloudLedgerError("INVALID");
            const m=meta(result[0]);if(m.revision!==expected.revision+1||m.digest!==digest)throw new CloudLedgerError("INVALID");
            signal?.throwIfAborted();return m;
        }
    };
}
