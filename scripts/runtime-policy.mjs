// Support the stable, explicitly tested Node LTS lines only. Keep this
// policy aligned with package.json, package-lock.json and the CI matrix.
export const supportedNodeRange=">=22.13.0 <23 || >=24.0.0 <25";
export function isSupportedNodeVersion(version){
    const match=/^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    if(!match)return false;
    const major=Number(match[1]),minor=Number(match[2]);
    return (major===22&&minor>=13)||major===24;
}
