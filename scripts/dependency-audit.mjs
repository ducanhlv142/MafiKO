// Report actual npm audit results; a failed audit request is not a clean report.
import {spawnSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
const npm=process.platform==="win32"?"npm.cmd":"npm";
const result=spawnSync(npm,["audit","--json"],{encoding:"utf8",maxBuffer:16*1024*1024,shell:process.platform==="win32"});
if(result.error)throw result.error;
let report;
try{report=JSON.parse(result.stdout);}catch{throw new Error("npm audit returned no valid JSON");}
if(report.error||!report.metadata?.vulnerabilities||!report.vulnerabilities)throw new Error("npm audit did not complete: "+JSON.stringify(report.error??"missing data"));
await mkdir("ui-smoke",{recursive:true});await writeFile("ui-smoke/dependency-audit.json",JSON.stringify(report,null,2));
console.log("Dependency audit:",JSON.stringify(report.metadata.vulnerabilities));
for(const [name,v] of Object.entries(report.vulnerabilities)){
    console.log(JSON.stringify({name,severity:v.severity,range:v.range,via:v.via,effects:v.effects,nodes:v.nodes,fixAvailable:v.fixAvailable}));
}
const accepted={
    archiver:["archiver-utils","zip-stream"],
    "archiver-utils":["glob"],
    exceljs:["archiver"],
    glob:["https://github.com/advisories/GHSA-c6wh-w8c3-cv3g"],
    "zip-stream":["archiver-utils"],
};
// Only the reviewed moderate advisory and its known meta-vulnerabilities may remain.
const unexpected=[];
for(const [name,v] of Object.entries(report.vulnerabilities)){
    const allowed=accepted[name];
    if(!Object.hasOwn(accepted,name)||v.severity!=="moderate"||!Array.isArray(v.via)||
        v.via.some(entry=>!allowed.includes(typeof entry==="string"?entry:entry?.url)))unexpected.push(name);
}
if(report.metadata.vulnerabilities.high>0||report.metadata.vulnerabilities.critical>0||unexpected.length||report.metadata.vulnerabilities.total>5)
    throw new Error("Dependency security regression: "+unexpected.join(", "));
console.log("Dependency policy PASS: no high/critical or unreviewed advisories. Reviewed moderate findings remain tracked.");

