# Next Generation Experience — architecture

Module 39. Baseline: main `c0eef36` (570 tests). The ledger, its calculations, IndexedDB v11, SQLite schemas, backup formats, authentication, MFA, CAPTCHA and RLS are unchanged.

## Repository audit

| Finding | Decision |
| --- | --- |
| Strong finance domain, strict asset inventory, offline worker, security suites | Reuse as is. New files join the same pinned inventory and digest checks |
| `app-shell.css` / `dashboard.css` held successive layers overriding each other | Consolidated once into tokens, shell, themes and motion; selectors used by controllers kept |
| Dashboard controller mixed queries, words and drawing in one file | Words, layout, charts and awareness split out; the finance query is untouched |
| Themes hard-coded Christmas in CSS, runtime and pre-paint script | Registry plus one palette block per mode |
| SVG chart text scaled with the viewport and became unreadable on phones | Charts draw at real pixel width |
| Controllers live in `src/storage/*-browser.ts` | Kept: the boot script only accepts that path. New controllers stay thin |
| Account workspace has less functionality than the browser workspace | Not addressed here. See limits |

## Layers

```text
src/domain/calendar/       Vietnamese lunar calendar (UTC+7)
src/domain/planning/       Cash-flow description, projection, what-if scenarios
src/domain/mind/           Journal model, validation, insights, authored questions
src/application/queries/planning.ts     Single basis for "months covered"
src/application/assistant/companion.ts  AI modes, scopes, guardrails, consent, provider port
src/infrastructure/indexeddb/mind-repository.ts  Separate database, CAS, optional encryption
src/presentation/themes/   Theme registry and original SVG scenes
src/presentation/charts/   Interactive series chart
src/presentation/dashboard/  Layers, arrangement, awareness widgets
src/presentation/mind/     One file per MafiKO Mind section
frontend/styles/           themes, app-shell (tokens and components), dashboard, mind, motion
```

Domain modules have no DOM or storage access. No runtime dependency was added.

## Design system

- Signature: **waves move, one line does not.** Net worth is drawn as a wave against a still line at the period's starting level; Mind uses the same motif; each feeling is that line in a different state.
- Tokens cover palette, type, space, radius, elevation and motion. `--positive`, `--negative` and `--warning` belong to the light/dark mode only.
- Be Vietnam Pro for text. Its digits are proportional, so amounts use a small tabular subset of Inter. Both are bundled under the [OFL](licenses/FONTS-OFL.txt).
- Surfaces mark things you act on. Reading content sits directly on the page.

## Theme engine

A theme is an entry in `theme-catalog.ts`, a light and a dark block in `themes.css`, and a scene in `theme-scenes.ts`. `[data-season]` also works on any element, so gallery cards show real tokens. `[data-mode]` is the resolved light/dark mode.

Automatic order: Christmas 15–26 Dec, New Year 27 Dec–5 Jan, Tết from eight days before to the 7th day, Sakura 20 Mar–20 Apr, Ocean Jun–Aug, Autumn 15 Sep–15 Nov, otherwise Classic.

`theme-init.js` must finish before first paint and cannot import modules. It holds a generated Tết table for 2026–2060; a test compares it with the runtime on every day of that range. After 2060 only the pre-paint frame misses Tết; the runtime still resolves it.

### Lunar calendar evidence

Implemented from the published rules ([Hồ Ngọc Đức](https://www.informatik.uni-leipzig.de/~duc/amlich/calrules_en.html)) with Meeus astronomy. Tests check twelve published Tết dates, 1985 (a month apart from China), 2007 and 2030 (a day apart), and compare every day of 1990–2050 at UTC+8 with ICU. The five differing months all have a new moon within minutes of midnight; for 2027 and 2030 the published dates agree with this module, not ICU.

## Dashboard

Three layers, one visible at a time. Essentials (overdue, due within seven days, exceeded budgets) sit above the layers and ignore both arrangement and Calm Mode. The arrangement is a local preference of widget ids; the due list cannot be hidden.

Projection repeats the average, lowest and highest recorded month. It states the three numbers and the basis, needs three complete months, and says it is not a forecast.

## MafiKO Mind data

| Question | Answer |
| --- | --- |
| Where | IndexedDB `mafiko-mind` v1, one record with a revision |
| Link to the ledger | Optional transaction id only. No amounts are copied |
| In ledger backups, cloud sync, AI preview | No |
| Encryption | Optional AES-256-GCM, PBKDF2-SHA256 600,000 iterations, reusing the reviewed vault code. Associated data binds ciphertext to its revision |
| Key lifetime | One page. Reloading or changing page locks it again |
| Concurrency | Compare-and-swap; the second window is asked to save again |
| Damage | Reported, never replaced by an empty journal |
| Account workspace | Mind opens, but never reads the browser ledger there |

Not modelled, on purpose: scores, diagnoses, inferred traits, streaks, reminders.

## AI

`CompanionProvider` is the single exit. `deliverPrompt` requires a consent whose digest matches the exact text. Only a manual copy provider ships, and it makes no network request. Modes restrict scopes: the analyst cannot receive personal writing. Guardrails are instructions to a model, not enforcement; what the code enforces is which data can enter the text and that nothing leaves without consent.

The earlier experimental ChatGPT panel is unchanged and separate.

## Startup recovery

During testing, one module request was cancelled by Chromium in 5 of about 30 browser suite runs, leaving the page on its startup error. About 380 repeated first-run activations and 880 navigations did not reproduce it, so the root cause is **not established**. The boot script now reloads once when a module fails to load; a second failure shows the existing notice. The experience suite prints any retry that happens on its own.

## Known limits

- Without encryption, anyone using the same browser profile can read the journal.
- Blur in Calm Mode is for the screen. It does not remove amounts from the page or from a screen reader.
- An erased journal may remain in browser or disk backups.
- Mind is per browser profile and does not sync.
- Cross-document transitions, `::details-content` animation and `interpolate-size` fall back to instant changes where unsupported.
