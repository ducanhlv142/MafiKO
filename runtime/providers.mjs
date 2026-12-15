// Module 26: provider boundary. No credentials, external requests or ledger access.
export const API_VERSION=1;
export const PROVIDER_IDS=Object.freeze(["local-runtime","local-rules","chatgpt"]);
const descriptors=Object.freeze([
    Object.freeze({id:"local-runtime",state:"available",kind:"diagnostic",network:false,reason:"READY"}),
    Object.freeze({id:"local-rules",state:"disabled",kind:"rules",network:false,reason:"NOT_IMPLEMENTED"}),
    Object.freeze({id:"chatgpt",state:"disabled",kind:"inference",network:true,reason:"AUTHORIZATION_REQUIRED"})
]);
export function listProviders(){return descriptors.map(p=>({...p}));}
export class ProviderUnavailable extends Error{
    constructor(code){super(code);this.code=code;}
}
// Contract: probe has no financial input. Future inference must use a separately
// authorized consent-bound contract; never turn this diagnostic into an AI proxy.
export async function probeProvider(id){
    const provider=descriptors.find(p=>p.id===id);
    if(!provider)throw new ProviderUnavailable("UNKNOWN_PROVIDER");
    if(provider.state!=="available")throw new ProviderUnavailable(provider.reason);
    return {id:provider.id,state:"available",check:"runtime-ready",networkUsed:false};
}
