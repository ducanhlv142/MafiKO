# Module 34B — Signed-in browser account vault

The optional device vault protects the account ledger and its existing rollback checkpoint in the mobile/cloud workspace (`mobile-cloud.html`). This also works when that workspace is opened in a desktop browser. It does **not** migrate the separate, offline guest database or desktop SQLite vault.

## Enable, unlock and lock

1. Sign in to the account workspace and initialize/read its ledger.
2. Export an encrypted backup using a strong backup passphrase (at least 12 characters). Save the file separately from this browser.
3. Reselect that actual file and enter its backup passphrase in the account ledger controls.
4. Expand **Device vault**, choose and repeat a separate strong vault passphrase (12–1024 characters). Select **Enable encryption**, review the confirmation and keep the backup. The app decrypts and checks the selected backup against the current ledger before changing anything.
5. Use **Unlock vault** with the vault passphrase after signing in again or opening a new tab. **Lock vault** clears the session key reference, displayed ledger and sync report. Sign-out, session expiry and leaving the page also clear the session. Each tab has an independent session; lock or close other tabs too.

The vault is opt-in; existing plaintext data stays unchanged unless the user runs the workflow. The local revision advances on migration; the finance contents and previous checkpoint contents are preserved. The cloud passphrase, local device vault passphrase and exported backup password are independent; the cloud protocol and Supabase settings do not change. Sync/merge needs an unlocked local vault and still requires the existing destination safety checks.

There is no passphrase reset, rotation or disable in this milestone. If the vault password is lost, recover from the independent encrypted backup in a separate account/workspace (keep the original data intact until verified). Older MafiKO builds cannot interpret the encrypted rows; update all tabs and devices accessing this browser database. Do not delete browser data to troubleshoot.

## Implementation and boundaries

- Native Web Crypto, PBKDF2-HMAC-SHA-256 (600,000 iterations, random 16-byte salt per vault), non-extractable AES-256-GCM key, fresh random 12-byte IV per encryption and 128-bit authentication tag.
- Authenticated additional data binds the encrypted payload to its owner (issuer and subject), revision, timestamp and vault format/salt. The revision digest covers the stored ciphertext. Stored rows contain no plaintext ledger payload, passphrase or session key.
- All crypto runs outside IndexedDB write transactions; migration verifies both existing records, then compare-and-swaps both rows in one transaction. A failed checkpoint write rolls back the current row as well. The encrypted result is read back and authenticated. An uncertain result must be re-read/unlocked before retrying.
- Edits and local sync replacements preserve ciphertext at rest, even across tabs. The previous encrypted record becomes the next checkpoint. Common cloud bases are already stored as remote encrypted envelopes.
- This mitigates passive offline disclosure of current account payloads when the vault is enabled and a strong passphrase is used. Owner IDs, timestamps, revisions, digests and sizes remain visible. Browser/OS backups, historical IndexedDB pages and other existing copies may still contain plaintext; no secure erasure is promised. It does not protect against malicious JS/extensions, an unlocked or compromised device, memory inspection, deletion or full database rollback/replacement. JavaScript strings and browser memory cannot be reliably zeroized. Use device encryption as well.
- The ordinary guest ledger remains plaintext in IndexedDB. It is intentionally not migrated by this module because its multi-store architecture requires separate design and migration testing.

References: [MDN AES-GCM](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams), [MDN PBKDF2](https://developer.mozilla.org/en-US/docs/Web/API/Pbkdf2Params), [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). These inform the design; this is not an independent security certification.

## Regression checks

`tests/integration/mobile-vault.test.ts` covers opt-in migration, storage and checkpoint inspection, fresh IVs, incorrect passphrase and lock, cross-owner/metadata/ciphertext tampering, stale writers, competing migrations, aborted authorization and transaction rollback on failed checkpoint storage. The Chromium smoke suite exercises real IndexedDB, an actual downloaded backup and reselected file, enable/lock/unlock and encrypted edits/merge using a mocked cloud provider. No real account data or provider credentials are used.
