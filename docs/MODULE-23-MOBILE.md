# Module 23 — Mobile application (PWA-first)

> Installable APK/IPA wrappers were added later: see [Module 39](MODULE-39-PHONE-APPS.md).

## Architecture decision
Deliver a static installable PWA for Android and iPhone, not an APK/IPA. Keep the existing PC origin at http://127.0.0.1:8000. Publish only a verified app-shell package at the root of a **dedicated HTTPS origin**. This avoids exposing the PC, its local server, or the financial database. Each origin/browser profile/device has its own IndexedDB ledger. A mobile app installed from a website may also have storage separate from a browser tab; import into the app you actually use and verify the balance. No sync, login, native distribution fee, or API purchase is introduced. The host can see static file requests, and host compromise can change future app code; only use a trusted origin you control.

## Mobile UX
Five bottom navigation entries (Overview, Wallets, Ledger, Budget, More), full sidebar for other workspaces, larger touch targets, 16px form text and safe-area insets. Responsive layouts remain scrollable inside table frames. Desktop uses its existing navigation. The offline panel has bilingual install instructions and distinguishes local server from hosted origin. Home-screen icon and shortcuts are described in the manifest.

## Build and preview
- Run npm ci then npm run package:mobile. Outputs dist/mobile-deploy/public/ plus configuration and build info. The package builder checks every precache asset against its SHA-256 and copies only that exact set plus recovery files and hosting metadata. ExcelJS browser bundle is copied into dist-web/vendor, not the node_modules tree. Module 37 adds production minification and whole-package hashes; verify with the trusted standalone verifier before publishing. See [Module 37](MODULE-37-RELEASE-HARDENING.md). No financial data or credentials are intentionally included. CI uploads a separate `mafiko-mobile-pwa-node22` and `mafiko-mobile-pwa-node24` artifact after browser tests.
- npm run preview:mobile serves the packaged files at http://127.0.0.1:8081/index.html for local testing, with a separate ledger. It is not a phone-accessible production origin.
- Do not upload the entire repository, dist-web outside the package, .git, node_modules, or backups. Serve exact .html paths (no automatic extension redirects or SPA rewrite), correct content types, the supplied security headers, no-store for the service worker, and root scope. Keep the same hostname over future updates.

## Optional HTTPS deployment (user-controlled)
A possible no-new-service-fee path is Cloudflare Workers Static Assets on its free plan, using the supplied dist/mobile-deploy/wrangler.json. Static assets only; no Worker script or API. The config disables automatic HTML handling because precache rejects redirects. The _headers file applies the security policy; _redirects sends the bare root to /index.html. Use your own stable deployment name and verify actual free-plan terms before proceeding. No account has been created and no deployment or billing change has been performed.
1. Build the package and inspect its public directory. Sign in to your own free account.
2. From the repo, use an official Wrangler installation (not bundled as a project dependency), e.g. npx wrangler deploy --config dist/mobile-deploy/wrangler.json. Check the selected account/name and no paid plan before authorizing. The deployment publishes app code publicly, not financial data.
3. Open the resulting HTTPS origin at /index.html. Verify manifest, worker, and CSP headers; the initial shell must complete caching. Do not use a subdirectory of a shared origin.
4. Android Chrome: menu → install app (wording varies). iPhone Safari: Share → Add to Home Screen, enable Open as Web App if offered. Open the installed app and check offline readiness. Close all open app windows before activating updates.
5. Export an encrypted backup on PC, move the file through a trusted local transfer, then import it on the installed app with its password. Preview and confirm replace only after checking the target ledger. Verify total balance before deleting temporary copies. Device edits are independent; never assume a merge or automatic sync.

## Acceptance
CI exercises the exported package on a second loopback origin using Chromium mobile emulation: 320 and 390px portrait, 844px landscape, all twelve workspaces, mobile tabs, encrypted backup transfer, offline writes, and original ledger isolation. Existing security and financial checks remain mandatory. Real HTTPS deployment, actual Safari/iOS and Android home-screen install, file picker/download behavior and OS storage retention are manual release acceptance items. APK/AAB/IPA and app store distribution are not implemented.

## References
- https://developers.cloudflare.com/workers/static-assets/
- https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/
- https://developers.cloudflare.com/workers/static-assets/headers/
- https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid
- https://support.apple.com/en-az/guide/iphone/iphea86e5236/26/ios/26
