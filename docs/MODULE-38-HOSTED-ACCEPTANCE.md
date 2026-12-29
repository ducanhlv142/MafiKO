# Module 38 — Hosted acceptance and HTTPS deployment gate

Status: release candidate, not stable production acceptance. The local desktop runtime remains loopback-only; no schema change, actual finance data transfer, mandatory hosting, billing change or deployment. The two automated gates below are read-only and cannot create accounts or complete OAuth.

> For the public site, use `Phat-hanh.bat` ([guide](PHAT-HANH-WEB.md)); it publishes to the name `mafiko` in `wrangler.jsonc`. The manual commands below use the generated `mafiko-mobile` name, which is a separate site with a separate link.

## 1. Choose a dedicated HTTPS test origin

The static package works at the root of a dedicated HTTPS origin, not under a project subpath. Recommended no-mandatory-fee option: Cloudflare Workers **Free**, static assets only, using its `workers.dev` subdomain. No paid Worker script, database, custom domain, API purchase or local-port exposure. Provider limits and conditions can change: check the pricing page and account plan before deploying; stop if payment or an upgrade is requested. An existing worker at the same name may be replaced by deployment, so choose a fresh test account/name and check the target first. The default generated name is `mafiko-mobile`.

1. Create/sign in to your account at https://dash.cloudflare.com/sign-up and confirm the email. Select Workers Free; do not add billing or upgrade.
2. In the trusted MafiKO checkout on Windows, open PowerShell. Require a current patched supported Node version; Wrangler 4.176.0 additionally requires Node >=22.19.0 (Node 24 supported). Prepare and verify the cloud-disabled package first. Use the manifest SHA-256 printed by the trusted build/verification log.

```powershell
git pull --ff-only origin main
.\Start-MafiKO.bat --check
npm run package:mobile
npm run check:release-package
npm run check:hosted-preflight
$manifestHash = (Get-FileHash .\dist\mobile-deploy\RELEASE-INTEGRITY.json -Algorithm SHA256).Hash.ToLowerInvariant()
node scripts/verify-release.mjs dist/mobile-deploy --expect $manifestHash
$env:WRANGLER_SEND_METRICS = "false"
npm exec --yes --package=wrangler@4.176.0 -- wrangler login
npm exec --yes --package=wrangler@4.176.0 -- wrangler whoami
npm exec --yes --package=wrangler@4.176.0 -- wrangler deploy --config dist/mobile-deploy/wrangler.json --dry-run
```

Confirm the intended account, Free plan, and new worker name. The dry-run validates configuration but does not publish. The following is the **explicit deployment** command, executed only by the owner when ready:

```powershell
npm exec --yes --package=wrangler@4.176.0 -- wrangler deploy --config dist/mobile-deploy/wrangler.json
```

Copy the actual HTTPS origin that Wrangler reports (no path, query or trailing page name). The configured static asset folder is `public/`; never upload the repository or the entire package directory as web content. Keep the verified original package and manifest hash offline. Do not enable SPA fallback, rewrite .html URLs, minify/transform the deployed bytes or replace the security headers through hosting settings.

```powershell
$origin = "https://YOUR-ACTUAL-WORKER.workers.dev"
npm run check:hosted -- $origin --expect $manifestHash
```

The gate validates SHA-256 and length for **every** served asset against the anchored local package; direct 200 responses, MIME, CSP, no-store, security headers, cookie absence, exact root redirect, callback-shaped routing, and selected private/nonexistent path denials. It neither follows redirects nor executes page JavaScript. A single failing check exits nonzero. This is a point-in-time check of one origin, not exhaustive server scanning, authenticity certification, proof of zero exposed paths, or a persistent CDN monitor. Do not treat a local manifest hash as independent provenance unless obtained from a trusted build or channel. The checker deliberately refuses unknown/unanchored packages.

## 2. Configure Google Auth directly in the provider dashboards

The existing approved test project is **Mafiko-test**, Singapore, `kjozktagtbuihizvpell`. The public API URL is `https://kjozktagtbuihizvpell.supabase.co`. Use a separate test Google identity and no actual finance data.

- Open https://console.cloud.google.com/auth/clients and create/select a dedicated Google Cloud project. Configure the Google Auth consent screen (external testing audience, add your test Google account). Create a **Web application** OAuth client, not Android/iOS client. Authorized JavaScript origins: the actual HTTPS PWA origin; desktop uses the OAuth server redirect flow. Add the exact redirect URI `https://kjozktagtbuihizvpell.supabase.co/auth/v1/callback`. Configure only origins/redirects actually needed; do not use broad wildcards.
- Go to https://supabase.com/dashboard/project/kjozktagtbuihizvpell/auth/providers and configure Google with that client ID and client secret. Provider enabled status alone does not prove the credentials are valid. **Never** paste the client secret into MafiKO, environment variables for the PWA, Git, a public build, screenshots, or chat.
- In https://supabase.com/dashboard/project/kjozktagtbuihizvpell/auth/url-configuration set Site URL to the actual dedicated HTTPS test origin. Add the exact desktop callback `http://127.0.0.1:8000/api/v1/account/callback` and narrow correlation pattern `http://127.0.0.1:8000/api/v1/account/callback\?flow=*`. Add the exact HTTPS mobile callback `<origin>/mobile-cloud.html` and its narrowly scoped correlation pattern `<origin>/mobile-cloud.html\?state=*`. Substitute the real origin; verify the pattern in Supabase and actual callback preserves the **single** correlation value. Do not allow arbitrary wildcard protocols/hosts/paths, expose the PC loopback server or disable PKCE/correlation if the provider rejects the callback.
- Keep anonymous sign-in disabled. Review signup policy, rate limits, OTP/email and bot protection. The public read-only preflight does not establish CAPTCHA configuration; desktop Turnstile and Supabase OTP CAPTCHA have separate prerequisites documented in [Module 35A](MODULE-35A-CAPTCHA.md). Do not claim Google OAuth is protected by the app's desktop CAPTCHA without a real provider-side check.
- From the project's API Keys page, obtain **only** the modern publishable key (prefix `sb_publishable_`); the secret/service-role key must not be used.

```powershell
$env:MAFIKO_SUPABASE_URL = "https://kjozktagtbuihizvpell.supabase.co"
$env:MAFIKO_SUPABASE_PUBLISHABLE_KEY = Read-Host "Supabase publishable key (not secret)"
$env:MAFIKO_MOBILE_SUPABASE_URL = $env:MAFIKO_SUPABASE_URL
$env:MAFIKO_MOBILE_SUPABASE_PUBLISHABLE_KEY = $env:MAFIKO_SUPABASE_PUBLISHABLE_KEY
npm run check:provider
npm run package:mobile
npm run check:release-package
npm run check:hosted-preflight
$manifestHash = (Get-FileHash .\dist\mobile-deploy\RELEASE-INTEGRITY.json -Algorithm SHA256).Hash.ToLowerInvariant()
```

This provider gate reads public Auth settings and requires Google enabled, anonymous sign-in explicitly disabled, and 401/403 from anonymous identity and zero-row ledger REST probes. It uses only the publishable key, no bearer credentials, emails, writes or tokens. It checks current access restrictions; authenticated RLS, signup policy, OAuth client credential validity and real consent, redirect allowlist, rate limits/CAPTCHA and two-device sync require separate tests.

Re-deploy the verified newly built cloud-enabled package to the same intended HTTPS test worker, then `npm run check:hosted -- $origin --expect $manifestHash --require-cloud`. Only the correct public project/key are part of that hashed static release. Do not edit a generated package after hashing. Start desktop with `.\Start-MafiKO.bat` from the same process environment.

## 3. Acceptance on real devices — synthetic ledger only

1. On PC sign out of local account before Google login. Complete consent at Google and verify the confirmed account. Browser URL returns to the fixed loopback origin without code/receipt. Sign out and repeat. Check cancellation and denial.
2. On Android Chrome and iPhone Safari visit the exact HTTPS origin, install/add to home screen, and open Mobile Cloud. Check correct Google identity and callback both in browser and installed mode. Sign-out/reload must lock the account; guest ledger stays separate. Test offline shell before login.
3. Enable Google Authenticator TOTP on the test provider account; sign out, test passwordless/Google + MFA, wrong/replayed code denial, recovery authenticator and account switch. AAL1 for an enrolled account must not read/write the remote ledger; AAL2 owner only.
4. Initialize a synthetic account ledger on PC, export an encrypted backup and verify it independently before transfer. Explicitly compare/push/pull and verify totals on mobile. Reverse direction, try divergence and stale revision, wrong password, interruption and backups. For a second test Google account verify its workspace cannot access the first account's ledger. No background sync or auto-overwrite.
5. Validate actual CAPTCHA settings and challenge where applicable, authenticated REST isolation, offline mode, PWA updates and no real-data exposure. Record actual device/browser, build ID, trusted manifest hash, exact test results (no secrets or personal data). Only after these gates can the owner decide what to call stable.

## 4. Evidence recorded 22 December 2026

- Actual Mafiko-test project is healthy; three migrations (`mafiko_encrypted_ledgers`, `mafiko_private_write_rpc`, `mafiko_cloud_mfa`) present. RLS enabled. Security, performance and health advisors reported no findings; not a security certificate.
- Real public provider gate passed: Google enabled, anonymous sign-in disabled, anonymous identity and ledger access denied. Signup currently enabled. Actual configured Google client/consent/callback and CAPTCHA are not independently verified.
- Extended [empty-project probe](../supabase/tests/hosted-empty-project-probe.sql) passed on hosted PostgreSQL using two synthetic users, CAS, ownership, anonymous denial and a synthetic MFA factor: unverified AAL1, verified AAL1 denied, AAL2 read/CAS, cross-user isolation. It raised its designated rollback sentinel inside a subtransaction and verified 0 Auth users, sessions, MFA factors and ledger rows afterwards. These are SQL-simulated claims, not live Google sign-ins or actual TOTP enrollment. Never run on a non-empty or production project.
- Cloudflare Wrangler 4.176.0 dry-run accepted the default static deployment config without uploading. No Cloudflare account or domain has been created by the agent. HTTP gate tested synthetic responses on CI/local; no real hosted deployment has been checked yet.
- CI checks both the default cloud-disabled build and a separately built synthetic cloud-configured package without deployment. It also checks bounded browser smoke CDP calls and fixture-server shutdown to expose rather than hide eventual browser regressions. The default artifact is uploaded before the synthetic cloud build.
- No stable release, real mobile device, authenticated cloud sync, new payment, production Auth setting change or independent penetration test is claimed.

References:
- https://developers.cloudflare.com/workers/static-assets/get-started/
- https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- https://developers.cloudflare.com/workers/static-assets/headers/
- https://developers.cloudflare.com/workers/static-assets/redirects/
- https://developers.cloudflare.com/workers/wrangler/commands/workers/
- https://supabase.com/docs/guides/auth/social-sign-in/auth-google
- https://supabase.com/docs/guides/auth/redirect-urls
- https://supabase.com/docs/guides/security/production-checklist
