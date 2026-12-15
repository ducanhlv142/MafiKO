# Module 25 — Local security and privacy
Status: implementation under CI review. Do not equate a passing functional test with absence of vulnerabilities.

## Security boundaries
MafiKO binds to 127.0.0.1; the canonical origin remains http://127.0.0.1:8000. Host, Origin and cross-site requests are checked; no CORS, no financial data API, no remote listener. The static allowlist, realpath containment, CSP, anti-framing and privacy headers reduce browser attack surface. Inline styles remain allowed because existing UI sets styles dynamically; scripts are restricted to local assets. No account or AI integration is enabled in this module.

## Protected backups
Optional authenticated encrypted JSON wrapper v1, AES-256-GCM with 128-bit tag, fresh 96-bit nonce and 128-bit salt per export; PBKDF2-HMAC-SHA256, 600,000 iterations, Web Crypto. Minimum 12-character password; use a long unique passphrase. Passwords are not persisted by MafiKO; browser/OS behavior is outside this guarantee. Lost passwords cannot be recovered. The inner backup remains format v9 and uses the existing validated atomic restore with stale-preview guard. Plain v1–v9 JSON continues to work. Plain JSON/CSV/XLSX export requires an explicit warning confirmation. Import file sizes are bounded (JSON 32 MiB, protected 46 MiB, CSV/XLSX 16 MiB); XLSX compressed size alone cannot bound expanded size. Do not import untrusted spreadsheets.

## Threat model and residual risk
- A copied encrypted backup is protected against casual disclosure/tampering, not a weak passphrase or compromised device. IndexedDB itself is not encrypted by MafiKO. Use OS disk encryption, separate OS account/browser profile, and lock the device.
- XSS and DNS rebinding: local script policy and host/origin checks, text-based rendering. Browser extensions, malicious local processes, compromised dependencies, other services on the same origin and modified local app code are outside this boundary.
- Unencrypted exports and screenshots are sensitive; never upload real ledgers, tokens, or passwords to Git or CI. CI fixtures are synthetic.
- No background network telemetry or automatic uploads. Optional future AI must require a minimized payload preview, consent, separate protected credentials and explicit write confirmation; not implemented here.
- Dependency advisory report is collected from npm in CI; no blanket audit --force. Review actual affected versions and remaining risks before release. No guarantee that audit finds every issue.

## Verification
Unit tests cover authenticated round-trip, randomness, wrong password, corruption and envelope limits. Local runtime tests exercise host/origin rejection, path allowlist and response headers. Browser smoke checks encrypted preview and wrong-password rejection with the real browser and preserves existing financial tests. Dependency audit evidence is uploaded with synthetic UI artifacts.

## Dependency triage — 15 December 2026
Initial CI #41: eight npm audit findings (six moderate, two high). npm's automatic breaking remediation suggested downgrading ExcelJS; rejected to preserve exact money values and workbook compatibility. Candidate CI #42 generated the npm lock using overrides for unzipper 0.12.5 and uuid 11.1.1, and passed 423 tests with five moderate, zero high/critical findings. The committed candidate lock must pass its own clean-install CI.

- [GHSA-2756-j7rr-9464](https://github.com/advisories/GHSA-2756-j7rr-9464): patched unzipper filesystem extraction traversal advisory at 0.12.5.
- [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq): patched uuid buffer bounds issue at 11.1.1. MafiKO's own IDs use Web Crypto randomUUID.
- [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g): remaining glob advisory, triggered by absolute ignore patterns with braces in the root/cwd. Its four transitive/meta findings are archiver, archiver-utils, zip-stream, and ExcelJS. MafiKO does not offer filesystem glob searches or archive-directory extraction. ExcelJS production use is the local browser bundle, with in-memory workbook I/O; Node package paths are used in synthetic tests. Replacing glob 7 with glob 14 across legacy transitive dependencies may break API compatibility; do not force the upgrade. Reassess on dependency updates and before native/server-side Excel processing.
- Audit gate permits only those five reviewed moderate findings; new advisories, high or critical findings, and failed audit requests fail CI. Remaining advisory is not fixed; this is a documented bounded exception, not zero risk.
- npm overrides repair installed dependency versions but cannot rewrite dependencies already embedded in ExcelJS's distributed browser bundle. Browser bundle supply-chain risk remains; a real Chrome XLSX round-trip tests compatibility, not absence of every vulnerability. Track upstream bundle releases.
