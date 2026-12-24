# Module 41 — Google accounts, one ledger per person

## Decision
Each Google account gets its own pair of browser databases, `mafiko-account-<id>` and `mafiko-mind-account-<id>`, with the same schema v11 as the guest ledger. Every existing page, calculation and test therefore works unchanged for accounts, on PC and phone. The alternative, extending the SQLite workspace to all features, would have needed a second implementation and could never run on a phone.

- `<id>` is a hash of provider and subject, never the email. The guest keeps the original names `mafiko` and `mafiko-mind`; they are never moved or deleted.
- The active account is fixed for the life of a page. When another tab switches account, open pages reload.
- `src/domain/account`, `src/application/account` (session, sync decisions), `src/infrastructure/indexeddb/account-vault.ts`, `src/presentation/account`, `src/presentation/welcome-page.ts`.

## Sign-in
Existing PKCE flow, now also allowed on the exact loopback address `127.0.0.1`. The page accepts Google's return only with the matching single-use state and verifier. Two-step verification is enforced for accounts that have it, including after a token refresh. The local server lets one static page, `/welcome.html`, be opened from another site; every other cross-site request is still refused.

Tokens used to live in memory only, which meant signing in on every page. They are now sealed with a non-extractable AES-GCM key held by this browser. This protects copied files, **not** a person who can use the same browser profile.

## Sync
The cloud holds one AES-256-GCM envelope per person (PBKDF2, 600,000 rounds), protected by row-level security and compare-and-swap, as in Module 28C. No database migration is needed.

1. Same content: nothing is written.
2. This device is empty: the cloud version is loaded. An empty ledger never replaces a filled one.
3. One side continues the other: that side wins.
4. Both changed different records: merged with the common base, saved here first, then uploaded.
5. The same record changed, or history does not match: **nothing is written**. The person chooses, and the other version is kept encrypted for download.

Uploads are read back and decrypted before they count. A local edit made during sync stops the write and sync starts again.

## Limits
- Live Google and Supabase sign-in has not been accepted; tests use a synthetic provider.
- A forgotten ledger passphrase cannot be recovered. Changing it is not available yet.
- MafiKO Mind is not synced.
- Signing out leaves the ledger on the device. Data at rest in the browser is not encrypted.
- Ledgers over 4 MiB when encrypted do not sync.
- The Android and iPhone packages (Module 40) do not have sign-in yet. The hosted HTTPS site does.
- Two-step verification can be set up only on an HTTPS copy, not on the PC address.
