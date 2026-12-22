# Module 36A — Local account MFA with Google Authenticator

## User workflow

1. Sign in with the local MafiKO username and password on the desktop runtime.
2. Expand **Account security → Two-factor authentication (Google Authenticator)**, enter the current password and choose **Set up Authenticator**.
3. In Google Authenticator (or any compatible RFC 6238 app), choose **+ → Enter a setup key**, use a descriptive account name such as MafiKO, choose **Time based**, and enter the displayed 32-character Base32 secret. This release uses manual key entry rather than a QR image, so no secret is sent to an external QR service.
4. Enter the six-digit code to activate. The setup expires after five minutes or five failed verification attempts. The app invalidates old sessions and rotates the current cookie/CSRF. The confirmation code has already been used: wait for a fresh code before the next login.
5. Save all ten independent single-use recovery codes in a secure place separate from the account password; the app displays them once, and clears them on navigation, dismissal or hiding the page. If the response is lost, codes cannot be retrieved. While an authenticator is still available, disable/re-enable MFA to issue a new set.
6. Future logins require the password AND a current authenticator code OR one unused recovery code. With CAPTCHA configured, CAPTCHA is still mandatory for each login request. Keep the phone and computer clocks synchronized.
7. To change the password or disable MFA, enter the current password and a fresh authenticator/recovery code. Disabling deletes all recovery codes, invalidates sessions and requires a new login. Password rotation atomically re-encrypts the existing seed and invalidates sessions; it does not reset the authenticator entry.

If the phone is lost, use one recovery code to sign in and another to disable/re-enroll. If both authenticator and all recovery codes are lost, there is no automatic password-only reset. Keep the original identity database and verified independent finance backup intact.

## Security design

- RFC 6238 / RFC 4226 HMAC-SHA1, random 160-bit secret, six digits, 30-second steps, at most one adjacent step on either side. The successful counter is persisted and compared in the same SQLite transaction as the authentication checks; a used or older counter cannot authenticate again after restart or in another concurrent connection.
- Ten random 128-bit recovery codes; only owner-bound SHA-256 digests are stored. Consumed atomically. Recovery and factor changes are bound to the verified account and current credential/security stamp.
- TOTP seed is encrypted with AES-256-GCM, owner-bound AAD, random salt and IV, and a separate domain-separated scrypt derivation from the user's password. Password hashes and seed encryption keys have independent salts. Password change rewraps the seed atomically. The seed and recovery codes are never returned by account status, stored in browser storage, or sent to an outside provider.
- Enrollment is session-bound, uses a separate random enrollment ID, expires after five minutes, limits code attempts to five, and is invalidated by cancellation, replacement, sign-out or session expiry. Current password and valid CSRF are required to start; correct code is required to activate. Existing global authentication rate/concurrency limits also cover setup, login and factor changes. Server returns no authenticated cookie or CSRF to a password-only login for an enrolled account.
- Account registry upgrades SQLite schema v1 to v2 atomically, preserving UUIDs, password hashes and finance data. Persistent security stamps invalidate sessions even if another runtime using the same database changes MFA. Older builds do not open v2; no schema downgrade is provided.

## Scope and limitations

Opt-in for **local PC accounts** only. Google OAuth and email OTP through Supabase, and the hosted/mobile cloud workspace, are separate provider-managed identities; Module 36B needs native Supabase Auth MFA enrollment/challenge/verification and database enforcement, not this local secret. No Supabase settings, billing or live accounts are changed. Signing out does not lock the independent guest ledger. TOTP is not phishing-resistant. It does not protect against a compromised local OS, malicious JS/extensions, a fully compromised password plus identity database, database rollback or plaintext stolen from an unlocked session. OS disk encryption and the finance vault are independent controls. No actual phone or Google Authenticator app was used by automated tests; compatibility is based on standard test vectors and the manual setup flow.

References: [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html), [OWASP MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html), [Supabase native TOTP MFA](https://supabase.com/docs/guides/auth/auth-mfa/totp).

## Test gate

`npm run check:mfa` runs published RFC SHA-1 test vectors, legacy schema migration, real SQLite/HTTP and mocked CAPTCHA; verifies password-only denial, no partial session, foreign owner/CSRF failure, encrypted seed, single-use codes, cross-process session invalidation, restart replay, password rewrap, disable and enrollment expiration/cancel/attempt cap. The Chromium smoke suite exercises the actual UI with synthetic credentials, including one-time recovery display and clearing. CI runs both Node 22 and 24 on Linux and Windows installed-runtime jobs.
