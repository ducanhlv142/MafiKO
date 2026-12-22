# CI incident review — 2026-12-15

Historical runs are retained; no failed runs deleted or assertions bypassed.

| Run | Actual failure | Remediation |
| --- | --- | --- |
| #1, #2 | Transfer mutation test used stale revision | 1a1e01d; runs #3/#4 passed |
| #7 | Expected backup v6, got v7 | 05bc089; runs #8/#9 passed |
| #18 | DOM not ready after language reload | a86542d; runs #19/#20 passed |
| #17, #23 | Chrome DevToolsActivePort not created; no stderr collected | New bounded startup retry with diagnostics, clean profile per attempt, 30-second startup window. Underlying Chrome failure unknown. No retry of assertions. |

Baseline 894400a passed both #24 (refactor) and #25 (main). Future merges require checking the run for main as well as the staging branch. A successful later commit does not change historical conclusions. If browser startup still fails, inspect collected stderr before making further changes.

## 2026-12-22 — run #134 (PR #32)

The [portable Windows bootstrap job](https://github.com/ducanhlv142/MafiKO/actions/runs/50972888993/job/157362329250) downloaded the official ZIP, verified SHA-256 and passed the Node preflight, then failed with Access Denied during the atomic directory move. The precise locking process is unknown. Add a bounded retry for transient I/O/permission errors on that same verified directory. Do not skip the hash/runtime verification, overwrite a destination, or reuse a partially installed runtime. A persistent failure remains a hard startup error.

## 2026-12-22 — run #137 (PR #33)

The [Node 22 browser job](https://github.com/ducanhlv142/MafiKO/actions/runs/50975854455/job/157372039419) passed application checks but failed before Chromium startup: the new mobile-vault fixture reused desktop-vault variable names in the same script scope. Use distinct mobile fixture names and run `node --check scripts/browser-smoke.mjs` in the local quality gate. No test assertions were removed or skipped.
