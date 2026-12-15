# Module 28 — Local database lifecycle

## Decision
Keep the existing origin, database name mafiko, physical IndexedDB schema v11 and backup format v9. No remote database or new npm dependency. Version 11 already existed with no additional DDL after v10. The 12 stores, primary keys and indexes match the shipped layout; no new migration is needed for valid v11 databases. Existing financial records, audit sequences and metadata are not rewritten.

## Open and upgrade
A centralized schema registry describes the additive v1–v10 upgrades. Validate the old schema before applying DDL, and validate the resulting schema inside the atomic versionchange transaction. Seed default categories only on introduction of the categories store. Opening an existing v11 database validates the physical schema read-only. Missing, extra or incorrectly keyed/indexed stores fail closed; no automatic repair, deletion or downgrade. A future-version database is refused. Blocked upgrades reject with a localized instruction to close other MafiKO windows; an abandoned request aborts a late upgrade or closes a late connection. Existing connections close on versionchange.

## Diagnostics and recovery
Integrity page now reports physical database version, schema status, history count, estimated origin-wide usage/quota and persistence permission when available. These estimates include cached application assets and are not an exact ledger size. Diagnostics do not repair or write records. Existing finance integrity validation, v1–v9 backup migration, atomic validated restore, stale-preview checks and encrypted backup remain unchanged. Use a trusted current app version and a verified backup if recovery is necessary. Never advise clearing browser site data to fix a database error.

## Quality gate
Independent legacy fixtures for all physical versions 1–11 verify stored records, default categories, integrity and exact store scope. Fault injection verifies rollback after DDL begins, blocked-open late-abort, newer version rejection, malformed schema refusal, versionchange closure and read-only diagnostics. Existing backup/restore and browser/mobile/offline tests remain mandatory; browser smoke verifies physical health panel after actual writes. All test data synthetic.

## Limits
Not an encrypted database, remote synchronization engine, forensic repair utility or guarantee against browser/OS storage loss. Existing valid layout is preserved; a damaged schema is rejected rather than automatically reconstructed. Module 29 will improve user-controlled data portability and recovery workflows. Real-device quota/storage retention remains platform-dependent.
