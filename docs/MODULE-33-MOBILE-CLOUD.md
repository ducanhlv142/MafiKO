# Module 33 — Mobile identity and encrypted cross-device sync

Status: implementation candidate; automated and live acceptance tracked separately. Baseline: Module 32 merge 6605b8b19b48d412fbdeeddc73f159426c5a9b80. No provider provisioned or deployment authorized.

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

## 33.1 — Experimental mobile identity shell

The isolated page is /mobile-cloud.html. It is not a full account finance workspace yet. The default build has blank configuration and disables login. To build an opt-in package, set both MAFIKO_MOBILE_SUPABASE_URL (canonical project URL) and MAFIKO_MOBILE_SUPABASE_PUBLISHABLE_KEY (publishable key only) in the build process, then run npm run package:mobile and npm run check:release-package. These public values become part of the hashed static shell; do not edit the generated package after building. The packager derives its CSP from that same configuration and permits only the exact project origin in addition to self. Desktop loopback CSP remains unchanged. Local HTTP preview intentionally cannot sign in.

Configure the dedicated HTTPS origin's exact /mobile-cloud.html callback and a narrowly scoped state query pattern in Supabase, using its redirect_to allowlist rules; confirm the actual redirect preserves the correlation parameter during live testing. Do not use a broad wildcard origin or disclose a secret key. The access token is memory-only; leaving/reloading the page locks the session, and the guest ledger is independent. The service worker caches only hashed public shell assets, never cross-origin provider responses; callback navigation uses the canonical shell cache key, not the query string. Hosting infrastructure can still see callback request URLs, so use a trusted origin and avoid logging query strings. No provider project, deployment, real login or data migration has been performed. CI verification of the integrated package and actual mobile browser acceptance remain required.

## 33.2 — Account-bound local snapshot workspace

The mobile account page uses a separate IndexedDB database (mafiko-mobile-accounts), with rows keyed by verified issuer and subject, revision/digest CAS, and a previous snapshot checkpoint. The UI allows explicit first initialization from a protected backup, read-only record counts, and encrypted export with password confirmation. Initialization requires a current verified session and user confirmation; it refuses replacement of any initialized ledger and checks exact record equivalence on readback. Export verifies decrypted round-trip equivalence. No guest access, automatic transfer, edit commands, or cloud sync. The repository supports replacement internally but the UI deliberately does not expose it until backup/restore and conflict handling are implemented. Logout, expiry, and page leave clear visible account data and cancel in-flight authorization; a committed write cannot be undone by abort. Data remains plaintext in local IndexedDB; protected exports are encrypted. Live browser/phone acceptance is still required.

## 33.3–33.6 — Manual cross-device workflow

The mobile workspace uses the same encrypted envelope and PostgreSQL CAS RPC as PC. Reads filter by the authenticated subject and reject mismatched owner metadata. The cloud passphrase never leaves the browser. Each apply reads fresh local and remote revisions, compares records, requires explicit direction and consent, and verifies the decrypted destination backup if the destination exists. Both versions are checked again before writing; the destination CAS prevents concurrent replacement. A successful response must be followed by exact readback. No retry on ambiguous failure. Divergent ledgers are not automatically merged: retain both encrypted backups, choose a direction explicitly, or perform the existing desktop three-way merge with a verified base and then pull the resulting cloud snapshot. No background sync. A change on the source after comparison may require a new sync; no distributed transaction.

The account panel supports the existing shared command engine for ordinary finance and supported advanced commands, with mobile-specific labels and explicit read-before-edit CAS. Legacy guest pages remain independent. After sync, read the account ledger again before editing. Local data and checkpoint are plaintext at rest. Token and passphrases are memory-only; refresh/page exit requires reauthentication. Guest offline behavior is unchanged; authenticated account work is locked after session expiry. Real OAuth redirect, iOS/Android installed-app behavior, live provider data and hosting remain external acceptance gates. The default package is cloud-disabled. No service fees or new dependencies introduced.

## 33.7 — Quality and session hardening

The account and sync panels share one in-page operation lease; the existing CAS
still handles other tabs/devices. A pull invalidates the visible local snapshot
even when the result is uncertain. The first successful initialization renders
the editors immediately. Navigating away during setup or verification must not
restore a stale session. The browser smoke treats the standalone account page
separately from the guest shell and exercises its mounted editors against a
synthetic authenticated identity; production HTTP remains locked. These checks
do not substitute for configured HTTPS OAuth or real-device acceptance.

## 33.8 — Mobile common base and explicit three-way merge

On the mobile account page, compare the two ledgers and use **Save common
base when equal** only after the local and cloud records match exactly. This
stores the verified remote ciphertext, digest, revision and timestamp in the
owner-scoped IndexedDB `sync-bases` store, not the password or decoded backup.
The v2 database migration retains the v1 ledger and checkpoint stores. The
base write rechecks the compared local revision transactionally; the app also
re-reads both sources before it writes and verifies the saved encrypted record.

After changes on both devices, Compare reports whether the existing audited
record histories can be merged against that base. Independent changes are
combined; concurrent edits to the same record, duplicate-like cash flows,
rewound/unaudited histories, invalid finance invariants, missing bases and
wrong passwords block the merge. A merge preview is not an authorization to
write: choose Merge locally, download and reselect a protected mobile
destination backup, review the result again and confirm. The application
re-reads both versions, re-decrypts the base, recomputes the merge, verifies
the destination backup and performs a local CAS write plus exact readback.
The cloud is not changed by merge; compare and explicitly push with a
verified cloud backup, then save a new common base when both ledgers match.
Existing manual push/pull remains supported. This is not real-time or
background synchronization and there is no distributed transaction.

The private HTTPS preview initially uses the default cloud-disabled PWA
package. Live provider setup and actual Android/iOS testing remain gates.
The Google/Supabase project needs the exact dedicated HTTPS callback allowed
and the existing SQL migration; do not place OAuth client secrets or
service-role keys in the PWA. Public project URL and publishable key only.

## 33.9 — Provider database acceptance

An empty owner-controlled test project was provisioned at the quoted $0/month
cost. The encrypted-ledger migration and private write-RPC hardening migration
were applied. The public RPC remains an invoker wrapper with the same REST
signature; the authenticated owner-checking definer is in `mafiko_private`
(not an exposed API schema). `anon` has no table-read or RPC access and
`authenticated` has no direct write grants. The Security Advisor returned
no findings. The `supabase/tests/hosted-empty-project-probe.sql` synthetic
owner isolation, stale CAS, plaintext rejection, direct-write and anonymous
checks passed inside a rolled-back subtransaction, followed by a zero-row
check of both `auth.users` and `mafiko_ledgers`. Do not run this probe on a
project containing real users. CI also applies all migrations in order.

Hosted MCP application records server-generated migration version timestamps;
check `list_migrations` by name and content before running a CLI migration push,
and reconcile migration history deliberately rather than applying a duplicate.
The provider endpoint and publishable key were retrieved, but the default
package remains cloud-disabled pending Google OAuth provider configuration,
exact redirect verification, and real user/device acceptance. No real ledger
or authentication secrets are in the repository or hosted preview.
