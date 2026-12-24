// Test builds only: a synthetic sign-in project answering inside the page. One person, one ledger row.
(() => {
    const project = "https://abcdefghijklmnopqrst.supabase.co", real = window.fetch, id = "11111111-1111-4111-8111-111111111111";
    const b64 = value => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const session = () => ({ access_token: [b64({ alg: "none" }), b64({ sub: id, iss: project + "/auth/v1", exp: Math.floor(Date.now() / 1000) + 3600, aal: "aal1" }), "c2ln"].join("."), refresh_token: "refresh-" + crypto.randomUUID(), expires_in: 3600, token_type: "bearer" });
    window.fetch = async (input, init) => {
        const url = new URL(typeof input === "string" ? input : input.url ?? input.href, location.href);
        if (url.protocol + "//" + url.host !== project) return real.call(window, input, init);
        const body = init?.body ? JSON.parse(init.body) : {}, row = JSON.parse(localStorage.getItem("smoke.row") ?? "null");
        if (url.pathname === "/auth/v1/token") return url.searchParams.get("grant_type") === "pkce" && body.auth_code !== "synthetic-code-1234567890" ? json({}, 400) : json(session());
        if (url.pathname === "/auth/v1/user") return json({ id, email: "mina@example.test", email_confirmed_at: "2026-01-01T00:00:00Z", is_anonymous: false, app_metadata: { provider: "google" }, factors: [] });
        if (url.pathname === "/rest/v1/mafiko_ledgers") return json(row ? [row] : []);
        if (url.pathname === "/rest/v1/rpc/mafiko_write_ledger") {
            const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.encrypted_envelope))), byte => byte.toString(16).padStart(2, "0")).join("");
            const saved = { owner_id: id, revision: body.expected_revision + 1, digest, updated_at: new Date().toISOString(), envelope: body.encrypted_envelope };
            localStorage.setItem("smoke.row", JSON.stringify(saved));
            return json([{ revision: saved.revision, digest, updated_at: saved.updated_at }]);
        }
        return json({}, 404);
    };
})();
