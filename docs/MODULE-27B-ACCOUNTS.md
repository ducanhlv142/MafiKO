# Module 27B — User account architecture

## What is delivered

The local runtime (canonical http://127.0.0.1:8000) exposes an independent MafiKO identity system. Finance-only mode remains intact; accounts are optional and do not yet authorize or bind ledger access. The dashboard clearly warns that signing in or out does not change the browser-specific ledger. Same username/password on separate browser profiles against the same PC server resolves to the same UUID, not the same finance data (yet).

- Local account registry at ~/.mafiko/accounts/identity.sqlite, outside the repository and static package. Node 22.13+ (current Node 22 LTS recommended), using built-in node:sqlite loaded lazily. No new npm dependency. Unix creation permissions owner-only; Windows inherits account ACLs. Do not expose the local runtime on a network.
- Version 1 schema: users (immutable UUID), identities (unique issuer + subject, foreign key to user), local_credentials (user UUID, unique random 32-byte salt, scrypt password hash). The local issuer is mafiko:local; username normalized to lowercase ASCII and is not an email. Password minimum 12 characters, maximum 256 UTF-8 bytes. scrypt N=32768, r=8, p=3. Parameterized SQL; transactional account creation. Passwords are never stored in plaintext. No automatic identity linking by matching email.
- Independent in-memory account sessions (hashed opaque 256-bit cookie ID, separate CSRF token, eight-hour absolute lifetime, revocation on logout and rotation on login). HttpOnly, SameSite=Strict, host-only, scoped to /api/v1/account. Secure is omitted for the existing canonical loopback HTTP; HTTPS deployments must use Secure cookies. No credentials in localStorage, backups or client code.
- Bounded authentication work (20 attempts per minute per server, two concurrent password derivations, 64 live sessions), generic login failure for unknown/wrong credentials, existing Host/Origin/client/Fetch Metadata checks. Local OS compromise is outside the boundary. No password reset flow yet; remember the local password. No cloud sign-in or credential transfer. SQLite identity registry is not encrypted at rest.
- Account status, register, login and logout endpoints under /api/v1/account. API status explicitly reports browser-independent-of-account ledger mode. Static mobile preview disables the API. A successful account session does not grant access to AI or existing runtime diagnostic sessions.

## Architecture and next milestones

27C: Supabase Auth and Google OAuth (PKCE/callback allowlist); email registration and verification. Configure the user's own Supabase and Google Cloud projects, public client configuration and HTTPS origin. Never commit OAuth client secrets or service-role keys. Use server-verified provider issuer/subject, not an unverified email or client-supplied user ID. No external project provisioned by 27B.

27D: account linking with reauthentication and account/session lifecycle, sign-out isolation. 28B: SQLite ledger with explicit owner scope and transaction-safe write contracts. 28C/D: PostgreSQL schema, RLS and isolated multi-user access. 29B: backup/preview and explicit opt-in IndexedDB migration; preserve originals and verify per-currency balances and all records. 29C/D: outbox, revision checks, idempotency, conflict resolution and device sync. Account must not silently claim a browser ledger or upload it on sign-in. Only one authoritative ledger per mode; don't implement uncoordinated dual writes. Module 30 AI retains separate authorization. Module 31 rules and Module 32 final audit/release follow.

Cloud consent is separate from authentication. Local-only mode remains supported. No mandatory paid service is added here. The local identity registry is separate from financial backup format v9; no finance migration in this module. Future account-bound data must not expose one user's ledger to another when switching users.

## References
- https://supabase.com/docs/guides/auth/social-sign-in/auth-google
- https://supabase.com/docs/guides/auth
- https://nodejs.org/download/release/v22.21.0/docs/api/sqlite.html
