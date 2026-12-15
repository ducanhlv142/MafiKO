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
if(report.metadata.vulnerabilities.critical>0)throw new Error("Critical dependency advisory requires remediation");
// Existing findings are triaged separately; report is not a claim of zero vulnerabilities.
