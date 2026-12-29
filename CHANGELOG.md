# Changelog

## Unreleased — Next Generation Experience (Module 39)

No change to finance calculations, database versions, backup formats, sync, authentication or runtime dependencies.

### Added

- `Phat-hanh.bat`: the owner builds, verifies and publishes the web version to Cloudflare's free plan with a double click (`docs/PHAT-HANH-WEB.md`).
- Installable offline Android and iPhone apps, built and tested in CI (`docs/MODULE-40-PHONE-APPS.md`).
- Google accounts: each person has their own full-featured ledger on every device, encrypted before it is synced. Guest use stays available and an existing ledger can be copied in. Off until the owner adds a publishable key (`docs/CAU-HINH-GOOGLE.md`).
- Automatic sync with safe merging. A real conflict changes nothing until the person chooses, and the other version is kept encrypted.
- **MafiKO Mind**: check-in, decision journal with an optional pause, values, resilience scenarios, reflection space, and an AI companion that prepares text for manual sharing. Separate database, optional encryption, export, import and erase.
- **Calm Mode** on every page. Debts, due dates and warnings are never softened.
- **Theme engine**: ten themes with independent light and dark palettes, original artwork, preview before applying, decoration and motion switches, automatic dates including Tết by the Vietnamese lunar calendar.
- **Dashboard** in three layers with movable widgets, essentials that cannot be hidden, charts readable by pointer, touch and keyboard, stability figures and a transparent projection.
- Bundled Vietnamese typeface and tabular figures.
- `npm run check:experience`: browser suite for all of the above, 320px to 4K, offline and network isolation.

- Import of any table: bank statements, own Excel or CSV files, or cells pasted from a spreadsheet. Columns are recognized and can be corrected, every row is reviewed, likely duplicates are left out, and a whole import can be undone. Files are read on the device only. Files exported by MafiKO keep their exact import.
- Wallets can be renamed, frozen, closed, reopened, written off as lost, or deleted when they were never used. A frozen or closed wallet keeps its history and refuses new records.

### Changed

- Transactions: one entry card for expense, income and transfer; history of all wallets grouped by day, in pages, with filters and totals; editing in one dialog, including moving a record to another wallet; undo after saving or deleting; links open the list already filtered.
- Amount fields group digits while typing and understand `45k`, `1tr5`, `1.500.000`. Input that could mean two amounts is still refused.
- Budgets can include sub-categories. This is an option on each budget: earlier budgets keep their results. Last month's budgets can be copied in one step.
- A recurring bill can be posted with a different amount for that occurrence only. A posted record without a note carries the schedule's name.
- Loans, savings, budgets, goals and schedules are shown as cards that fit any width. Goals can be topped up without working out the new total.
- A wallet can be matched to its real balance: the difference becomes one ordinary record after a confirmation. A missing category can be created from the entry form.
- Import, encrypted backup and restore are folded away on the Accounts page; links to them open the right one. An app left open overnight moves on to the new day.
- The change log says what changed in plain words; raw data stays one click away.
- Results written off screen appear briefly at the bottom of the page.
- MafiKO Mind saves category links in place: the list stays open and in position, sub-categories sit under their main category, and confirmations fade out.
- Category pickers show main categories first and open sub-categories on demand, with search that ignores accents. The category list folds the same way and its buttons are no longer cut off.
- Every yes/no question uses MafiKO's own dialog: it names the record and amount, says what can be undone, and gives focus to the safe choice before anything destructive.
- Stylesheets consolidated into tokens, themes, shell, dashboard, Mind and motion.
- Mobile tab bar shows Mind in place of Budgets; Budgets is under More.
- System, account, reminder and AI panels on the dashboard are grouped in one section. The offline panel opens by itself only for an update or an error.
- Automatic theme now also covers New Year, Tết, spring, summer and autumn. Saved Classic and Christmas choices are kept.

### Fixed

- Date fields no longer widen the dashboard and transaction pages on iPhone.
- Google sign-in in the browser could never contact the provider ("Illegal invocation"); only mocked tests had passed.
- A single lost module request no longer leaves a page unusable: it reloads once, and a repeated failure is still reported.
- Pages no longer jump while starting on desktop.
- Accessible names for the search and language buttons and the CSV and Excel file inputs.
- Edit and delete buttons in transaction history now meet the 44px touch size on phones.
