# Module 33 — Mobile identity and encrypted cross-device sync

Status: implementation plan, not a completed feature. Baseline: Module 32 merge 6605b8b19b48d412fbdeeddc73f159426c5a9b80. No provider provisioned or deployment authorized.

## Architecture

Keep the Windows loopback runtime and guest IndexedDB unchanged. Use a dedicated HTTPS PWA origin with a separate account-bound IndexedDB workspace on mobile. Reuse Supabase Auth and existing encrypted snapshot CAS/RLS contract; do not expose localhost or SQLite to the network. Browser OAuth requires its own PKCE flow and exact HTTPS redirect allowlist, separate from desktop. Use issuer and verified subject as account key, never email. Require explicit workspace initialization and encrypted backup before replacement; guest records remain separate. No service-role key in any client. Cloud configuration is opt-in and only public project URL/publishable key may be shipped.

## Implementation sequence

1. Define a browser identity adapter and explicit session state machine (signed out, authenticating, verified, expired). Use official provider client or reviewed PKCE implementation; evaluate dependency and CSP changes first. Keep tokens in memory initially, avoid durable refresh tokens. Callback state and verifier must be single-use, expiry-bound and separated from finance data. Clear callback URL after processing. Guard parallel sign-in, logout and stale responses with generation checks.
2. Add owner-scoped mobile persistence through explicit repository interfaces, with transactional owner and revision checks on every read/write. Lock and unload private workspace at logout; never show guest or previous owner data as the current account. Document that local storage is not encryption at rest.
3. Implement direct HTTPS transport of encrypted snapshots using the verified user's token, existing RLS and CAS RPC. Verify exact SQL signature and envelope limits before coding. Keep passphrase and plaintext outside provider payload; reject wrong owner, invalid digest, unexpected revision and oversized responses. Do not persist tokens in backups or service-worker caches.
4. Share existing deterministic snapshot comparison and conservative merge policy. Manual push/pull first; use verified destination backup, CAS and readback. Lost response requires fresh comparison. No automatic retry or last-write-wins. Automatic sync is a separate acceptance gate.
5. Integrate responsive sign-in and sync status, explicit conflict UI, offline locked state, and Vietnamese/English labels. Never cache authenticated API responses. Maintain independent offline guest functionality.
6. Only after live HTTPS acceptance, consider Capacitor Android packaging and native auth redirect handling. Do not introduce paid hosting, paid API fallback or native store purchases without owner approval.

## Acceptance matrix

- Desktop regression: fixed origin, local account, SQLite, migrations, backups and existing sync unchanged.
- Mobile: synthetic guest ledger, two different authenticated owners, logout/account switching, reload, offline/online transition; no cross-owner exposure.
- OAuth: callback replay, wrong state, expired verifier, concurrent flows, logout during verification, mismatched identity, rejected redirect and denied provider consent.
- Sync: PC to mobile and reverse, wrong passphrase, conflict, stale revision, network interruption, quota/size errors, verified backup and readback. Confirm no plaintext finance data leaves the device.
- PostgreSQL: actual RLS and CAS regression, two synthetic users; verify live Supabase project separately.
- Packaging: exact inventory, CSP, no secret or credential in package, no API responses cached. Real Android and iOS install and file transfer required.
- Cost: local core stays free of mandatory additional service charges; verify provider free-tier limits before live use.

## External prerequisites

A user-controlled Supabase test project, configured Google OAuth/email provider, and dedicated HTTPS test origin are required for live acceptance. Never request secrets in chat or commit them. Mock and disposable PostgreSQL tests do not establish live provider certification. Until these gates pass, do not advertise cross-device sync or mobile login as complete.
