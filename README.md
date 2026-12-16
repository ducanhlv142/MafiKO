<div align="center">
  <img src="assets/mafiko-mark.svg" width="88" alt="MafiKO logo">
  <h1>MafiKO</h1>
  <p><strong>Your money. Your data. Your decisions.</strong></p>
  <p>Local-first personal finance workspace for everyday money management.</p>
  <p><a href="https://github.com/ducanhlv142/MafiKO/actions/workflows/quality.yml"><img src="https://github.com/ducanhlv142/MafiKO/actions/workflows/quality.yml/badge.svg?branch=main" alt="Quality gate"></a> · TypeScript · IndexedDB · Windows-first</p>
  <img src="assets/finance-orbit.svg" width="380" alt="MafiKO finance illustration">
</div>

## About

MafiKO is a personal, non-commercial project by KolfLDA. It brings accounts, income, spending, debt, savings and financial plans into one workspace. Its purpose is to make financial decisions easier without giving up ownership of personal data.

**Project status:** V1 in active development. Core financial workflows and responsive web UI are implemented; final visual acceptance, mobile installation, offline packaging and AI integration are not complete. The package version is not a declaration of release readiness.

## Getting started

### Windows — one click

1. Install [Node.js 22 LTS](https://nodejs.org/) (Node 22 or a compatible newer version with npm).
2. Clone or download this repository and extract it to a writable local folder.
3. Double-click **Start-MafiKO.bat** in the project root.

The launcher checks dependencies, installs them when necessary using the lockfile, compiles the web application and starts the local server. Your default browser opens only after the server is listening at **http://127.0.0.1:8000**. No Python server is required. Keep the launcher window open while using MafiKO; close it or press Ctrl+C to stop the server. The first dependency installation requires internet access. Later launches can work offline if the lockfile and installed dependencies match.

If port 8000 is occupied, stop the previous server and relaunch. The launcher deliberately keeps the same browser origin so that existing IndexedDB data remain accessible in the same browser profile.

### Developer setup

~~~bash
git clone https://github.com/ducanhlv142/MafiKO.git
cd MafiKO
npm ci
npm run check
npm start
~~~

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). On Windows, use the launcher for automatic browser opening. The compiled dist-web directory is not tracked by Git; pulling source changes does not compile them.

To update a clean working tree, use git pull --ff-only origin main and relaunch. Export a JSON backup before updating or restoring data.

## Features

| Workspace | Capabilities |
| --- | --- |
| Dashboard | Net worth, assets and liabilities, 6/12-month trends, category spending, deadlines and financial indicators |
| Accounts | Cash, bank, e-wallet and credit-card balances |
| Transactions | Income, expenses, same-currency transfers, category management |
| Adjustments | Partial/full expense refunds, split allocations and original-record links |
| Planning | Monthly budgets, financial goals and recurring income/expense schedules |
| Debt and savings | Borrowing/lending, principal and interest, flexible/fixed savings, renewals and forecasts |
| Data management | JSON backup/restore, CSV/Excel exchange, integrity checks, audit history and eligible record recovery |
| Experience | Responsive navigation, dark/light/system theme, Vietnamese/English shell, flag selector, page transitions and keyboard search |

The UI currently has 12 pages. All eleven business screens use the shared task-oriented workspace layout. Static labels, forms, dynamic financial summaries, common actions and known import diagnostics support Vietnamese and English. User-authored text, unknown technical errors and interchange headers retain their original content. The dashboard avoids audit-history cloning, transaction search reuses normalized row text, and static assets are revalidated. See [Module 22 quality gate](docs/MODULE-22-ACCEPTANCE.md) for tests and performance evidence; visual acceptance remains pending.

## Engineering principles

- **Local-first:** Financial records live in IndexedDB in the browser profile; the local HTTP server serves app assets and does not store the ledger on a remote service.
- **Financial accuracy:** Safe integer minor units, explicit currency precision and a unified ledger projection. Reports do not add amounts from different currencies without conversion.
- **Data integrity:** Transactional writes, validation, revisions, duplicate detection and local history. Deleted data may remain in history and backups; the audit trail is not tamper-proof.
- **No mandatory cloud:** The core must remain usable without an account, subscription, external AI provider or paid hosting.
- **User control:** Future AI features require explicit data-sharing permission and validated, user-confirmed actions. AI never replaces the deterministic financial engine.

## Technology

| Layer | Implementation |
| --- | --- |
| UI | HTML, CSS, TypeScript, local SVG assets |
| Domain | TypeScript financial rules and ledger |
| Persistence | IndexedDB, repository adapters |
| Import/export | JSON, CSV, ExcelJS |
| Local runtime | Node.js HTTP server |
| Verification | TypeScript, Vitest, fake-indexeddb, Chrome smoke tests, GitHub Actions |

~~~text
MafiKO/
  assets/                     Local brand artwork and icons
  docs/                       Roadmap and engineering history
  src/
    domain/                   Financial rules, money and ledger
    application/              Commands, services and read models
    infrastructure/           Persistence adapters
    presentation/             Shared UI and localization
    storage/                  Browser controllers and data exchange
  tests/                      Unit and integration tests
  scripts/                    Local server and browser checks
  *.html                      Application pages
  Start-MafiKO.bat            Windows launcher
~~~

## Data compatibility

| Component | Current format |
| --- | --- |
| IndexedDB | v11 |
| JSON backup | v9; sequential migration from supported earlier versions |
| CSV | v3 / v4 |
| Excel | v2 / v3 |
| Currencies | VND, JPY, USD, EUR, GBP, CNY, KRW, SGD, THB, AUD, CAD, CHF, HKD, KWD |

JSON is the complete backup format. CSV and Excel exchange transactions/transfers and provide reports; they are not a full replacement for JSON backup. Same-currency transfers only. Historical net worth is reconstructed from retained records, not immutable past statements.

**Important:** The browser profile, protocol, host and port identify the local storage origin. Opening localhost instead of 127.0.0.1, changing ports or changing browsers may show an empty ledger. Do not clear site data to fix a startup problem. Backups contain sensitive financial information and must be kept private.

## Roadmap

V1 targets a fully usable personal finance application with **no mandatory additional service charges**. The planned ChatGPT integration is optional and subject to eligibility and the user's existing plan allowance. No paid API fallback.

| Stage | Scope | Status |
| --- | --- | --- |
| 1–21 + 17A | Financial core, architecture, dashboard | Implemented |
| 22 | Visual design, interaction and final UI acceptance | In progress |
| V1 | Local launcher, security, offline/PWA, mobile-compatible delivery, optional account-based AI | Planned / launcher implemented |
| V2 | Hosted backend, remote authentication, cloud sync, store distribution, metered services | Deferred |

Read the [cost-aware roadmap](docs/ROADMAP.md) for module-level decisions and [development history](docs/DEVELOPMENT-HISTORY.md) for previous technical checkpoints. Historical version references are retained for migration context, not current requirements.

## Quality and development

~~~bash
npm run typecheck
npm test
npm run build
npm run check
~~~

GitHub Actions runs the full quality gate and real Chrome smoke tests with synthetic records. Test screenshots are available in the workflow artifacts. A green CI run does not substitute for manual UI acceptance or verification on a user's existing data.

Report issues in [GitHub Issues](https://github.com/ducanhlv142/MafiKO/issues). Never attach personal financial backups, credentials or authentication tokens.

## Limitations and project ownership

MafiKO is a personal development project, not a bank, payment service or professional financial adviser. It does not execute bank transfers, automatically invest funds or provide guaranteed forecasts. Cloud sync, native store releases and AI features are not currently available.

Developed and maintained by **KolfLDA**. The repository package currently declares ISC; distribution/licensing terms should be confirmed by the owner before publishing or relicensing. Third-party components retain their respective licenses.


### Local security and backup protection
Use Accounts → Encrypted backup to save a password-protected copy of the ledger. Keep the password separately; it cannot be recovered. Plain JSON/CSV/Excel exports remain sensitive. Existing local database is not encrypted by the app. See [Module 25 security and threat model](docs/MODULE-25-SECURITY.md) for limits, dependency triage and the security gate.

### Offline app (PWA)
After the local server prepares the complete app shell, reopen the same origin and optionally install MafiKO from the browser menu. All financial records stay local; no cloud sync. Save work and close all app windows before switching to an update. See [Offline & PWA guide](docs/MODULE-24-OFFLINE.md) for repair and limits.

### Mobile PWA package
Run `npm run package:mobile` to generate a verified static-only mobile app package in `dist/mobile-deploy/`. The separate preview command is `npm run preview:mobile`. For a phone, publish only the static shell to a dedicated HTTPS origin and install from the browser. No desktop server exposure, hosted financial database or auto-sync. See [Module 23 mobile installation and transfer guide](docs/MODULE-23-MOBILE.md).

### Local backend (Module 26)
The Overview panel can check the versioned loopback API and provider readiness. The ledger stays in IndexedDB, and ChatGPT/local rules are disabled until their own modules. The mobile package has no API. See [local backend contract](docs/MODULE-26-LOCAL-BACKEND.md).

### Local sessions (Module 27)
Overview can start, verify and end a short-lived diagnostics-only backend session. Finance remains account-free; this is not identity sign-in or a database lock. See [local session security](docs/MODULE-27-SESSION.md).

### Local database lifecycle (Module 28)
The existing mafiko IndexedDB v11 and backup v9 remain unchanged. Integrity includes physical schema checks and storage estimates. Blocked/newer/mismatched databases fail safely without deleting data. See [database lifecycle](docs/MODULE-28-DATABASE.md).

### Manual device transfer (Module 29)
Compare all 12 stores and currency totals before replacing a ledger. A nonempty, different target requires an encrypted safety copy and verification of the saved file. No automatic merge or sync. See [data portability](docs/MODULE-29-PORTABILITY.md).

### Frontend source layout
HTML lives in `frontend/pages/`, CSS in `frontend/styles/`, browser bootstrap scripts in `frontend/scripts/`, artwork in `frontend/assets/`, and the manifest in `frontend/`. Public URLs remain unchanged through `scripts/frontend-layout.mjs`; do not open source HTML directly from disk. `Start-MafiKO.bat`, desktop IndexedDB origin, PWA scope and mobile package URLs are unchanged.

### MafiKO AI (experimental)
Dashboard offers a consent-gated, aggregate-only manual ChatGPT handoff. `npm run ai:probe` is an optional local interactive proof of the official ChatGPT plan authorization contract; it sends one synthetic request only after consent. Direct in-app inference is not yet enabled. See [Module 30](docs/MODULE-30-AI.md).

### MafiKO local account foundation
Use the dashboard account panel to create or sign in to a local identity. Accounts persist in a separate SQLite registry outside the repository; the finance ledger is still browser-specific and is not yet protected by account login. Google/email and cloud sync are planned, not enabled. See [Module 27B](docs/MODULE-27B-ACCOUNTS.md).

### Optional Google and email sign-in
Module 27C adds a configurable Supabase Auth PC prototype. Cloud identities do not yet own the finance ledger. See [setup and limitations](docs/MODULE-27C-CLOUD-AUTH.md). No cloud project or live test is included.

### Account security (Module 27D)
Manage sessions and change a local password from the Dashboard account panel. Password changes revoke all local sessions for that identity. Account ownership is not yet bound to the browser ledger. See [account security](docs/MODULE-27D-ACCOUNT-SECURITY.md).

### Shared PC ledger (Module 28B)
The account panel offers a one-time read-only SQLite snapshot shared across browsers on the same PC. Legacy finance pages remain browser-local; no automatic sync or overwrite. See [SQLite finance foundation](docs/MODULE-28B-SQLITE-FINANCE.md).

### Editable shared ledger (Module 28B.2)
The shared account panel now supports basic account and ordinary transaction commands with server-side audit and revision protection. Existing browser-local pages remain separate; see [scope](docs/MODULE-28B2-SQLITE-COMMANDS.md).

### Account-bound workspace (Module 28B.3)
Switch explicitly between the browser ledger and account-bound SQLite. All 12 existing routes in account mode use the shared snapshot, with basic account/transaction editing and encrypted backup. Other operations are read-only pending parity. See [workspace scope](docs/MODULE-28B3-UNIFIED-WORKSPACE.md).

### Advanced shared finance operations (Module 28B.4)
Account-mode forms support transfers, budgets, loan payments, savings movements, manual goals, recurring occurrences and categories. See [scope and limits](docs/MODULE-28B4-ADVANCED-FINANCE.md).

### Shared finance recovery (Module 28B.5)
Additional finance commands and encrypted restore preview for initialized account ledgers, with an atomic previous-restore checkpoint. See [scope and recovery limits](docs/MODULE-28B5-RECOVERY.md).

### Encrypted cloud storage foundation (Module 28C)
Versioned Supabase/PostgreSQL migration, owner-scoped encrypted snapshot transport and PostgreSQL security CI. Not deployed or connected to the UI. See [scope and setup](docs/MODULE-28C-POSTGRES-CLOUD.md).

### Session-bound cloud access (Module 28D)
A cloud account can explicitly probe storage metadata using its own in-memory provider token. No ledger sync or automatic linking. See [security boundaries](docs/MODULE-28D-CLOUD-ISOLATION.md).

### Verified migration (Module 29B)
Initialize a shared account ledger with a verified encrypted safety backup and exact twelve-store reconciliation, or an existing encrypted source file. Original data remains intact. See [migration limits](docs/MODULE-29B-VERIFIED-MIGRATION.md).

### Manual cloud sync (Module 29C)
Compare account-bound PC and cloud snapshots, verify an encrypted destination backup, explicitly push or pull, and reconcile readback. Requires configured Supabase and verified Google/email account. No background sync or automatic merge. See [scope](docs/MODULE-29C-MANUAL-SYNC.md).

### Conservative conflict resolution (Module 29D)
Save a verified common base and preview audited three-way merge of independent changes. Conflicts block merging; apply to PC first, then compare before any manual cloud upload. See [scope](docs/MODULE-29D-CONFLICT-RESOLUTION.md).

### Workspace-aware assistant (Module 30)
Read-only finance aggregates from the chosen workspace with month selection, explicit sharing and revision-verified account-mode direct requests. See [scope and limits](docs/MODULE-30-AI-WORKSPACE.md).

### Local financial reminders (Module 31)
Read-only deterministic alerts for budget, loan, savings, goals, recurring occurrences, probable duplicates and integrity. Same-workspace links and temporary tab snooze. See [scope](docs/MODULE-31-LOCAL-AUTOMATION.md).
