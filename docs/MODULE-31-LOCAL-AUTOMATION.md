# Module 31 — Local financial reminders

The dashboard has an explicit read-only reminder refresh in both workspaces. Browser mode reads an atomic IndexedDB snapshot and runs local rules, including offline when the shell is cached. Account mode uses an authenticated same-origin SQLite report endpoint (account CSRF, server-derived owner, no fallback to IndexedDB). Results show the snapshot revision in account mode and date. No external requests, AI calls, money movement, ledger writes, automatic recurring posting or cloud synchronization. Refresh after edits.

Rules:
- Current calendar month budget at 80%, 100% and over 100%, calculated from normalized report transactions through the selected day (refunds and split allocations respected).
- Loan payment/collection due within seven calendar days or overdue, remaining principal after recorded payments through that date; no estimated payoff quote.
- Fixed savings maturing within seven days or already due, excluding closed plans through that date.
- Goals completed, due soon, or overdue. Linked balances use current recorded ledger positions, not historical balances.
- Next due occurrence of active recurring rules; no cursor change or automatic posting.
- Possible duplicates: same account, direction, date and amount, excluding refunds, within the previous 30 days including today. Heuristic only; not fraud detection, no deletion or deduplication.
- Integrity failure blocks financial suggestions and produces a non-snoozable integrity warning. Corrupt SQLite reads can fail before the rule engine; UI reports unavailability instead.

Alerts are ordered by severity/date, limited to 200 per refresh with total count displayed. Bilingual action suggestions link to the relevant module in the same workspace. Optional 24-hour snooze only in memory of the current tab (cleared on navigation/account actions; not durable or synchronized). Changes to alert amount or urgency can produce a new alert key. Backgrounding clears rendered data; no push notifications, timers, persistent reminder history, scheduled jobs or background agents. No new dependency or schema. Tests cover thresholds, date boundaries, refunds, overdue/settled states, duplicates, non-mutation, account isolation and Chromium read-only reminder refresh.
