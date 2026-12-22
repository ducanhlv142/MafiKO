// RFC 4226/6238: SHA-1 HOTP, 30-second TOTP, 6 decimal digits.
import {createHmac,createHash,randomBytes,timingSafeEqual,createCipheriv,createDecipheriv,scrypt} from "node:crypto";
import {promisify} from "node:util";
const derive=promisify(scrypt);
const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(bytes){
    let bits=0,value=0,result="";
    for(const byte of bytes){
        value=(value<<8)|byte;bits+=8;
        while(bits>=5){result+=alphabet[(value>>>(bits-5))&31];bits-=5;}
    }
    if(bits)result+=alphabet[(value<<(5-bits))&31];
    return result;
}
export function hotp(secret,counter,digits=6){
    const message=Buffer.alloc(8);message.writeBigUInt64BE(BigInt(counter));
    const mac=createHmac("sha1",secret).update(message).digest(),offset=mac[mac.length-1]&15;
    return String((mac.readUInt32BE(offset)&0x7fffffff)%10**digits).padStart(digits,"0");
}
export function matchingCounter(secret,code,now,last=-1){
    if(typeof code!=="string"||!/^\d{6}$/.test(code)||!Number.isFinite(now)||now<0)return;
    const counter=Math.floor(now/30000),given=Buffer.from(code);
    let match;
    for(const step of [counter-1,counter,counter+1]){
        if(step<0)continue;
        if(timingSafeEqual(Buffer.from(hotp(secret,step)),given)&&step>last)match=step;
    }
    return match;
}
export const newSecret=()=>randomBytes(20);
export function recoveryCodes(){return Array.from({length:10},()=>randomBytes(16).toString("hex"));}
export function recoveryDigest(owner,code){
    if(typeof code!=="string"||! /^[a-f0-9]{32}$/i.test(code))return;
    return createHash("sha256").update("MafiKO-recovery-v1\0"+owner+"\0"+code.toLowerCase()).digest("hex");
}
const key=(password,salt)=>derive(password,Buffer.concat([Buffer.from("MafiKO-TOTP-key-v1\0"),Buffer.from(salt)]),32,{N:32768,r:8,p:3,maxmem:64*1024*1024});
const aad=owner=>Buffer.from(JSON.stringify(["MafiKO-TOTP",1,owner]));
export async function sealSecret(owner,password,secret){
    const salt=randomBytes(32),iv=randomBytes(12),k=await key(password,salt);
    try{
        const cipher=createCipheriv("aes-256-gcm",k,iv);cipher.setAAD(aad(owner));
        return {salt,iv,encrypted:Buffer.concat([cipher.update(secret),cipher.final(),cipher.getAuthTag()])};
    }finally{k.fill(0);}
}
export async function openSecret(owner,password,row){
    const k=await key(password,row.secret_salt);
    try{
        const bytes=Buffer.from(row.encrypted),decipher=createDecipheriv("aes-256-gcm",k,row.iv);decipher.setAAD(aad(owner));decipher.setAuthTag(bytes.subarray(20));
        return Buffer.concat([decipher.update(bytes.subarray(0,20)),decipher.final()]);
    }finally{k.fill(0);}
}
