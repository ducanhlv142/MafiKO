# MafiKO v1.0.0-rc.1 — Release readiness

Audit baseline: main `41a1a5598e0071c8642609eda834b0c26fffa034`, 16 December 2026. CI #101 at the immediately preceding PR head `4d390ad060d09e3a3b70e061d76c24975bab7233` completed successfully: 496 tests / 52 files, real Chromium desktop and mobile emulation, PostgreSQL 16 RLS/CAS, local account and SQLite contracts, security, mocked cloud and AI. npm audit: five reviewed moderate findings, zero high/critical; see Module 25 for the bounded exception. These are historical results, not the new RC CI result. See https://github.com/ducanhlv142/MafiKO/actions/runs/49767683654.

## Updated evidence — 22 December 2026

- Main `63e25ca541e541ff7b68ecbebd0096a92dd70637` (Module 36C) passed all six jobs in [CI #145](https://github.com/ducanhlv142/MafiKO/actions/runs/51001519213). 560 unit/integration tests across 63 files, desktop/mobile-emulated Chromium, Node 22/24 and Windows launcher/bootstrap. This is the previous main baseline; Module 36D requires its own green CI.
- Mafiko-test (Singapore, approved free project): read-only live queries found zero Auth users, sessions and factors. Security and performance advisors returned no findings. The existing RLS/CAS and native AAL2 migration were already applied in prior modules. No real-user identity or finance data was used. Dashboard provider configuration is not available through the connector; live OAuth and physical authenticator/phone validation remain unverified.
- Module 36D closes a desktop callback/session race with short-lived in-memory staging and a same-origin completion POST; see [the threat model and regression tests](MODULE-36D-OAUTH-COMPLETION.md). The fix is not a certification of the external provider or arbitrary simultaneous cross-tab authentication responses.

- Main `6366f4e73086d9b7beafd926b5fb609899099fcb` passed all six jobs in [CI #147](https://github.com/ducanhlv142/MafiKO/actions/runs/51017816298) after Module 36D.
- Module 37 adds [release hardening](MODULE-37-RELEASE-HARDENING.md): generated JS minification, no source maps, exact public asset manifest, runtime SHA-256 enforcement, heuristic tracked/public leak gate and complete static-package verification. [PR #38 CI #149](https://github.com/ducanhlv142/MafiKO/actions/runs/51023676486) passed all six jobs before merge. This is not source encryption or signed provenance.
- [Module 38](MODULE-38-HOSTED-ACCEPTANCE.md) records live public Auth/anon checks and rolled-back hosted RLS/CAS plus AAL1/AAL2 verification. The new anchored HTTPS gate and owner deployment guide do not attest live OAuth or phone acceptance.

## Candidate decisions

- Change package and lock metadata to 1.0.0-rc.1; private npm package. No tag, deployment or stable GitHub release created merely by this change.
- Windows/Node 22 LTS (22.13+) was the initial desktop support baseline. The runtime upgrade adds Node 24 LTS while retaining Node 22 support; the latest patch of either line is recommended. CI exercises both majors on Linux and Windows. SQLite became unflagged in 22.13; see https://nodejs.org/download/release/v22.13.0/docs/api/cli.html.
- Keep all existing data formats and canonical origin. No migration of actual personal data, schema change or new dependencies.
- Add preflight (memory-only SQLite and required runtime APIs), Windows one-click portable Node/npm bootstrap plus clean/cached launcher check, Windows local API/identity/ledger checks, static package exact inventory and precache digest gate.
- Update README and roadmap; ignore common secret, backup, database and generated artifact paths. Git ignore is not a secret scanner and cannot remove previously committed data.

## Acceptance gates

| Area | Evidence / remaining gate |
| --- | --- |
| Financial engine | Prior CI green; RC full CI must pass |
| Browser persistence | Prior migration/backup/offline tests; verify on a separate synthetic ledger and existing user's backup |
| Account SQLite | Prior owner/CAS/restore checks; Windows contracts and local restart acceptance pending |
| Windows launcher | CI checks installed-Node clean/cached builds, no-Node portable bootstrap, cache reuse, dependency repair, and normal loopback server startup; physical PC double-click/browser opening and Ctrl+C acceptance pending |
| Mobile | Static package + Chromium emulation including mobile account/vault/MFA; real Android/iOS HTTPS install and offline use pending |
| Security | Prior loopback/CSP/session checks; residual risks below; no external pentest |
| Supabase | PostgreSQL and mock provider CI; actual project database isolation and opt-in AAL2 migration previously verified, live Auth/REST two-user acceptance pending |
| Direct ChatGPT | Mock OAuth/inference only; real eligible account, scope, model and denial/quota acceptance pending |
| Cost | No mandatory new service for local core; no project billing or credit purchase |
| UI/UX | Synthetic screenshots and responsive smoke; human visual acceptance and large-ledger performance pending |
| Release | RC PR must pass all jobs; stable version/tag only after owner acceptance of explicit scope and outstanding risk |

## Residual technical debt and boundaries

- Legacy guest IndexedDB and unprotected account workspaces are plaintext at rest. The opt-in mobile account device vault encrypts current mobile snapshots and checkpoints; older copies and metadata are outside its boundary. The opt-in SQLite vault protects current ledger and restore-checkpoint payloads only; metadata and previous copies remain outside its boundary. Login gates account API access, not the OS filesystem, extensions or a compromised runtime. Browser guest ledger is independent of login. Audit is not tamper-proof.
- SQLite shared mode is intentionally not full legacy parity. Account deletion with history, arbitrary splits, individual trash recovery, some edits and Excel/CSV parity remain limited; use verified backup transfer where appropriate, not blind cross-workspace edits.
- Desktop callback no longer directly creates a session; superseded exchanges are cancelled and completion is guarded by the same-origin Strict session cookie (Module 36D). New independent, cookieless concurrent same-origin sign-ins and response delivery across tabs are not globally serialized. Provider sessions expire; no refresh token persistence or immediate cross-device access-JWT revocation guarantee. Experimental mobile HTTPS identity flow exists, but real devices and provider settings are not yet verified.
- Cloud is encrypted opaque snapshot storage, not an authoritative server-side finance engine. Honest-client plaintext equivalence, size limit (4 MiB), no distributed lock or auto-retry, manual conflict handling and offline backup requirements remain. Supabase test project provisioned; hosted database-only isolation/AAL checks were previously performed, live end-user Google authorization still pending.
- AI has independent authorization; guest manual text/experimental guest direct request is not a server-enforced aggregate-only endpoint. Account preview regeneration is constrained; revocation cannot undo sent data. Plan eligibility/charges/limits and remote retention need live confirmation; no paid fallback.
- Desktop CAPTCHA is opt-in with real Turnstile configuration; the public Supabase endpoint requires independent provider-side settings and live validation. Static mobile Google OAuth is unchanged. See [Module 35A](MODULE-35A-CAPTCHA.md).
- Reviewed npm advisories remain; bundled ExcelJS may have separate supply-chain exposure. Avoid untrusted spreadsheets. No full source security audit, fuzzing, penetration test, accessibility certification or realistic large-ledger benchmark is claimed.
- Node SQLite is an evolving API; pinned major support and tests reduce but do not eliminate upgrade risk. Downgrades across schema v4 are not supported by older binaries.
- Reminder refresh is read-only, no background delivery. Duplicate heuristic can produce false positives.
- Public licensing/distribution decision remains with owner; existing ISC metadata is not a new legal license determination.

## Owner acceptance sequence (synthetic first)

1. Export encrypted backups from each existing Browser/Account workspace. Verify decryption and exact record reconciliation; keep an offline copy outside the repository. Do not delete existing data.
2. Confirm clean git working tree, pull the accepted main commit, run `Start-MafiKO.bat --check`, then start normally. Verify fixed origin and current data before editing. In a separate browser profile create a synthetic local account and initialize a synthetic ledger. Verify same account across profiles, restart, sign-out and restore using test data.
3. Exercise all relevant finance operations and compare net worth per currency, budgets, debt, refunds and audit history. Try concurrent edits. Check UI at actual desktop/mobile sizes, language and dark/light themes. Keep cloud and AI disabled initially.
4. Package static PWA and test real phone installation on an intentionally configured HTTPS origin. Never expose the desktop server.
5. Optional: configure separate test Supabase project, apply only the versioned migration, validate two test users, encrypted push/pull and conflict handling; then test official ChatGPT authorization with synthetic aggregate preview. No real financial data until accepted. No new billing or automatic credit purchase.
6. Record exact commit, CI links, OS/browser/Node versions, results, screenshots (synthetic), and any failures. Stable release decision must explicitly identify supported vs experimental features. Roll back app code only with compatible schema; do not downgrade or overwrite a newer DB without verified recovery plan.

## Commands

```powershell
git status --short
git pull --ff-only origin main
.\Start-MafiKO.bat --check
.\Start-MafiKO.bat
```

For candidate CI: `npm run check`, `npm run check:security`, `npm run audit:deps`, `npm run package:mobile`, `npm run check:release-package`. Full suite is in the workflow. Actual acceptance is not yet complete. Do not mark this document as a stable release certificate.
