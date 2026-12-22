# Module 36B — Provider-managed cloud TOTP

Cloud accounts can optionally enroll a time-based authenticator (Google Authenticator or compatible app). Desktop accepts Google and email OTP; the mobile cloud PWA currently accepts Google only. Existing local accounts keep their separate Module 36A TOTP and recovery-code implementation.

## Setup
1. Configure the same Supabase project on PC and mobile, including the allowed Google redirect URLs, and enable TOTP enrollment and verification in Supabase Auth settings. No service-role key belongs in the app.
2. Apply `20261222060000_mafiko_cloud_mfa.sql` **after** the two previous ledger migrations. Update every MafiKO client before enrollment; older clients cannot complete the second factor. The migration is additive and keeps existing users without a verified factor eligible at AAL1.
3. Sign in, open the cloud Authenticator setup, and copy the provided Base32 setup key into the authenticator app (choose time-based). Enter its six-digit code within five minutes. The verified factor is managed by Supabase. Confirm the key is backed up safely before enabling. The setup key is intentionally not cached by MafiKO and is hidden on tab visibility change.
4. On subsequent sign-ins, select a verified authenticator and enter its current code. Pending desktop sessions expire within five minutes and cannot authorize account APIs; mobile sessions remain unauthorized until a validated AAL2 response. Local guest ledgers remain independent.

## Security boundary
- The configured provider verifies each bearer via authenticated `/user` before MafiKO reads its JWT AAL claim; the new credential must match the expected issuer and subject and contain the confirmed verified factor and AAL2. The desktop exchanges tokens on the loopback backend; the mobile cloud page keeps them only in memory. No refresh token, authenticator seed or secret goes into account backups, browser storage or the Git repository.
- The cloud finance DB has a restrictive SELECT policy and a guard inside the private SECURITY DEFINER CAS function. An enrolled user at AAL1 (including missing AAL claim) cannot read or mutate cloud ledger rows, even outside the UI. The user ID remains bound to Auth. Unverified factors do not trigger the restriction.
- PC and Mobile check the provider again before accessing account financial operations. A newly verified factor on another device makes an old AAL1 credential ineligible. This means cloud account finance operations require a reachable provider; the independent local guest workspace remains available offline.
- Desktop enrollment success invalidates MafiKO sessions for that owner; login confirmation rotates only the pending session. Provider session behavior is governed by Supabase. Mobile signs out on leaving/reloading the page.
- A factor can be cancelled before verification. This release intentionally does not implement cloud factor removal, cloud recovery codes, SMS or WebAuthn. Keep a secure authenticator backup and contact the project administrator for cloud account recovery or factor removal. The ten local recovery codes are not valid for cloud authentication. An interrupted enrollment may leave an unverified provider factor; a provider administrator can clean it up.
- This is not a guarantee against someone with access to an unlocked device, the browser developer tools on that device, or stolen active AAL2 credentials. Use the independent device vault for at-rest encryption. Cloud ledger payloads remain separately encrypted.

## Verification
`npm run check`, `npm run check:cloud-auth`, `npm run check:cloud-sync`, `npm run check:accounts`; real Chromium UI and real disposable PostgreSQL are covered by GitHub Actions. Provider requests in these automated tests are deterministic mocks; genuine Google OAuth, a physical Authenticator app, and deployed HTTPS mobile acceptance are separate live checks. Supabase TOTP API guide: https://supabase.com/docs/guides/auth/auth-mfa/totp.
