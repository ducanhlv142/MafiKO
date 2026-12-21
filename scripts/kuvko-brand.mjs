// Exact upstream KUVKO v1.0.0 SVG assets, verified before packaging.
// Only the two endorsement symbols belong in the runtime allowlist.
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";

const base="assets/brand/svg/";
export const kuvkoPublicAssets=Object.freeze([
    base+"kuvko-symbol-small-color.svg",
    base+"kuvko-symbol-small-on-dark.svg",
]);
const digests=Object.freeze({
    [base+"kuvko-logo-horizontal-color.svg"]:"518ed7c87796bbd51b0cbb34f346663387c97c0780b953592a4973ffcd5cdf2e",
    [kuvkoPublicAssets[0]]:"7ccbaedccd9665ae04443e730f1d450db36df7fa1362e426da13d1ad9188541b",
    [kuvkoPublicAssets[1]]:"2475f2f08f611199b8a9da28331d0c7b654c6945e786208324157c08f8edd813",
});
export const isKuvkoPublicAsset=path=>kuvkoPublicAssets.includes(path);
export async function verifyKuvkoBrand(root){
    for(const [path,digest] of Object.entries(digests)){
        const data=await readFile(resolve(root,"frontend",path));
        if(createHash("sha256").update(data).digest("hex")!==digest)throw Error("KUVKO v1.0.0 asset digest mismatch: "+path);
    }
}
