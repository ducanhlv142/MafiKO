# Module 36D — Same-origin Google OAuth completion

## Problem and design

The earlier desktop callback consumed a flow at the start of a network exchange and immediately set a session cookie on the cross-site redirect. This meant that an exchange already in progress could not be cancelled by another sign-in; the browser's Strict account session cookie might also be absent on the cross-site callback. A stale callback could establish an unexpected account session. This is a defense-in-depth fix before configuring live OAuth, not evidence of unauthorized access in production.

1. The exact loopback callback still accepts the Lax flow cookie, a single matching correlation value and a PKCE authorization code. It exchanges the code once and calls the configured Supabase authenticated user endpoint. The existing verified identity and MFA checks are unchanged.
2. The result is staged in runtime memory only. A random 256-bit receipt is returned in a 303 redirect to the dashboard. No account cookie or access/refresh token is returned by the callback. The receipt expires within 120 seconds, the original 10-minute flow or bearer lifetime, whichever is earliest.
3. The dashboard scrubs receipt and status parameters before the same-origin completion POST. The normal API origin/client checks apply. The server rejects completion when the Strict account cookie already represents an active or MFA-pending account. A valid receipt must match the exact flow cookie and canonical host. A successful completion consumes both, creates a new account session (MFA pending if necessary) and clears the flow cookie.
4. Starting a newer Google flow with the original flow cookie, starting local/email verification with that cookie, or signing out with that cookie, discards and aborts the current exchange or staged result. Even if a provider ignores cancellation, late responses cannot create a ready receipt. Replayed, invalid or cancelled callbacks do not overwrite cookies. A matching provider denial or malformed code consumes its own attempt. Timer and server shutdown cleanup discard abandoned staged bearers.

The external redirect URL/allowlist is unchanged; runtime and frontend must be built from the same version. No SQL migration, new dependencies or paid service. Mobile uses its existing HTTPS/PKCE generation checks, not this desktop loopback receipt mechanism.

## Residual boundaries

The receipt is not an access token and is useless without the matching HttpOnly flow cookie. It may nevertheless appear transiently in browser navigation history or host diagnostics, so avoid logging callback URLs. Browser JS never receives the provider token. Local account and Google/email identities remain separate. The change is scoped to flows linked by the existing browser flow cookie: truly simultaneous first-time same-origin sign-ins from distinct tabs before any shared cookie is established are not globally serialized; do not treat browser requests or response ordering as an atomic cross-tab transaction. A provider-side session created before a cancellation may remain valid until provider expiry; its credentials are discarded locally. No claim of full OAuth, physical-device, or external penetration-test certification.

## Verification

- `npm run check:cloud-auth`: real loopback HTTP with synthetic provider, PKCE, correlation, wrong origin/receipt, replay, exchange cancellation, active-account rejection, receipt expiry, MFA-pending login and backup Authenticator regression.
- `scripts/browser-smoke.mjs`: actual Chromium navigation through a synthetic provider callback, dashboard completion, clean URL, HttpOnly cookies, sign-out and existing finance/MFA tests.
- `npm run check`, `npm run check:security`, `npm run check:captcha` and full matrix CI.
- Live Mafiko-test read-only advisor/user-count check on 22 December 2026: zero Auth users, sessions or factors; zero security/performance findings. Dashboard sign-in blocked direct verification of provider settings. No project configuration, user or ledger was modified in this module.

## Live acceptance remaining

Use an explicitly authorized synthetic test account and project; configure Google client ID/secret in Supabase dashboard only, never in MafiKO or Git. Confirm exact desktop callback and the intended dedicated HTTPS mobile callback; verify correlation parameters survive redirects. Test consent denial, Google login, pending and completed Authenticator challenge, backup factor on a second device, logout and encrypted synthetic ledger sync. Record results before using real financial data.

Provider references:
- https://supabase.com/docs/guides/auth/social-sign-in/auth-google
- https://supabase.com/docs/guides/auth/redirect-urls
- https://supabase.com/docs/guides/auth/sessions/pkce-flow
