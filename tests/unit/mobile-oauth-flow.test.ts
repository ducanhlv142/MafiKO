import { describe, expect, it } from "vitest";
import { FLOW_TTL_MS, MobileOAuthFlow, pkceChallenge } from "../../src/application/mobile-oauth-flow.js";
const redirect = "https://mobile.example.test/oauth-callback.html";
function setup() {
    const map = new Map<string,string>();
    let now = 1000;
    const flow = new MobileOAuthFlow({
        getItem: k => map.get(k) ?? null,
        setItem: (k,v) => { map.set(k,v); },
        removeItem: k => { map.delete(k); }
    }, redirect, () => now);
    return { flow, map, advance: (ms:number) => { now += ms; } };
}
const callback = (state:string) => redirect + "?code=example-code&state=" + state;
describe("mobile OAuth PKCE primitives", () => {
    it("matches the RFC 7636 S256 example", async () => {
        expect(await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
            .toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    });
    it("consumes a valid callback once", async () => {
        const {flow,map} = setup();
        const pending = await flow.begin();
        const result = flow.consume(callback(pending.state));
        expect(result.code).toBe("example-code");
        expect(await pkceChallenge(result.verifier)).toBe(pending.challenge);
        expect(map.size).toBe(0);
        expect(() => flow.consume(callback(pending.state))).toThrow();
    });
    it("rejects mismatched state and consumes the pending flow", async () => {
        const {flow} = setup();
        const pending = await flow.begin();
        expect(() => flow.consume(callback("wrong"))).toThrow();
        expect(() => flow.consume(callback(pending.state))).toThrow();
    });
    it("rejects expiry, wrong origin, wrong path and duplicate parameters", async () => {
        const {flow,advance} = setup();
        const pending = await flow.begin();
        advance(FLOW_TTL_MS);
        expect(() => flow.consume(callback(pending.state))).toThrow();
        for (const mutate of [(s:string)=>s.replace("mobile.example.test","other.example.test"), (s:string)=>s.replace("oauth-callback.html","index.html"), (s:string)=>s+"&code=duplicate"]) {
            const next = await flow.begin();
            expect(() => flow.consume(mutate(callback(next.state)))).toThrow();
        }
    });
    it("rejects cancelled and superseded flows", async () => {
        const {flow} = setup();
        const first = flow.begin();
        const second = flow.begin();
        await expect(first).rejects.toThrow();
        const pending = await second;
        flow.cancel();
        expect(() => flow.consume(callback(pending.state))).toThrow();
    });
    it("fails closed on provider denial", async () => {
        const {flow,map} = setup();
        const pending = await flow.begin();
        expect(() => flow.consume(redirect+"?error=access_denied&state="+pending.state)).toThrow();
        expect(map.size).toBe(0);
    });
});
