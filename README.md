<div align="center">
  <img src="frontend/assets/brand/svg/kuvko-logo-horizontal-color.svg" width="180" alt="KUVKO">
  <br>
  <img src="frontend/assets/mafiko-mark.svg" width="88" alt="MafiKO logo">
  <h1>MafiKO</h1>
  <p><strong>Your money. Your data. Your decisions.</strong></p>
  <p>Local-first personal finance workspace.</p>
  <p><em>Master your money. Master yourself.</em></p>
  <p><a href="https://github.com/ducanhlv142/MafiKO/actions/workflows/quality.yml"><img src="https://github.com/ducanhlv142/MafiKO/actions/workflows/quality.yml/badge.svg?branch=main" alt="Quality gate"></a> · TypeScript · IndexedDB · SQLite · Windows-first</p>
  <img src="frontend/assets/finance-orbit.svg" width="380" alt="MafiKO finance illustration">
</div>

## Status

**V1 release candidate — 1.0.0-rc.1.** Personal, non-commercial project by KolfLDA. The local finance core and account workspace are implemented; final acceptance is tracked in the [release checklist](docs/RELEASE-READINESS.md). The package version is not a published stable release. Cloud and direct ChatGPT are optional experimental features; live provider acceptance is pending.

## Quick start — Windows

1. Clone or download this repository to a writable local folder.
2. Double-click **Start-MafiKO.bat**. No manual Node.js or npm setup is needed on supported Windows x64/ARM64 systems.

The launcher reuses a compatible installed Node.js 22.13+ or 24.x with its paired npm; otherwise it downloads the official Node.js 24 LTS ZIP over HTTPS, verifies the published SHA-256, and extracts a per-user portable runtime to `%LOCALAPPDATA%\MafiKO\runtime`. It never uninstalls or upgrades system-wide Node.js or changes the global PATH. No administrator required. It checks required APIs, installs locked dependencies when necessary, builds the app and opens **http://127.0.0.1:8000** after the server starts. Keep the window open. Initial installation needs Internet access to nodejs.org and the npm registry; later starts reuse the cached runtime and matching installed dependencies offline. If cached dependencies cause a build failure, the launcher attempts one locked reinstall. Windows PowerShell 5.1 is used by the launcher. Do not switch origin or clear site data to fix a startup error.

| Command | Purpose |
| --- | --- |
| `Start-MafiKO.bat` | Start normal local finance workspace |
| `Start-MafiKO.bat --check` | Verify runtime and build; no browser/server launch |
| `Start-MafiKO.bat --ai` | Opt into experimental direct ChatGPT authorization |

Developer setup:

~~~bash
git clone https://github.com/ducanhlv142/MafiKO.git
cd MafiKO
npm ci
npm run check
npm start
~~~

Before updating, export and verify an encrypted backup from each ledger you use. With a clean working tree, `git pull --ff-only origin main` and relaunch. If port 8000 is occupied, stop the previous server. Do not delete browser storage or the local SQLite files.

## Google accounts

Google is the main way to sign in on PC and on a hosted HTTPS copy: one person, one ledger, on every device. Each account has its own browser databases, and only a ledger encrypted with the person's own passphrase leaves the device. It works offline after the first sign-in, and "Try without signing in" keeps today's local ledger. See [architecture and limits](docs/MODULE-41-GOOGLE-ACCOUNTS.md) and the [owner's setup guide](docs/CAU-HINH-GOOGLE.md). Until the owner completes that setup, the app starts as a guest exactly as before.

The table below compares the guest workspace with the earlier password-based SQLite workspace, which remains available on PC.

## Choose your workspace

| | Browser workspace | Account workspace |
| --- | --- | --- |
| Source | IndexedDB in this origin and browser profile | SQLite under the current OS user's home directory |
| Sign-in | Not required | Local account; optional configured Google/email |
| Multiple browser profiles on one PC | Separate ledgers | Same account accesses its shared ledger |
| Internet | Not required once shell is cached | Not required for local account and SQLite, but loopback runtime must be running |
| Transfer | Encrypted JSON backup/restore | Verified initialization from browser or encrypted backup, explicit restore |
| Cloud | No automatic sync | Optional manual encrypted snapshot sync, not live-certified |
| Mobile | Static PWA and manual encrypted transfer | Desktop runtime only; mobile account auth pending |

Switch workspace explicitly from the app. Browser data does not become private to an account just because someone signs in. The two ledgers are separate until explicitly migrated. For an uninitialized account ledger, preview all twelve stores, save/reselect the encrypted safety file and confirm the copy; the original remains intact. A pre-existing account ledger requires the separate restore workflow, not silent merging.

## Features

- Income, expense, accounts and same-currency transfers; refunds and split allocations.
- Monthly budgets, loans/repayment, savings, goals and recurring schedules.
- In the Browser Workspace (including Google-account ledgers), open **Danh mục / Categories → Thêm toàn bộ danh mục / Apply complete preset**. Preview and add the missing entries from a Vietnamese 286-category preset (30 groups, 256 subcategories) in one transaction. Matching names and built-in IDs are reused, archived categories are not restored, and existing assignments/history remain unchanged. Apply on one synced device; the normal encrypted sync carries categories to the others. The legacy SQLite account workspace does not expose this preset.
- Currency-specific net worth and reporting; no implicit FX conversion.
- JSON backups, CSV/Excel exchange, audit history and integrity checks.
- Three-layer dashboard: overview, intelligence and awareness, with movable widgets and interactive charts.
- [MafiKO Mind](docs/HUONG-DAN-SU-DUNG.md): private check-ins, decision journal, values, resilience scenarios and reflection. Kept in its own optionally encrypted database; **not part of ledger backups**, so export it separately.
- Calm Mode, ten light/dark themes with automatic seasons and Tết, Vietnamese/English, offline PWA shell.
- Account-mode 37 allowlisted finance commands, revision protection and restore checkpoint; not full legacy feature parity.
- Local read-only reminders and consent-gated AI aggregate previews.
- Optional cloud: encrypted snapshots, explicit push/pull, common-base capture and conservative three-way merge.

The Browser Workspace remains the broadest feature set; some account-mode operations (arbitrary splits, individual trash recovery, full term edits and other legacy workflows) are limited. See the [scope matrix](docs/RELEASE-READINESS.md).

## Data, privacy and recovery

| Component | Format |
| --- | --- |
| IndexedDB | mafiko v11 |
| Finance SQLite | v4 |
| Identity SQLite | v1 |
| Mind journal | mafiko-mind v1, separate from the ledger |
| JSON backup | v9 |
| Protected backup | v1, AES-256-GCM / PBKDF2-SHA256 |
| CSV | v3/v4 |
| Excel | v2/v3 |

Local accounts can enable [Google Authenticator-compatible two-factor authentication](docs/MODULE-36A-LOCAL-TOTP.md) with one-time recovery codes. [Cloud account MFA](docs/MODULE-36B-CLOUD-TOTP.md) uses Supabase TOTP for desktop Google/email and mobile Google sign-in; the database MFA migration must be installed on the configured project before cloud use. [Cloud Authenticator device recovery](docs/MODULE-36C-CLOUD-MFA-RECOVERY.md) supports a verified backup authenticator and removal of a lost device using a fresh code from a different verified authenticator. [OAuth callback hardening](docs/MODULE-36D-OAUTH-COMPLETION.md) stages the desktop Google identity and completes only through a same-origin, single-use receipt; live provider setup remains a separate gate.

JSON is the complete backup; CSV/Excel are not. Local SQLite account ledgers support optional AES-256-GCM encryption at rest: open the shared ledger, expand Set up encryption, download and verify an independent encrypted backup, then set a separate vault passphrase. Each new login needs vault unlock. The signed-in mobile/cloud account workspace also supports an optional [device vault](docs/MODULE-34B-MOBILE-VAULT.md) for its IndexedDB ledger and checkpoint. The separate guest IndexedDB, identity metadata, existing copies and unencrypted exports are not covered. Protect your OS account, disk and backups. See [SQLite vault limitations](docs/MODULE-34A-SQLITE-VAULT.md). Local identity and finance files are outside the repository (`~/.mafiko/`); AI registration metadata is in `~/.mafiko-ai/`. Do not manually copy an open SQLite file. Keep encrypted export copies separately, with a strong passphrase stored safely. Password recovery for encrypted backups is not available.

MafiKO binds to loopback only. Do not expose the desktop server to the Internet or LAN. Existing origin `http://127.0.0.1:8000` is intentionally retained. The app does not perform bank transfers or automatically invest or post transactions. Audit history is not tamper-proof.

## Optional integrations

**Release protection:** the normal build minifies generated JavaScript, preserves finance/API fields, pins an exact public inventory and verifies bytes before serving. The mobile package includes a complete SHA-256 manifest and standalone verifier. See [Module 37](docs/MODULE-37-RELEASE-HARDENING.md). This is source hardening, not encryption or code signing.

**Mobile PWA:** `npm run package:mobile`, then `npm run preview:mobile`. Deploy only the generated static public directory on a dedicated HTTPS origin. No automatic deployment or hosted finance API. See [mobile guide](docs/MODULE-23-MOBILE.md).

**Supabase:** [configuration](docs/MODULE-27C-CLOUD-AUTH.md), [SQL migration](docs/MODULE-28C-POSTGRES-CLOUD.md), [session boundary](docs/MODULE-28D-CLOUD-ISOLATION.md), [manual sync](docs/MODULE-29C-MANUAL-SYNC.md), [conflict resolution](docs/MODULE-29D-CONFLICT-RESOLUTION.md). No project or billing configuration supplied. Cloud snapshots are limited to 4 MiB encrypted. No automatic background sync or automatic account linking. Live tests with synthetic accounts are required before real financial data.

**Anti-bot:** Optional desktop Cloudflare Turnstile with server-side validation and isolated widget; offline login stays unchanged when disabled. Optional separate Supabase email CAPTCHA requires provider setup. See [configuration and limits](docs/MODULE-35A-CAPTCHA.md).

**AI:** Manual preview/copy into ChatGPT is available without a separate API key. Experimental direct access uses the official account authorization prototype, opt-in only; permitted models, actual plan eligibility and quotas require live acceptance. No paid API fallback or automatic credit purchase. AI cannot execute finance commands. See [AI workspace](docs/MODULE-30-AI-WORKSPACE.md).

**Local reminders:** [rule engine](docs/MODULE-31-LOCAL-AUTOMATION.md) checks budgets, due dates, goals, recurring items and possible duplicates. Explicit refresh; no push or background jobs.

## Architecture

~~~text
frontend/            HTML, CSS, scripts, SVG assets, manifest
src/domain/          Money, finance rules, ledger, planning, calendar and Mind
src/application/     Commands and read models
src/infrastructure/  IndexedDB/cloud adapters
src/presentation/    UI, workspace and localization
src/storage/         Browser controllers, backup, migration and recovery
runtime/             Loopback API, account/AI sessions, SQLite
supabase/            Versioned SQL and database security tests
scripts/             Build, launcher checks, packaging, smoke tests
tests/               Unit and integration tests
docs/                Module records, roadmap and release checklist
~~~

## Verification

~~~bash
npm run check
npm run check:experience   # needs Chrome
npm run check:security
npm run check:captcha
npm run audit:deps
npm run package:mobile
npm run check:release-package
npm run check:source-secrets
npm run check:release-hardening
~~~

CI also runs account/SQLite, session, mocked OAuth/sync/AI, disposable PostgreSQL RLS and real Chromium smoke tests. Windows launcher clean/cached builds and local contracts are included in the release candidate gate. The screenshots and static mobile package are generated from synthetic fixtures. A green CI run does not prove safety on real data or external provider acceptance.

See [next generation architecture](docs/NEXT-GENERATION-ARCHITECTURE.md), [changelog](CHANGELOG.md), [release readiness](docs/RELEASE-READINESS.md), [current roadmap](docs/ROADMAP.md), [development history](docs/DEVELOPMENT-HISTORY.md) and [security notes](docs/MODULE-25-SECURITY.md). Historical module docs describe their own implementation stage, not the latest product status.

## Ownership

Maintained by **KolfLDA**. No mandatory new paid service for the local core. Optional cloud/AI/provider limits and CI usage can incur costs or require eligibility; no billing is enabled by the app. The npm package is private (not publishable); its existing ISC declaration is retained pending owner confirmation for public distribution. Third-party licenses remain applicable.

Report issues via [GitHub Issues](https://github.com/ducanhlv142/MafiKO/issues). Never attach real financial records, passwords, API keys or tokens. MafiKO is not a bank or professional financial adviser.

### Hosted test acceptance

[Module 38 — Cloudflare Free + Supabase/Google setup and hosted acceptance](docs/MODULE-38-HOSTED-ACCEPTANCE.md) provides the owner-controlled HTTPS deployment checklist, read-only `npm run check:provider` and anchored `npm run check:hosted` gate. Live provider public/SQL checks are separate from real Google sign-in, phone installation, CAPTCHA and authenticated sync acceptance. No deployment is performed by these verification commands.
