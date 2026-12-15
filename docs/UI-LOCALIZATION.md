# Module 22.4A — Localized workspaces

Translate authored static DOM before controllers populate any records. Preserve option values, IDs, input values, stored names and transaction notes. Dynamic action labels and common states use explicit bilingual strings; known domain errors use existing error codes. No network translation, AI requests, database migration or paid service. Detailed import/export summaries, some computed financial messages and file interchange headers remain in their original language. Translation of stored category names and notes is intentionally excluded. The next pass will cover remaining dynamic messages using explicit templates and test coverage.

## Module 22.4B — Dynamic messages and reports (in review)

Explicit bilingual UI messages now cover ledger reports, transfer and deletion confirmations, search counts, account backup/restore and CSV/Excel preview summaries, budget totals and alerts, loan/payment summaries and confirmations, category archive/restore and counts, and manual goal source labels. Browser smoke assertions cover English report totals and transaction search count. Existing data, domain calculations, interchange schemas and persisted user text remain unchanged.

Known limits: raw import validation/conflict diagnostics, technical integrity/history identifiers, generated renewal names/notes and file interchange headers are not translated by this pass. CI and visual acceptance are required before closing the module. No new paid service or dependency is introduced.

The subsequent pass translates known CSV/Excel diagnostics, audit operation labels, dynamic category options, recurring controls and newly generated savings renewal defaults. Unknown system errors, technical store identifiers, user-authored content and exchange-format headers remain unchanged intentionally; this is not machine translation.
