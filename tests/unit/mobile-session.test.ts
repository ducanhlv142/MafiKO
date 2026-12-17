import { describe, expect, it } from "vitest";
import { MobileSession, type VerifiedIdentity } from "../../src/application/mobile-session.js";
const identity = { issuer: "https://example.test", subject: "owner-a", expiresAt: 2000 };
function deferred() {
    let resolve!: (value: VerifiedIdentity) => void;
    const promise = new Promise<VerifiedIdentity>(r => { resolve = r; });
    return { promise, resolve };
}
describe("mobile session boundary", () => {
    it("starts signed out and expires at the boundary", async () => {
        let now = 1000;
        const session = new MobileSession(() => now);
        expect(session.state.status).toBe("signed-out");
        expect(await session.authenticate({ verify: async () => identity })).toBe(true);
        expect(session.state).toEqual({ status: "verified", identity });
        now = 2000;
        expect(session.state.status).toBe("expired");
    });
    it("rejects a stale verification after sign out", async () => {
        const session = new MobileSession(() => 1000);
        const pending = deferred();
        let signal: AbortSignal | undefined;
        const result = session.authenticate({ verify: s => { signal = s; return pending.promise; } });
        session.signOut();
        expect(signal?.aborted).toBe(true);
        pending.resolve(identity);
        expect(await result).toBe(false);
        expect(session.state.status).toBe("signed-out");
    });
    it("does not let a previous owner overwrite the new owner", async () => {
        const session = new MobileSession(() => 1000);
        const pending = deferred();
        const first = session.authenticate({ verify: () => pending.promise });
        const second = { ...identity, subject: "owner-b" };
        expect(await session.authenticate({ verify: async () => second })).toBe(true);
        pending.resolve(identity);
        expect(await first).toBe(false);
        expect(session.state).toEqual({ status: "verified", identity: second });
    });
    it("rejects invalid or expired identities", async () => {
        const session = new MobileSession(() => 1000);
        for (const invalid of [{...identity, issuer:"http://example.test"}, {...identity, subject:" "}, {...identity, expiresAt:1000}, {...identity, expiresAt:Infinity}]) {
            expect(await session.authenticate({ verify: async () => invalid })).toBe(false);
            expect(session.state.status).toBe("signed-out");
        }
    });
    it("fails closed when adapter rejects", async () => {
        const session = new MobileSession(() => 1000);
        expect(await session.authenticate({ verify: async () => { throw Error("denied"); } })).toBe(false);
        expect(session.state.status).toBe("signed-out");
    });
});
