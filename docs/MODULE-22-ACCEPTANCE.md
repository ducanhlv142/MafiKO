# Module 22 — quality gate and performance evidence

Status: implementation submitted for CI review; do not mark complete without the latest workflow result and visual acceptance.

## Performance changes
- Dashboard uses one atomic read-only transaction over the eleven required financial/planning stores instead of cloning audit history.
- Transaction search normalizes row text on list rebuild, not on every keystroke; no financial data cache across writes.
- Loopback server revalidates allowlisted static bytes with content-hash ETags. HTML stays no-store; no financial records are served by the server.
- Mobile navigation keeps focus on the visible toggle on opening; Tab and Shift+Tab cycle through the toggle and drawer links. The main workspace is inert while open. Escape returns focus. Existing reduced-motion behavior stays in effect.

## Verification
- Integration test compares dashboard projections to full backup snapshots and checks the precise readonly store scope.
- Browser smoke tests desktop/mobile navigation, two languages, account and expense creation, budget/category/goal creation, integrity checks and preserved net worth, keyboard navigation, conditional asset retrieval.
- CI artifact ui-smoke/performance.json records navigation metrics and seven alternating before/after snapshot reads against 2,000 synthetic audit rows in a separate temporary IndexedDB database. Timing is observational, not a speed guarantee or a flaky hard threshold. A correctness mismatch fails the build.
- Existing npm run check and browser smoke remain mandatory; no tests disabled or retries added for failed assertions.

## Boundaries
No database migration, new dependency, external service, or altered financial formula. Technical identifiers and user-entered or previously persisted strings remain intact. Manual visual review and real-device responsiveness on the owner's hardware are separate from CI. Dependency security work belongs to Module 25.

The startup fallback independently respects Vietnamese/English preferences even when compiled modules fail. The browser cache is enabled for navigation metrics after the deliberate missing-build regression check.
