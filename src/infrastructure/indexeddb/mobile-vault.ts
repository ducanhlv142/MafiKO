// Browser-only at-rest protection for the signed-in account ledger.
// Keys are non-extractable and scoped to one document and verified owner.
import type { VerifiedIdentity } from "../../application/mobile-session.js";
import { MAX_BACKUP_BYTES } from "../../storage/protected-backup.js";

export const MAX_VAULT_PAYLOAD = Math.ceil((MAX_BACKUP_BYTES+16)/3)*4;
const ITERATIONS=600_000;
export type VaultMetadata={version:1;salt:string;iv:string};
export type VaultKey={salt:string;key:CryptoKey};
export class MobileVaultLocked extends Error {
    constructor(){super("VAULT_LOCKED");this.name="MobileVaultLocked";}
}
const owner=(identity:VerifiedIdentity)=>JSON.stringify([identity.issuer,identity.subject]);
export class MobileVaultSession {
    #entry?:{owner:string;key:VaultKey};
    get(identity:VerifiedIdentity,salt:string):VaultKey{
        if(this.#entry?.owner!==owner(identity)||this.#entry.key.salt!==salt)throw new MobileVaultLocked();
        return this.#entry.key;
    }
    set(identity:VerifiedIdentity,key:VaultKey){this.#entry={owner:owner(identity),key};}
    lock(){this.#entry=undefined;}
}
function encode(bytes:Uint8Array):string{
    let s="";
    for(let i=0;i<bytes.length;i+=0x4000)s+=String.fromCharCode(...bytes.subarray(i,i+0x4000));
    return btoa(s);
}
function decode(value:unknown,max:number):Uint8Array<ArrayBuffer>{
    if(typeof value!=="string"||value.length>Math.ceil(max/3)*4||value.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw Error("Invalid vault encoding");
    const bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0));
    if(bytes.length>max||encode(bytes)!==value)throw Error("Invalid vault encoding");
    return bytes;
}
export function checkVault(meta:VaultMetadata):void{
    if(!meta||meta.version!==1||decode(meta.salt,16).length!==16||decode(meta.iv,12).length!==12)throw Error("Invalid vault metadata");
}
export async function deriveVaultKey(password:string,salt=encode(crypto.getRandomValues(new Uint8Array(16)))):Promise<VaultKey>{
    if(password.length<12||password.length>1024)throw Error("Invalid vault password");
    const saltBytes=decode(salt,16);
    if(saltBytes.length!==16)throw Error("Invalid salt");
    const bytes=new TextEncoder().encode(password);
    try{
        const material=await crypto.subtle.importKey("raw",bytes,"PBKDF2",false,["deriveKey"]);
        const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt:saltBytes,iterations:ITERATIONS,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
        return {salt,key};
    }finally{bytes.fill(0);}
}
type Context={issuer:string;subject:string;revision:number;updatedAt:string};
const aad=(row:Context,salt:string)=>new TextEncoder().encode(JSON.stringify(["MafiKO-MobileVault",1,"PBKDF2-SHA256",ITERATIONS,"AES-256-GCM",row.issuer,row.subject,row.revision,row.updatedAt,salt]));
export async function sealMobilePayload(payload:string,row:Context,key:VaultKey):Promise<{payload:string;vault:VaultMetadata}>{
    const bytes=new TextEncoder().encode(payload);
    try{
        if(!bytes.length||bytes.length>MAX_BACKUP_BYTES)throw Error("Invalid payload size");
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad(row,key.salt),tagLength:128},key.key,bytes);
        return {payload:encode(new Uint8Array(ciphertext)),vault:{version:1,salt:key.salt,iv:encode(iv)}};
    }finally{bytes.fill(0);}
}
export async function unsealMobilePayload(payload:string,row:Context,meta:VaultMetadata,key:VaultKey):Promise<string>{
    checkVault(meta);
    if(meta.salt!==key.salt)throw new MobileVaultLocked();
    const ciphertext=decode(payload,MAX_BACKUP_BYTES+16);
    if(ciphertext.length<=16)throw Error("Invalid ciphertext");
    let bytes:Uint8Array<ArrayBuffer>|undefined;
    try{
        bytes=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(meta.iv,12),additionalData:aad(row,meta.salt),tagLength:128},key.key,ciphertext));
        return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    }finally{bytes?.fill(0);}
}
