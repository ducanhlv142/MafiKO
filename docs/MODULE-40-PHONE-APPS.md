# Module 40 — Installable Android and iPhone apps

## What they are
Two small native wrappers (`mobile/android`, `mobile/ios`) that show the same verified static release as the PWA, from files inside the app. No Capacitor, Xcode project or third-party library. The Gradle files exist only so that Android Studio can open the Android app. `mobile/prepare.mjs` copies `dist/mobile-deploy/public` and both wrappers send its exact security headers.

| | Android | iPhone / iPad |
|---|---|---|
| Minimum version | Android 8.0 | iOS 16 |
| Page origin (never change: the ledger is tied to it) | `https://appassets.androidplatform.net` | `mafiko://app` |
| Network | No `INTERNET` permission; other hosts answered with 403 | Custom scheme; CSP blocks other hosts |
| Cloud backup of app data | Disabled | Follows the user's own iPhone backup settings |

- Exports open the system save dialog. Android removes the file again if writing fails, so an empty "backup" is never left behind.
- Links to other sites open in the phone's browser.
- The ledger is separate from the PC. Move it with an encrypted backup.

## Not available in the phone apps
Google sign-in, Mobile Cloud sync, the SQLite account ledger and live AI. They need the PC backend or a hosted HTTPS site, so their dashboard links are hidden. Google also refuses sign-in inside embedded web views.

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

## Not verified
Physical phones, sideloading on an iPhone, and iOS versions other than the simulator's.
