# MafiKO

## Excel exchange v2

- Transactions and Transfers use the header `Số tiền (Excel v2)` in column 7. Amounts are exact decimal text in major currency units; IDs are retained. Accounts also uses exact decimal text for opening balances.
- Older workbooks with `Số tiền` in both sheets remain importable as numeric integer minor units (within the conservative 15-digit numeric-cell limit). Mixed or unknown headers are rejected.
- Financial reports use numeric cells when the minor-unit value fits the 15-digit precision budget; larger values are text to prevent rounding. Text amounts do not participate automatically in Excel SUM formulas.
- Import only adds Transactions and Transfers, requires existing referenced accounts/categories, and does not overwrite matching IDs with changed content. JSON backup remains the complete restore format.
- Database v7 and JSON backup v5 are unchanged. Additional currencies are not enabled by this checkpoint.


## JSON backup migration and restore

JSON backup v5 is independent of IndexedDB schema v7. Supported legacy backups migrate sequentially v1 → v2 (budgets) → v3 (loans/payments) → v4 (savings/movements) → v5 (categories). Existing amounts and IDs are unchanged. Missing required stores, unsupported versions and nonempty newer stores under an older declared version are rejected. Restore revalidates the complete migrated payload before starting a write transaction. The web preview records the current ledger snapshot, and restore compares all stores within the same write transaction to prevent overwriting changes made since preview. Export a separate JSON backup before replacing your ledger. No schema or backup version change in this checkpoint.


## Import identity and idempotency

CSV v3 and Excel rows with original IDs use exact identity scoped by record type. Equal ID and content are duplicates; equal ID and different content is a conflict that blocks the entire import. Legacy rows without IDs use category-aware occurrence matching: each existing matching record can suppress at most one incoming row. Identical rows in a new file are preserved; repeating the same complete file is a no-op after a fresh preview. Legacy matching is heuristic and cannot distinguish independently created identical records. Formula-escaped legacy notes may also be ambiguous. Mixed Excel files reserve existing records matched by stable IDs before legacy matching. Web CSV and Excel commits check the preview snapshot inside the write transaction; stale previews require re-selection. JSON backup v5 and database v7 are unchanged.


## Multi-currency activation (17A.8F)

The registry enables VND, JPY, USD, EUR, GBP, CNY, KRW, SGD, THB, AUD, CAD, CHF, HKD and KWD. All financial amounts remain safe integer minor units. Input uses a decimal point and rejects unsupported precision; reports and Excel convert per currency. Net worth is grouped by currency, never summed across currency codes. Transfers require matching currencies; no exchange rate or FX conversion is introduced. Existing VND/JPY records require no rescaling or database migration. JSON backup v5, IndexedDB v7, CSV v3 and Excel v2 remain unchanged; older application builds that only allow VND/JPY cannot restore backups containing newly enabled currencies. Savings UI and FX conversion are separate future work.


## Record metadata contract (17A.9A.1)

All nine persisted record types can carry optional UTC ISO timestamps `createdAt` and `updatedAt` (millisecond precision, trailing Z). They are independent of financial effective dates. When creation time is known, update time must also be known and not earlier. Legacy records may omit both, or have only a known update time. Backup validation rejects malformed or reversed timestamps; JSON round trips preserve known metadata. Existing record replacements retain stored metadata. No migration, DB version change, or backup version change is required. Automatic timestamp stamping is intentionally deferred to 17A.9A.2, when all write commands and regression fixtures will be upgraded together. Revision counters and audit history are separate work; timestamps are not concurrency tokens. CSV/Excel remain financial exchange formats, not complete metadata backups.


## Automatic record metadata and revisions (17A.9A.2 / 9B)

Every new interactive or CSV/Excel-inserted financial record is stamped at the persistence boundary with UTC `createdAt`, `updatedAt`, and revision 1. Updates retain original creation metadata, advance revision, and never move the update timestamp backward. Restored JSON records retain their original metadata; legacy creation dates stay unknown. Optimistic checks compare the complete record including revision independent of object property order. Import/restore previews compare record sets by ID. Callers must re-read persisted records before a subsequent update/delete. Revision detects ordinary ABA edits; full backup rollback and delete/recreate are not yet covered by a durable ledger generation token. Default seeded categories and savings records without write commands remain legacy-compatible.


## Architecture batch: 17A.9–11 (release candidate)

- IndexedDB schema v8 adds a separate `recordHistory` store (auto-increment sequence, unique UUID and record index). Existing v7 stores are untouched. JSON backup v6 includes the history store; v1–v5 migrate with empty history. **Export a v5 JSON backup before testing the v8 upgrade.** Older builds cannot read v6 backups or open an already upgraded v8 database.
- Every existing application write and CSV/Excel insert records a create/update/delete event in the same transaction. System-seeded categories, old records and JSON restore do not fabricate events. History contains full financial records, including deleted content; it remains local and is included in JSON backups. No audit log is transmitted externally.
- Deletion moves the previous value into the history sidecar and removes it from active financial queries. Recovery uses a fresh snapshot, latest delete event, reference validation and ledger checks. Stable CSV/Excel imports cannot silently resurrect deleted IDs. Legacy rows without IDs remain heuristic. Recovery applies to existing deletable record types; savings writes arrive with Module 17.
- Sync planning requires a common ancestor and flags competing changes, including delete-vs-update. This is a foundation, not a cloud synchronization service. Audit history is local, not tamper-proof; full restore can replace it. A durable cross-device ledger generation, retention/purge policy, and transport are future work.
- Language core supports Vietnamese/English with explicit or automatic preference, shared navigation, localized currency display, date and error adapters. Existing business-page strings and dynamic errors are still partly Vietnamese; full UI translation is not claimed. CSV/Excel labels are kept stable. Home, integrity and history screens use shared locale resources.
- Quality gate: `npm ci` and `npm run check`, including TypeScript, Vitest and production build. GitHub Actions runs these on push/PR. Run an isolated browser smoke test with a fresh profile, then test v7 upgrade and backup/restore using copies, not the only live ledger. Do not label the architecture release complete until CI and migration smoke tests pass.


### Release checklist for 17A

- [ ] `npm ci` on Node 22 with the repository lockfile.
- [ ] `npm run check` green (typecheck, Vitest, build).
- [ ] Export a real v5 backup with the old build; verify opening it in the new build on a separate browser origin/profile.
- [ ] Upgrade a copy of IndexedDB v7 to v8 and compare all nine active stores and currency totals.
- [ ] Create, edit, delete and recover a transaction; verify history and net worth; attempt stale and duplicate recovery.
- [ ] Reimport CSV v3 and Excel v2; ensure stable deleted IDs are blocked and original records are not duplicated.
- [ ] Export and restore v6 JSON including history; test a write failure and stale preview.
- [ ] Switch Vietnamese/English navigation and verify exact monetary values and calendar dates.

All checks above remain pending until observed results are available. Do not treat the presence of test files as a passing gate.


## Module 17 — Savings management

Open `savings.html` from the common navigation. Create flexible/fixed plans, record deposits, withdrawals, cash interest or capitalized interest, edit/delete with revision and full movement-history checks, and recover eligible deletions from History. Credit-card funding is rejected. Fixed plans require a full withdrawal; actual early-settlement interest must be entered by the user. Renewal settles a matured fixed plan and opens a linked successor in one transaction; recorded interest is never forecast-posted. The successor uses the same account receiving the withdrawal, same currency and amount. Existing terms cannot be changed after movements or renewal; name and note remain editable. A forward-only forecast uses current posted balance, Actual/365, monthly capitalization anchored to forecast start if selected, and no future cash flows. Fixed forecasts stop at maturity. Excel now includes Savings and Savings Movements reporting sheets; Excel import still only imports transactions/transfers. JSON v6 is the full backup. No DB or backup version bump. No new dependency.


## Module 18 — Financial Goals

Goals are a planning sidecar, never ledger positions. A goal tracks a manually reported nonnegative amount or the full positive balance of one same-currency non-credit-card account/savings plan. A source can be linked to one goal at a time. Completion is dynamic and can regress when the source balance falls. Delete/recover via History; revision guards and audit are atomic. DB v9 and JSON backup v7 add goals (v1–v6 migrate with empty goals). Export a v6 backup before upgrading. A linked savings plan cannot be deleted until its goal is removed or relinked. Goals are included in Excel reporting, not Excel import or the current sync planner. Manual tracking does not reserve or move money. No new dependencies.


## Module 19 — Recurring transactions

Use `recurring.html` to create daily, weekly, monthly or yearly income/expense schedules. Civil dates preserve the original day of month with month-end clamping. The earliest unresolved occurrence of each active schedule is displayed when due. Confirm to post at its scheduled date, or skip without posting. Both advance the cursor atomically with audit; pause keeps unresolved occurrences. Editing changes only unprocessed terms; anchor and frequency are immutable. Stable transaction IDs derive from schedule ID and occurrence date, with audit-based replay protection even after transaction deletion. Rules may be deleted/recovered independently of posted transactions. No background posting or OS notifications; due list is refreshed in the app. Debt principal payments and recurring transfers are not automated. DB v10 and JSON backup v8 add recurringRules; v1–v7 migrate with empty schedules. Export v7 backup before upgrade. Recurring Excel sheet is report-only; no new dependencies.


## Module 20 — Refund and split transactions

Use Adjustments to distribute one original transaction among unique categories (positive integer minor amounts totaling the original amount) or return it to a single category. The original transaction remains one cash movement; reports use allocated rows. Refunds reverse expense cash flow, not income, on the date money is actually received. Refunds must use the same account and an original expense category; multiple partial refunds cannot exceed the original category allocation. Negative monthly net expenses are possible when prior-month purchases are refunded. Generic editing/reclassification of adjusted records is blocked; delete linked refunds before editing/deleting the original. Delete/recover operations are audited; recovery validates dependencies. No cross-account/currency refunds or partial reversals of income. IndexedDB v11 is a compatibility barrier (no new store), JSON backup v9; older backup versions migrate without changing amounts. Export v8 backup before upgrading and close old tabs. Advanced ledgers export CSV v4 / Excel v3 with original IDs and exact minor-unit allocation JSON; ordinary ledgers keep CSV v3 / Excel v2. Reports reflect net expense; raw exchange columns retain positive original amounts and adjustment fields. No new dependency. Full JSON remains the authoritative backup.


## Module 21 — Dashboard and net worth

The home page now reads one atomic local snapshot. Choose currency, report month and 6/12-month trend. Current positions and deadlines are as of the local calendar date; monthly reports and budgets use the selected month, clipped to today. Historical book net worth is reconstructed from retained effective-date records, not immutable past statements. Net income/expenses include capitalized interest and signed expense refunds; transfers and loan/savings principal are excluded. No FX aggregation or synthetic credit score. Goal/deadline and recurring amounts are informational only and do not enter the ledger. The due list includes overdue and upcoming 30-day items, with only the earliest unresolved occurrence per rule and principal (not future interest) for loans. Financial indicators use net non-card account balances, savings balances, liability-to-asset ratio and net-result-to-income ratio (undefined if denominator is zero or nonpositive). No new dependency, database or exchange version change. Dashboard supports Vietnamese/English shell and text; user data and category names remain as stored. No write operation beyond the existing database-open migration.


## Module 22 — MafiKO Design System

The visual system uses deep teal, restrained semantic colors, responsive sidebar/header and native form controls. All twelve pages share CSS design tokens, table frames, buttons, forms, cards, progress indicators and native dialogs. Appearance preferences (Light/Dark/System) persist locally and update across tabs; system follows OS preference. Ctrl/Cmd+K searches page labels without accents, never transaction content. Quick transaction opens the existing transaction form, and mobile navigation is collapsible. Motion is CSS-only and honors reduced-motion. Dashboard adds a positive-asset allocation donut with accessible textual values. Existing controllers, IDs, validation, ledger and storage formats are retained. Shell and dashboard are Vietnamese/English; full translation of legacy business messages is intentionally not claimed. No new npm dependency or DB migration. CI uses a temporary Chrome profile and synthetic data to test all pages at desktop/mobile sizes, save an account/expense and verify dashboard, theme, search and responsive navigation. Screenshots are uploaded as CI artifacts, not real user data.


### Local startup (Windows/macOS/Linux)

Run `npm ci` when dependencies change, then `npm start`. The prestart script compiles TypeScript and only then launches the loopback server at http://127.0.0.1:8000. Stop any older Python server first. Use the same host and port as your previous session to retain access to your existing IndexedDB origin. `dist-web` is deliberately ignored by Git; a pull does not build the browser JS. If starting manually, run `npm run build` first. Never delete browser data to fix missing compiled files. A static navigation fallback and startup error notice now appear if the browser modules fail to load.


### Module 22.2 — Visual polish

Local original SVG brand mark, finance artwork and flag icons; no remote image dependencies. English uses the UK flag only as a language-selection convention. The accessible language dialog retains existing automatic/Vietnamese/English settings. Dashboard uses an illustrated net-worth card and a genuine historical line chart, with icon-supported metric and panel headings. Decorative artwork contains no fabricated financial data. Same-origin cross-document View Transitions enhance navigation on supported browsers; unsupported browsers retain regular page loads. Reduced-motion disables transitions. This is not an SPA router; controllers and browser history remain unchanged. Browser smoke tests cover flag/image loading, language switching, real link navigation and chart rendering. Manual visual approval is still required.
