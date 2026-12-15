// Browser Web Crypto only. The inner finance backup schema is unchanged.
export const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
export const MAX_PROTECTED_BYTES = 46 * 1024 * 1024;
export const MAX_EXCEL_BYTES = 16 * 1024 * 1024;
export const MAX_CSV_BYTES = 16 * 1024 * 1024;
const FORMAT = "MafiKO-ProtectedBackup";
const ITERATIONS = 600_000;
const AAD = new TextEncoder().encode(FORMAT + ":1:PBKDF2-SHA256:AES-256-GCM");
type Bytes = Uint8Array<ArrayBuffer>;
type ErrorCode = "SIZE" | "PASSWORD" | "FORMAT" | "AUTH" | "CRYPTO";
export class BackupProtectionError extends Error {
    constructor(readonly code:ErrorCode){super(code);this.name="BackupProtectionError";}
}
export function assertFileSize(size:number,limit:number):void{
    if(!Number.isSafeInteger(size)||size<=0||size>limit)throw new BackupProtectionError("SIZE");
}
function webCrypto():Crypto {
    if(!globalThis.crypto?.subtle)throw new BackupProtectionError("CRYPTO");
    return globalThis.crypto;
}
function encode64(bytes:Uint8Array):string{
    let text="";
    for(let i=0;i<bytes.length;i+=0x4000)text+=String.fromCharCode(...bytes.subarray(i,i+0x4000));
    return btoa(text);
}
function decode64(value:unknown,max:number):Bytes{
    if(typeof value!=="string"||value.length>Math.ceil(max/3)*4||value.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw new BackupProtectionError("FORMAT");
    try{
        const raw=atob(value);
        if(raw.length>max)throw new BackupProtectionError("SIZE");
        return Uint8Array.from(raw,c=>c.charCodeAt(0));
    }catch{throw new BackupProtectionError("FORMAT");}
}
function checkPassword(password:string):void{
    if(password.length<12||password.length>1024)throw new BackupProtectionError("PASSWORD");
}
async function derive(password:string,salt:Bytes,usage:KeyUsage):Promise<CryptoKey>{
    const api=webCrypto(),encoded=new TextEncoder().encode(password);
    try{
        const material=await api.subtle.importKey("raw",encoded,"PBKDF2",false,["deriveKey"]);
        return await api.subtle.deriveKey({name:"PBKDF2",salt,iterations:ITERATIONS,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,[usage]);
    }finally{encoded.fill(0);}
}
export function isProtectedBackup(text:string):boolean{
    try{const parsed=JSON.parse(text.replace(/^\uFEFF/,""));return parsed!==null&&typeof parsed==="object"&&parsed.app===FORMAT;}
    catch{return false;}
}
export async function protectBackup(text:string,password:string):Promise<string>{
    checkPassword(password);
    const plain=new TextEncoder().encode(text);
    try{
        assertFileSize(plain.byteLength,MAX_BACKUP_BYTES);
        const api=webCrypto(),salt=api.getRandomValues(new Uint8Array(16)),iv=api.getRandomValues(new Uint8Array(12));
        const key=await derive(password,salt,"encrypt");
        const encrypted=await api.subtle.encrypt({name:"AES-GCM",iv,additionalData:AAD,tagLength:128},key,plain);
        return JSON.stringify({app:FORMAT,version:1,kdf:"PBKDF2-SHA256",iterations:ITERATIONS,cipher:"AES-256-GCM",salt:encode64(salt),iv:encode64(iv),ciphertext:encode64(new Uint8Array(encrypted))});
    }finally{plain.fill(0);}
}
export async function unlockBackup(text:string,password:string):Promise<string>{
    checkPassword(password);
    assertFileSize(new TextEncoder().encode(text).byteLength,MAX_PROTECTED_BYTES);
    let e:Record<string,unknown>;
    try{e=JSON.parse(text.replace(/^\uFEFF/,""));}
    catch{throw new BackupProtectionError("FORMAT");}
    if(!e||e.app!==FORMAT||e.version!==1||e.kdf!=="PBKDF2-SHA256"||e.iterations!==ITERATIONS||e.cipher!=="AES-256-GCM")throw new BackupProtectionError("FORMAT");
    const salt=decode64(e.salt,16),iv=decode64(e.iv,12),ciphertext=decode64(e.ciphertext,MAX_BACKUP_BYTES+16);
    if(salt.length!==16||iv.length!==12||ciphertext.length<=16)throw new BackupProtectionError("FORMAT");
    const api=webCrypto(),key=await derive(password,salt,"decrypt");
    let plain:Bytes|undefined;
    try{
        plain=new Uint8Array(await api.subtle.decrypt({name:"AES-GCM",iv,additionalData:AAD,tagLength:128},key,ciphertext));
        return new TextDecoder("utf-8",{fatal:true}).decode(plain);
    }catch{throw new BackupProtectionError("AUTH");}
    finally{plain?.fill(0);}
}
