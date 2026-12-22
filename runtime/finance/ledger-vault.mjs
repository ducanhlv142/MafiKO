import {createCipheriv,createDecipheriv,randomBytes,scrypt} from "node:crypto";
import {promisify} from "node:util";
import {AccountError} from "../accounts/identity-store.mjs";

const kdf=promisify(scrypt),MAX_BYTES=32*1024*1024;
export const newVaultSalt=()=>randomBytes(32).toString("hex");
export async function deriveVaultKey(passphrase,salt){
    if(typeof passphrase!=="string"||[...passphrase].length<12||Buffer.byteLength(passphrase)>256||typeof salt!=="string"||!/^[a-f0-9]{64}$/.test(salt))
        throw new AccountError(400,"VAULT_PASSPHRASE_INVALID");
    return kdf(passphrase,Buffer.from(salt,"hex"),32,{N:65536,r:8,p:1,maxmem:128*1024*1024});
}
const context=(parts,kind,revision,sha)=>Buffer.from(JSON.stringify(["mafiko-ledger-vault-v1",...parts,kind,revision,sha]));
export function sealVault(key,parts,kind,revision,sha,text){
    const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv);
    cipher.setAAD(context(parts,kind,revision,sha));
    const data=Buffer.concat([cipher.update(text,"utf8"),cipher.final()]);
    return JSON.stringify({v:1,iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),data:data.toString("base64")});
}
function bytes(s,size){
    if(typeof s!=="string"||s.length>Math.ceil(size/3)*4||s.length%4!==0)throw Error("Invalid encoding");
    const b=Buffer.from(s,"base64");
    if(b.length>size||b.toString("base64")!==s)throw Error("Invalid encoding");
    return b;
}
export function openVault(key,parts,kind,revision,sha,payload){
    if(typeof payload!=="string"||payload.length>Math.ceil(MAX_BYTES/3)*4+256)throw Error("Invalid envelope");
    const e=JSON.parse(payload);
    if(!e||e.v!==1||Object.keys(e).length!==4)throw Error("Invalid envelope");
    const iv=bytes(e.iv,12),tag=bytes(e.tag,16),data=bytes(e.data,MAX_BYTES);
    if(iv.length!==12||tag.length!==16)throw Error("Invalid envelope");
    const decipher=createDecipheriv("aes-256-gcm",key,iv);
    decipher.setAAD(context(parts,kind,revision,sha));decipher.setAuthTag(tag);
    return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat([decipher.update(data),decipher.final()]));
}
const marker="MafiKO vault verifier v1";
export const vaultVerifier=(key,parts,salt)=>sealVault(key,parts,"verifier",0,salt,marker);
export function validVaultKey(key,parts,meta){
    if(!Buffer.isBuffer(key)||key.length!==32)return false;
    try{return openVault(key,parts,"verifier",0,meta.salt,meta.verifier)===marker;}catch{return false;}
}
