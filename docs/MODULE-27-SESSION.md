# Module 27 — Local session and authorization boundary

Finance-only mode remains account-free. Module 27 provides a local capability session, not identity authentication, OS authentication or an IndexedDB lock. Any local user/process able to access the canonical loopback runtime can open a diagnostics-only session. Do not use this session alone to authorize AI credentials or sensitive financial actions.

## Session mechanics
- Server-generated 256-bit opaque random session ID and independent CSRF token. Only the hash of the ID is retained in the bounded in-memory store (64 concurrent sessions per server).
- HttpOnly, SameSite=Strict, host-only cookie scoped to /api/v1 with eight-hour Max-Age. Because this is canonical loopback HTTP, Secure is intentionally not set; a future HTTPS runtime must require Secure. Cookies are not port-isolated; each server has an independent store and rejects sessions it did not issue.
- Fixed eight-hour absolute lifetime and 15-minute inactivity expiration. The status endpoint does not extend lifetime. Successful scoped probes do. Rotation invalidates the old session, revocation invalidates the ID immediately, and restart clears all sessions.
- Every mutation uses the existing origin/client/size checks and strict empty JSON object. Protected probe and close also require a CSRF token, constant-time comparison and valid session. No arbitrary scope, identity, credentials or provider selection accepted. No credentials in URLs, logs, backups, localStorage or IndexedDB.
- The only grant is runtime:diagnostic. Public non-sensitive diagnostic API from Module 26 remains available; the protected probe demonstrates the boundary for later capabilities, not a security requirement for ordinary diagnostics.

## API
GET /api/v1/session returns active status and session-scoped CSRF token, no session ID. POST /api/v1/session/open creates or rotates. POST /api/v1/session/probe requires a valid session and CSRF. POST /api/v1/session/close revokes. Responses are no-store. Authentication and scope failures return stable errors; disabled AI stays disabled.

## User interface
Explicit start, verify and end controls in the Overview backend panel. No automatic session creation. Offline or static package failures leave the ledger usable. No account password, OAuth consent screen or simulated ChatGPT login.

## Tests
Fake-clock expiry, scope denial, random ID rotation, max store size, CSRF, cookie attributes, HTTP revocation, server isolation; browser start/reload/verify/end, offline fallback and static package rejection. Existing finance and PWA tests remain mandatory.

## Next
Actual identity and OpenAI authorization depend on the official integration contract, granted scopes and credential storage in Module 30. Never grant AI or financial permissions based only on this local session. Local malware, browser extensions, same-origin script compromise and physical access to the OS/browser profile are outside this boundary.
