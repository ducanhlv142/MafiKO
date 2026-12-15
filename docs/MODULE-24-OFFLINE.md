# Module 24 — Offline & PWA
Status: implementation submitted for CI acceptance.

## Delivery
- Installable manifest, standalone display, normal 192/512 PNG and maskable 512 PNG icons, Apple touch icon, and a bilingual offline status/control panel.
- Existing loopback origin stays http://127.0.0.1:8000. Service worker requires a secure context (loopback qualifies). Browser install availability depends on browser/platform.
- Build compiles the existing TypeScript and generates a content-addressed worker. All twelve HTML pages, shared CSS, JS, icons and local ExcelJS bundle are explicitly enumerated or collected from compiled JS; source maps and finance data are not precached.
- Installation verifies SHA-256 of every response before activation. Failed precache deletes that new cache; old active cache remains. Active worker serves only its exact static assets and never fetches a newer version into the old cache. No API, user records, backups, passwords, telemetry, external assets or cloud sync are cached.
- No skipWaiting or clients.claim. An update stays waiting until old controlled windows close. First setup needs local server running and a complete cache; reload/reopen to get controlled. Updates need the server to be available.
- If cache is evicted or broken, start the local server and open http://127.0.0.1:8000/offline-repair.html. Save work and close all other windows first. Repair unregisters service worker and removes only MafiKO static shell caches, not IndexedDB or localStorage. Reopen to install the shell again.

## Usage
1. Run Start-MafiKO.bat, open the same 127.0.0.1:8000 origin and wait for offline shell downloaded/ready status.
2. Reopen the page if needed. Install through browser menu or the install button if the browser exposes it.
3. With a fully cached shell, use the same origin even when the local server is stopped or internet is unavailable. Financial records continue to use IndexedDB on that device.
4. For updates, run the updated launcher and select Check for updates, then save work and close all MafiKO windows before reopening. No forced refresh of open drafts.
5. Back up your ledger (prefer encrypted backups). Browser cache/storage may be evicted, private profiles can be temporary, and clearing site data deletes financial records. Offline is not backup.

## Acceptance
CI verifies manifest MIME type, worker scope/header, existing runtime security, every workspace offline, offline transaction persistence after navigation, install icon dimensions, static-only shell cache, waiting update and cache cleanup after activation. All existing unit/integration and browser tests remain required.

## Boundaries
No database schema changes, remote listener, external service or new npm dependency. An installed desktop PWA is not a mobile deployment. The phone's loopback is not the PC's loopback; secure installation/distribution on real mobile devices belongs to Module 23. Actual OS-level installation and cross-device manual acceptance remain separate from automated browser emulation.

Additional controls: persistent storage can be requested with a user action; browser denial is supported and backups are still necessary. The build deletes only generated dist-web files before compilation, avoiding stale modules. Stop the old server before rebuilding. CI also attempts a deliberately invalid precache digest, changes CSS between two synthetic worker versions, exercises offline Excel export, and repairs a damaged cache while preserving IndexedDB and unrelated caches.
