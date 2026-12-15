# CI incident review — 2026-12-15

Historical runs are retained; no failed runs deleted or assertions bypassed.

| Run | Actual failure | Remediation |
| --- | --- | --- |
| #1, #2 | Transfer mutation test used stale revision | 1a1e01d; runs #3/#4 passed |
| #7 | Expected backup v6, got v7 | 05bc089; runs #8/#9 passed |
| #18 | DOM not ready after language reload | a86542d; runs #19/#20 passed |
| #17, #23 | Chrome DevToolsActivePort not created; no stderr collected | New bounded startup retry with diagnostics, clean profile per attempt, 30-second startup window. Underlying Chrome failure unknown. No retry of assertions. |

Baseline 894400a passed both #24 (refactor) and #25 (main). Future merges require checking the run for main as well as the staging branch. A successful later commit does not change historical conclusions. If browser startup still fails, inspect collected stderr before making further changes.
