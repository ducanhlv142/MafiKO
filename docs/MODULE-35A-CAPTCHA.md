# Module 35A — Opt-in anti-bot authentication (desktop runtime)

## Scope
Default offline account operation is unchanged. On the desktop loopback server, configuring a real Cloudflare Turnstile site/secret pair makes verification **mandatory** for local account registration, password login, starting Google OAuth, requesting email OTP, and submitting the email OTP. Existing authenticated ledger operations, sign-out and vault unlock retain their own authorization and throttling; they do not require a new challenge. A network outage or bad verification does not produce a bypass. Configuration is read at server start; incomplete/invalid values and known public dummy keys fail startup. Never publish the runtime on the network.

The mobile static PWA currently uses Google OAuth/PKCE directly, not local password or email OTP. It does not embed this desktop CAPTCHA, and its CSP is unchanged. Google controls its upstream auth challenge. This module does not add mobile CAPTCHA, MFA, a hosted auth origin or a public finance backend.

## Isolation and verification
- The financial origin remains `http://127.0.0.1:<port>`. Its scripts remain self-only; its desktop-only frame source is the literal `http://localhost:<port>` alias. The alias exposes **only** enumerated, no-store widget HTML when configured; it denies financial pages, API, JS, worker and other host/path/method combinations. No external script is added to the financial origin. The sandboxed frame has a different origin and no financial storage access; it cannot navigate the top-level page. Frame ancestors are restricted to the canonical parent. No credentials, ledger data or secret key are placed in the widget.
- The app checks exact message origin, frame window, action, kind and token format. Each action creates a fresh frame; cancel, page hide, errors or timeout discard it. Tokens are never persisted. API accepts bounded tokens only for the configured exact auth routes, regardless of UI. The main server calls the fixed Cloudflare Siteverify endpoint over HTTPS, requires success, exact `localhost` hostname, exact action and valid challenge time. It rejects expired, duplicate, malformed, wrong-origin/action and failed verification; network/provider failure is fail-closed. A bounded in-memory SHA-256 replay cache, global 30 attempts/min and two concurrent requests supplement existing auth rate limits. Cloudflare enforces single-use across processes; the local cache is per-runtime only.
- Optional `MAFIKO_SUPABASE_TURNSTILE_SITE_KEY` requests a **second separate token** only when sending email OTP. The local token is independently verified; the additional token is forwarded unredeemed in `gotrue_meta_security.captcha_token` to Supabase Auth so it can redeem it. Do not use the same token twice. Supabase's CAPTCHA setting must be enabled with the corresponding provider secret for direct Supabase requests to be protected. App-side validation alone cannot protect the public Supabase REST/Auth endpoints. Verify OTP is protected locally by Siteverify and Supabase's OTP rate limits. The provider's OAuth flow is not claimed to be CAPTCHA-protected by this module.

## Configure without committing credentials
1. Create a dedicated real Cloudflare Turnstile widget for desktop only, allow hostname `localhost`. Do not enable the localhost hostname on a hosted production widget. Use managed mode. See the [Turnstile hostname/testing guidance](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) and [Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).
2. Stop an existing MafiKO runtime. In **your own** PowerShell session, set the site key and secret as process environment variables. The following reads the secret without echoing it in PowerShell 5.1. Do not paste keys into a chat, git, .bat, or issue. Environment secrets are accessible to the current OS user/processes with sufficient permission; protect your machine.

```powershell
$env:MAFIKO_TURNSTILE_SITE_KEY = Read-Host "Desktop widget site key"
$secret = Read-Host "Desktop widget secret" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try { $env:MAFIKO_TURNSTILE_SECRET_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secret.Dispose() }
.\Start-MafiKO.bat
```

3. Use a synthetic local account first. Check the account status, attempt registration/sign-in, complete CAPTCHA and confirm session creation. Test cancel, repeated token, wrong password, and disconnect Internet. Keep an independent encrypted backup. If a cached shell predates this module, use app update/close and reopen (or verified cache repair, not clearing site data).
4. For direct cloud OTP protection, create a separate Turnstile widget and configure the second site key as `MAFIKO_SUPABASE_TURNSTILE_SITE_KEY` (public key only), while enabling the matching secret in **Mafiko-test** Supabase Auth > Bot and Abuse Protection. See [Supabase CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha). Do not reuse the local verifier token. Configure and validate the actual Supabase email OTP template, test with synthetic accounts; verify direct OTP API requests without CAPTCHA fail. Re-test Google OAuth/PKCE on desktop and mobile before enabling on a real project. No live provider configuration is changed by the code.
5. To restore default offline login, stop the server and explicitly remove the three environment variables in the launching PowerShell session, then restart. This disables **local** CAPTCHA, not Supabase's independent protection; if Supabase CAPTCHA remains enabled, email requests without a provider token fail there. Existing ledger files and vault keys are unaffected.

```powershell
Remove-Item Env:MAFIKO_TURNSTILE_SITE_KEY,Env:MAFIKO_TURNSTILE_SECRET_KEY,Env:MAFIKO_SUPABASE_TURNSTILE_SITE_KEY -ErrorAction SilentlyContinue
```

## Acceptance and limits
`npm run check:captcha` covers the API, response validation, replay/expiry, host isolation, rate limits and independent Supabase token forwarding using synthetic mocks. CI real Chromium exercises the isolated frame, wrong-source message denial, cancellation and successful session creation with a simulated provider response. No third-party network, credentials, real Supabase auth configuration, or billing changes in CI. Test actual Cloudflare widget on the owner's PC and actual Supabase settings before release; the mocked tests do not certify provider behavior, browser challenge compatibility, provider account quotas or complete bot prevention. CAPTCHA does not replace rate limits, auth, MFA, RLS or independent security testing.
