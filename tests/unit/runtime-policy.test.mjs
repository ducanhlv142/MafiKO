import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {isSupportedNodeVersion,supportedNodeRange} from "../../scripts/runtime-policy.mjs";

describe("Node runtime support policy",()=>{
    it.each(["22.13.0","22.24.0","24.0.0","24.19.0","24.24.0"])("accepts Node %s",version=>{
        expect(isSupportedNodeVersion(version)).toBe(true);
    });
    it.each(["20.19.0","22.12.9","23.9.0","24.0.0-pre","25.0.0","26.0.0","24","","garbage"])("rejects Node %s",version=>{
        expect(isSupportedNodeVersion(version)).toBe(false);
    });
    it("keeps package and lockfile engine ranges aligned",()=>{
        const pkg=JSON.parse(readFileSync(new URL("../../package.json",import.meta.url),"utf8"));
        const lock=JSON.parse(readFileSync(new URL("../../package-lock.json",import.meta.url),"utf8"));
        expect(pkg.engines.node).toBe(supportedNodeRange);
        expect(lock.packages[""].engines.node).toBe(supportedNodeRange);
    });
});
