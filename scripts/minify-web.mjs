// Minification is not encryption. Only lexical identifiers are mangled; no
// property mangling, dynamic code generation, anti-debugging, or semantic
// compression. Preserve public ES exports and class/function names.
import {minifySync} from "rolldown/utils";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {resolve,dirname} from "node:path";
import {rootScripts} from "./public-assets.mjs";
import {sourcePath} from "./frontend-layout.mjs";
export function minifyJavaScript(name,source,module=true){
    const result=minifySync(name,source,{module,compress:false,mangle:{toplevel:module,keepNames:{class:true,function:true}},codegen:{removeWhitespace:true,legalComments:"inline"},sourcemap:false});
    if(result.errors.length||typeof result.code!=="string"||result.map!=null)throw Error("JavaScript minification failed: "+name);
    return result.code+"\n";
}
export async function minifyWeb(root,compiled){
    let before=0,after=0;
    for(const name of [...compiled,...rootScripts]){
        const rootScript=rootScripts.includes(name);
        const output=resolve(root,sourcePath(name));
        const source=await readFile(rootScript?resolve(root,"frontend/scripts",name):output,"utf8");
        const code=minifyJavaScript(name,source,name!=="theme-init.js");
        before+=Buffer.byteLength(source);after+=Buffer.byteLength(code);
        await mkdir(dirname(output),{recursive:true});await writeFile(output,code);
    }
    if(after>=before)throw Error("Expected smaller release JavaScript");
    return {modules:compiled.length+rootScripts.length,before,after,engine:"rolldown@1.2.19",propertyMangling:false,sourceMaps:false};
}
