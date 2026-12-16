// Probe only memory; never open a user's database.
const [major,minor]=process.versions.node.split(".").map(Number);
if(major!==22||minor<13){
    console.error("MafiKO requires Node.js 22 LTS, version 22.13 or later (latest patched 22.x recommended). Found "+process.version+".");
    process.exit(1);
}
try{
    const {DatabaseSync}=await import("node:sqlite");
    const db=new DatabaseSync(":memory:");
    try{if(db.prepare("SELECT 1 AS ok").get().ok!==1)throw Error("SQLite probe");}finally{db.close();}
    if(!globalThis.crypto?.subtle||typeof AbortSignal.any!=="function"||typeof fetch!=="function")throw Error("Missing runtime APIs");
    console.log("MafiKO runtime preflight PASS ("+process.version+").");
}catch{
    console.error("Required SQLite/Web Crypto/Fetch APIs unavailable. Install the latest Node.js 22 LTS patch; remove flags disabling required APIs.");
    process.exitCode=1;
}
