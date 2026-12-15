# MafiKO

## Excel exchange v2

- Transactions and Transfers use the header `Số tiền (Excel v2)` in column 7. Amounts are exact decimal text in major currency units; IDs are retained. Accounts also uses exact decimal text for opening balances.
- Older workbooks with `Số tiền` in both sheets remain importable as numeric integer minor units (within the conservative 15-digit numeric-cell limit). Mixed or unknown headers are rejected.
- Financial reports use numeric cells when the minor-unit value fits the 15-digit precision budget; larger values are text to prevent rounding. Text amounts do not participate automatically in Excel SUM formulas.
- Import only adds Transactions and Transfers, requires existing referenced accounts/categories, and does not overwrite matching IDs with changed content. JSON backup remains the complete restore format.
- Database v7 and JSON backup v5 are unchanged. Additional currencies are not enabled by this checkpoint.


## JSON backup migration and restore

JSON backup v5 is independent of IndexedDB schema v7. Supported legacy backups migrate sequentially v1 → v2 (budgets) → v3 (loans/payments) → v4 (savings/movements) → v5 (categories). Existing amounts and IDs are unchanged. Missing required stores, unsupported versions and nonempty newer stores under an older declared version are rejected. Restore revalidates the complete migrated payload before starting a write transaction. The web preview records the current ledger snapshot, and restore compares all stores within the same write transaction to prevent overwriting changes made since preview. Export a separate JSON backup before replacing your ledger. No schema or backup version change in this checkpoint.


## Import identity and idempotency

CSV v3 and Excel rows with original IDs use exact identity scoped by record type. Equal ID and content are duplicates; equal ID and different content is a conflict that blocks the entire import. Legacy rows without IDs use category-aware occurrence matching: each existing matching record can suppress at most one incoming row. Identical rows in a new file are preserved; repeating the same complete file is a no-op after a fresh preview. Legacy matching is heuristic and cannot distinguish independently created identical records. Formula-escaped legacy notes may also be ambiguous. Mixed Excel files reserve existing records matched by stable IDs before legacy matching. Web CSV and Excel commits check the preview snapshot inside the write transaction; stale previews require re-selection. JSON backup v5 and database v7 are unchanged.


## Multi-currency activation (17A.8F)

The registry enables VND, JPY, USD, EUR, GBP, CNY, KRW, SGD, THB, AUD, CAD, CHF, HKD and KWD. All financial amounts remain safe integer minor units. Input uses a decimal point and rejects unsupported precision; reports and Excel convert per currency. Net worth is grouped by currency, never summed across currency codes. Transfers require matching currencies; no exchange rate or FX conversion is introduced. Existing VND/JPY records require no rescaling or database migration. JSON backup v5, IndexedDB v7, CSV v3 and Excel v2 remain unchanged; older application builds that only allow VND/JPY cannot restore backups containing newly enabled currencies. Savings UI and FX conversion are separate future work.


## Record metadata contract (17A.9A.1)

All nine persisted record types can carry optional UTC ISO timestamps `createdAt` and `updatedAt` (millisecond precision, trailing Z). They are independent of financial effective dates. When creation time is known, update time must also be known and not earlier. Legacy records may omit both, or have only a known update time. Backup validation rejects malformed or reversed timestamps; JSON round trips preserve known metadata. Existing record replacements retain stored metadata. No migration, DB version change, or backup version change is required. Automatic timestamp stamping is intentionally deferred to 17A.9A.2, when all write commands and regression fixtures will be upgraded together. Revision counters and audit history are separate work; timestamps are not concurrency tokens. CSV/Excel remain financial exchange formats, not complete metadata backups.


## Automatic record metadata and revisions (17A.9A.2 / 9B)

Every new interactive or CSV/Excel-inserted financial record is stamped at the persistence boundary with UTC `createdAt`, `updatedAt`, and revision 1. Updates retain original creation metadata, advance revision, and never move the update timestamp backward. Restored JSON records retain their original metadata; legacy creation dates stay unknown. Optimistic checks compare the complete record including revision independent of object property order. Import/restore previews compare record sets by ID. Callers must re-read persisted records before a subsequent update/delete. Revision detects ordinary ABA edits; full backup rollback and delete/recreate are not yet covered by a durable ledger generation token. Default seeded categories and savings records without write commands remain legacy-compatible.
