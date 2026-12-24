# Module 40 — Installable Android and iPhone apps

## What they are
Two small native wrappers (`mobile/android`, `mobile/ios`) that show the same verified static release as the PWA, from files inside the app. No Capacitor, Xcode project or third-party library. The Gradle files exist only so that Android Studio can open the Android app. `mobile/prepare.mjs` copies `dist/mobile-deploy/public` and both wrappers send its exact security headers.

| | Android | iPhone / iPad |
|---|---|---|
| Minimum version | Android 8.0 | iOS 16 |
| Page origin (never change: the ledger is tied to it) | `https://appassets.androidplatform.net` | `mafiko://app` |
| Network | Only the Supabase project named in the build; every other host is answered with 403 | Only that project, by content security policy |
| Cloud backup of app data | Disabled | Follows the user's own iPhone backup settings |

- Exports open the system save dialog. Android removes the file again if writing fails, so an empty "backup" is never left behind.
- Links to other sites open in the phone's browser.
- Google sign-in opens the phone's browser and returns through `vn.kuvko.mafiko://signin`. The page accepts only the answer to a sign-in it started (state and PKCE), so another app that claims the address cannot use the code.
- Signed in, the phone and PC share one ledger (Module 41). As a guest, the ledger stays on the phone.
- With no key in `cloud.config.json`, sign-in is off and the app contacts nobody.

## Not available in the phone apps
The SQLite account ledger, live AI and setting up two-step verification. They need the PC backend or a hosted HTTPS site. Signing in with an existing second factor works.

## Build and test
The workflow `MafiKO phone apps` runs on pull requests that touch `mobile/` and on demand. It builds both apps and drives them with synthetic data on an Android 15 emulator and an iPhone simulator: all 13 pages, ledger and journal kept after a restart, export, and on Android also restore, night mode and the back key.

    npm run package:mobile
    ANDROID_HOME=... mobile/android/build.sh 1.0.0 101
    mobile/ios/build.sh 1.0.0 101   # macOS only

### Android Studio
Requires Node.js. Open the folder `mobile/android`, not the repository root. The build runs `npm run package:mobile` by itself.

- **Run** installs "MafiKO Test" with its own separate ledger. It never replaces the real app.
- **Build → Generate Signed App Bundle or APK → APK → release** produces the file to install. Use the same key every time.

## Signing
CI output is unsigned. **Never commit a key or put one in this public repository.**

Android accepts an update only if it is signed with the same key as the installed app. If the key is lost, the app must be removed first, which deletes its ledger. Keep the key file and its password in two safe places.

    java -jar apksigner.jar sign --ks mafiko-release.jks --out MafiKO.apk mafiko-release-unsigned.apk

The iPhone file is signed by a sideloading tool with the owner's Apple ID. With a free Apple ID the signature lasts 7 days and must then be renewed. Install over the old app; do not delete it.

iOS keeps the sealed session only for an app signed with a keychain entitlement, which every Apple ID signature adds. An app installed without one asks to sign in and cannot open the account; the guest ledger still works.

## Not verified
Live Google and Supabase sign-in (tests use a synthetic project), physical phones, sideloading on an iPhone, and iOS versions other than the simulator's.
