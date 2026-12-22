# Module 37 — production JavaScript and release integrity

## Design

MafiKO keeps readable TypeScript/JavaScript in its development repository. Every normal desktop launcher build and mobile PWA package now minifies the compiled modules and the five public root scripts using the already-resolved Rolldown/Oxc minifier, explicitly pinned to 1.2.19 in development dependencies and the lockfile. No additional dependency tree was introduced. The transformation removes whitespace and renames lexical local variables; it deliberately preserves ES exports, class/function names, object properties, API fields, backup schema, import URLs and legal comments. Semantic compression, property mangling, anti-debugging, eval-based obfuscation and source maps are disabled. The ExcelJS vendor bundle is already minified; its trailing source-map reference is removed while retaining executable bytes and the license. The service worker remains an auditable generated digest table.

The build derives the exact compiler output inventory from TypeScript sources and checks it before minification. Normal root script URLs now map only to generated output, not to readable development files. The private build asset manifest covers the public shell, configuration, generated JavaScript, styles, icons, approved brand symbols, service worker and recovery files. Desktop runtime and packaged static preview validate the manifest and all byte digests before starting. Each HTTP request is checked against the pinned inventory and the actual SHA-256 before sending bytes or a 304/HEAD response. A stray file is not served even if its name looks like a generated module. Modified/missing files fail closed. Rebuild and restart for updates; never replace files in a running server. The PWA's independent worker cache verification remains in place.

## Release package

Build and check from a trusted checkout:

```sh
npm ci
npm run check
npm run check:source-secrets
npm run package:mobile
npm run check:release-package
npm run check:release-hardening
```

The mobile deployment package in `dist/mobile-deploy` includes:

- `public/`: the exact static shell, no raw source tree, backend, credentials, database, maps or history.
- `ASSET-INTEGRITY.json`: runtime asset manifest; not inside the public folder.
- `BUILD-INFO.json`: build ID and actual JS minification counts/byte totals.
- `RELEASE-INTEGRITY.json`: SHA-256 and byte length of every other regular file, including deployment headers, configuration, license, README and standalone verifier.
- `Verify-MafiKO.mjs`: standalone Node verifier. No npm install, no network and no credentials.
- Hosting config/readme and ExcelJS license.

Run the verifier from a trusted checkout against an extracted package. The CI log prints the manifest digest; obtain it through a trusted channel, not only from the same potentially modified download:

```sh
node scripts/verify-release.mjs dist/mobile-deploy --expect <trusted-manifest-sha256>
```

Without the digest, the verifier checks internal consistency only. The bundled verifier can be used for convenience after independently verifying the manifest/verifier through a trusted source. A malicious party can replace both files and unsigned digest lists; no code signing, signed release provenance, or trusted third-party attestation is claimed. GitHub Actions artifacts are CI outputs, not a stable published release. Publish only `public/` on a dedicated trusted HTTPS origin. Do not blindly execute a verifier from an untrusted download. Do not modify generated public files after verification (rebuild for any configuration change).

## Secret leak gate

The CI source check scans tracked file names and text for common private-key, provider-secret and token patterns, including legacy Supabase service-role JWTs. It rejects common backup/database/generated paths, while allowing the publishable public configuration. The build/package checks scan the actual public text for secrets and source-map references. Error messages identify the path/rule only, never the matched value. These checks are heuristic, not historical Git scanning, not a general PII detector, and not proof that arbitrary tokens, encoded or fragmented secrets, binary content or financial data can never leak. Keep credentials outside the repo and rotate any that were ever exposed.

## Acceptance and boundaries

- Local regression uses a real HTTP server and disposable release copies: lexical identifier mangling preserves exports/classes/fields; secret/path rejection; unlisted file denial; same-size file mutation fails; package metadata change, symlink and forged manifest vs trusted digest are rejected; startup and serving/HEAD/ETag fail closed on modified bytes.
- Full CI repeats domain, SQLite, cloud/MFA, CAPTCHA, runtime, package, browser/PWA and Windows launcher/bootstrap tests on the production-minified modules. The PWA update test publishes and restarts a synthetic release at the same origin; an internally inconsistent worker cannot install and a valid update waits/activates safely. It does not bypass runtime checks.
- Source hardening is not encryption and does not prevent reverse engineering. Developer access to the Git repository (including its visibility) is unchanged; source obtained there remains readable. Desktop repository/launcher still includes local backend source. JavaScript, HTML/CSS and provider publishable configuration necessarily remain available to clients; secrets and authoritative access control belong on the server/database.
- No database migration, user data migration, new paid services, stable tag, signing certificate or deployment. Real Google OAuth, physical Android/iOS and independent security review remain open.
