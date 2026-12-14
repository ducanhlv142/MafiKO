# MafiKO

## Excel exchange v2

- Transactions and Transfers use the header `Số tiền (Excel v2)` in column 7. Amounts are exact decimal text in major currency units; IDs are retained. Accounts also uses exact decimal text for opening balances.
- Older workbooks with `Số tiền` in both sheets remain importable as numeric integer minor units (within the conservative 15-digit numeric-cell limit). Mixed or unknown headers are rejected.
- Financial reports use numeric cells when the minor-unit value fits the 15-digit precision budget; larger values are text to prevent rounding. Text amounts do not participate automatically in Excel SUM formulas.
- Import only adds Transactions and Transfers, requires existing referenced accounts/categories, and does not overwrite matching IDs with changed content. JSON backup remains the complete restore format.
- Database v7 and JSON backup v5 are unchanged. Additional currencies are not enabled by this checkpoint.
