# Module 36C — Backup authenticator and lost-device recovery

Desktop (Google/email) and mobile (Google) use the stable Supabase native TOTP API from Module 36B. Cloud account recovery uses an independent second authenticator rather than a new MafiKO bypass credential. Supabase documents multiple factors; the new provider recovery-code API is experimental and not used by this module.

## Before losing your phone
1. Sign in with Google/email and finish Authenticator verification.
2. In cloud authenticator settings, give the new authenticator a distinctive name (e.g. Backup phone). Select a currently verified authenticator and enter a **fresh** six-digit code. Wait for the next code if it was just used.
3. Choose Add backup authenticator, enter its unique setup key into a physically independent trusted authenticator, then enter that authenticator's code within five minutes. Do not share or send the setup key to anyone. The key is displayed only during setup, and no code or token is saved in finance backups or browser storage.
4. Sign out and test sign-in with the backup; retain at least one independent working authenticator at all times.

## If your normal phone is lost
1. Sign in via Google/email as usual and select the backup authenticator in the challenge.
2. Select the **working** authenticator for proof and a **different** lost authenticator to remove. Enter a fresh code from the working authenticator.
3. Confirm the specific lost device and global provider sign-out. MafiKO re-reads verified factors after the new challenge, refuses to remove the last or proof authenticator, and then asks Supabase to remove the selected factor and revoke refresh sessions.
4. Sign in again with the remaining device and enroll a new backup. If removal or revocation cannot be confirmed, the app closes local sessions and reports the uncertain outcome; do not assume the remote operation succeeded. Sign in again and refresh the list.

If all authenticators are lost, MafiKO cannot bypass MFA by email or a local recovery code. Contact the project administrator and complete an appropriate independent identity-proofing process; no automated administrator bypass/reset is included. Device-vault or backup encryption passphrases are separate and cannot be recovered by this process.

## Security and operational boundaries

- Additional enrollment requires a provider-verified AAL2 session and a new verified TOTP challenge for an existing factor. The new provider bearer is kept only in memory (desktop server or mobile document); desktop rotates its cookie and CSRF token when the bearer changes. AAL1 pending login cannot manage factors.
- Factor names and IDs displayed to the user are metadata from authenticated provider responses. Names are limited to 48 characters. Only verified TOTP factors are eligible for proof and app removal. The provider limit of 10 total factors includes pending factors.
- Setup expires after five minutes; only the associated, unverified factor may be cancelled. A cancelled or lost connection during enrollment can leave an unverified provider-side factor, which a project administrator can inspect and clean up.
- Desktop serializes factor management for the same owner on a given local server; mobile serializes it within the active document. The verified-factor recheck immediately before deletion reduces stale-state errors, but the provider's separate verification and delete requests are not a cross-device atomic lock. Direct Supabase APIs or administrators can have different removal capabilities. Avoid simultaneous device management across independent clients.
- Removed authenticator secrets are no longer usable by the provider. Global sign-out revokes provider refresh sessions, but already issued access JWTs may remain valid until expiration. MafiKO does not guarantee immediate remote JWT invalidation. Desktop also closes all local account sessions for that owner; the mobile document clears credentials and locks its workspace.
- The existing opt-in AAL2 database RLS and CAS write guard from Module 36B are unchanged. No new database migration, paid feature, third-party API key, or service-role credential is required.

## Verification
- `npm run check:cloud-auth` exercises a real loopback HTTP API and a deterministic mock provider: pending AAL1 denial, independent setup and cancellation, CSRF, fresh proof, session rotation, backup sign-in, stale factor list, last-factor and same-factor refusal, same-owner locking, global sign-out, and uncertain network outcomes.
- `tests/unit/mobile-cloud-recovery.test.ts` checks equivalent mobile transport/controller flows without storing access tokens, plus mismatched subject and partial failure.
- Real Chromium CI exercises desktop enrollment, backup login and lost-device removal. All provider calls are synthetic in automated tests. Genuine hosted Google OAuth, physical authenticators, and HTTPS mobile PWA acceptance remain separate live checks.

Provider references:
- https://supabase.com/docs/guides/auth/auth-mfa/totp
- https://supabase.com/docs/reference/javascript/auth-mfa
- https://supabase.com/docs/reference/javascript/auth-mfa-unenroll
- https://supabase.com/docs/guides/auth/signout
