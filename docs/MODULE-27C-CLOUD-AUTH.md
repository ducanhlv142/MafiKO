# Module 27C — Optional cloud identity (PC prototype)

Google OAuth via Supabase Auth and email one-time codes (passwordless). No cloud finance storage, account linking to local UUID, automatic migration, or mobile cloud authentication yet. Local sign-in is unchanged. Cloud identity key is the configured project issuer plus server-verified Supabase user UUID (not an email). Supabase handles upstream Google identity and any identity linking within its own project; MafiKO does not link local and cloud identities.

## Configure your own project
1. Create a Supabase project (free tier if suitable), enable Google and Email providers. Create a Google Cloud OAuth web client, register the project's exact Supabase callback https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback, and configure Google client ID/secret in Supabase, not MafiKO.
2. Set Site URL to http://127.0.0.1:8000/index.html for this local prototype. In Supabase Redirect URLs allow http://127.0.0.1:8000/api/v1/account/callback and the same fixed path with query correlation, http://127.0.0.1:8000/api/v1/account/callback\?flow=* (verify pattern matching with your project; do not broaden to all origins/paths). The flow query is a random server-generated nonce. Keep the browser on the canonical IP and port. Never deploy the loopback HTTP callback publicly.
3. Enable email confirmation and configure both Magic Link and Confirm signup templates to show {{ .Token }} as a code instead of a link. Email OTP creates a user if necessary. Configure permitted email recipients/custom SMTP as required; provider quotas and SMTP costs may apply.
4. In PowerShell, set environment variables for the launcher process:
   `$env:MAFIKO_SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co"`
   `$env:MAFIKO_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_..."`
   ` .\Start-MafiKO.bat `
   Only a project publishable key is accepted, not service-role or secret keys. No .env files or credentials in Git. Restart the launcher after changing configuration.
5. Dashboard -> Check account -> Continue with Google or Email. Cloud sign-in requires signing out of the current MafiKO account first. For Google, the same browser must complete the redirect. For email, request the code and enter it. Check that the displayed user is correct. No financial data is sent by either flow.

## Module 36D update: desktop callback completion

The original callback now only stages the provider-verified identity. It no longer sets the account session cookie during a cross-site navigation. The dashboard removes the one-time receipt from the URL and finishes through a same-origin POST, which checks the existing Strict account cookie. See [Module 36D](MODULE-36D-OAUTH-COMPLETION.md). The external provider callback path and PKCE redirect configuration are unchanged. Rebuild both runtime and frontend together.

## Security and limitations (historical 27C context)
Backend uses fixed HTTPS project endpoints and no client-controlled URLs, redirects disabled for token requests, timeouts and bounded concurrent authentication. Google uses server-held PKCE S256 verifier, independent random callback correlation, single-use 10-minute flow and HttpOnly Lax cookie scoped to account API. Only the exact top-level GET callback is exempted from cross-site blocking. Tokens are exchanged server-side and the authenticated /user endpoint verifies identity. Email OTP verification also requires verified /user. The prototype discards provider access/refresh tokens after verification; local opaque session expires within the provider's returned access-token lifetime, capped at one hour. No refresh, remote revocation, or persistent cloud credentials. Logout revokes local session only; use provider account settings for remote session management. Cloud authorization is identity-only, not permission to access a user's ledger. Local and cloud accounts remain distinct. No change to finance IndexedDB or backup schema. Mobile static package has no cloud backend. Node 22 LTS required. Future cloud APIs require separately verified live authorization and RLS; never trust this local session alone for cloud access.

CI uses synthetic provider responses and no real emails, accounts, or network credentials. Live acceptance requires configured Supabase + Google projects and a test account. Default project configuration is absent and cloud controls disabled. Invalid optional configuration falls back to local-only mode.

References:
- https://supabase.com/docs/guides/auth/social-sign-in/auth-google
- https://supabase.com/docs/guides/auth/sessions/pkce-flow
- https://supabase.com/docs/guides/auth/redirect-urls
- https://supabase.com/docs/guides/auth/auth-email-passwordless
