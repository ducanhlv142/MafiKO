# MafiKO — Current release roadmap

Updated 22 December 2026. The earlier cost-aware plan is preserved below for decision history. Current implementation uses hybrid local-first architecture: IndexedDB guest mode, account-bound desktop SQLite and optional encrypted Supabase snapshot transport. No mandatory service purchases. The source-level RC is not a stable release.

| Stage | RC scope |
| --- | --- |
| 1–21 / 17A | Finance domain and browser workflows |
| 22–26 | UI, responsive PWA, offline, security, loopback runtime |
| 27 / 27B–D | Diagnostic session, local account, experimental cloud identity, session security |
| 28 / 28B.1–5 | Schema, SQLite workspace, finance commands and recovery |
| 28C–D | Experimental PostgreSQL/RLS and session-bound cloud access |
| 29 / 29B–D | Verified migration, manual sync and conservative merge |
| 30 | Workspace-aware AI preview/manual handoff; direct ChatGPT prototype |
| 31 | Local deterministic reminders |
| 32 | RC packaging, audit, Windows and static package checks, user acceptance |
| 33 | Experimental mobile cloud identity and encrypted sync |
| 34A | Opt-in SQLite ledger vault, verified safety backup and per-session unlock |
| 35A | Opt-in desktop Turnstile Siteverify and separate Supabase OTP CAPTCHA token |
| 34B | Opt-in encrypted mobile account device vault |
| 36A–C | Local TOTP/recovery codes, native cloud TOTP, independent backup authenticator/device removal |
| 36D | Desktop OAuth staged callback, same-origin completion, cancellation and replay protection |
| 37 | Production JS minification, pinned public asset inventory/hash gate, secret heuristics and complete package verifier |
| 38 | Hosted asset/HTTP and public provider acceptance gates; actual empty-project MFA/RLS/CAS probe and owner-controlled free deployment workflow |
| 39 | Next generation experience: design system, theme engine, layered dashboard, MafiKO Mind, Calm Mode, AI companion architecture ([details](NEXT-GENERATION-ARCHITECTURE.md)) |
| 35B / 38 (remaining) | Live Google OAuth/CAPTCHA, actual HTTPS deployment, real-device authenticated sync, independent security review and stable distribution decision |

**Module 41 (24 December 2026):** Google accounts become the main sign-in, with a separate browser ledger per person and automatic encrypted sync. The password-based SQLite workspace stays available but is no longer developed. Live acceptance is pending.

Release tiers: local RC first; experimental Google/email/Supabase and direct AI require separate live acceptance. Mobile static PWA is independent; the experimental mobile HTTPS account workspace, encrypted manual sync and Authenticator UI are implemented, but live Google/provider configuration and real device acceptance remain open. Automatic sync, durable notifications, native store distribution, full account-workspace parity, paid integrations and OS-backed at-rest encryption are deferred or separately gated. See [release readiness](RELEASE-READINESS.md) for actual evidence and outstanding gates.

---

## Historical decision record (15 December 2026)

Decision baseline: 15 December 2026. Personal, non-commercial, local-first project. Preserve the existing financial engine and module identifiers. V1 must work without mandatory new service purchases or a payment method. Existing hardware, connectivity and ChatGPT subscription are outside the incremental software-service budget. Free tiers may have quotas and may change; do not design core availability around them.

## V1 scope

| Module | Decision | Mandatory additional service fee |
| --- | --- | --- |
| 22 | Finish UI acceptance, motion, localization, usability | None |
| 23 | Mobile-compatible app, PWA-first; optional local Android test build | None for web/local development; defer paid distribution |
| 24 | Offline app shell, versioned cache and safe updates | None |
| 25 | Local security/privacy, dependency audit, backup protection, consent and threat model | None |
| 26 | Local Node runtime and provider interfaces; no hosted server required | None |
| 27 | Local session/security boundaries when needed; optional ChatGPT OAuth for AI, no mandatory app account | None for local implementation |
| 28 | Keep IndexedDB; remote database deferred | None |
| 29 | Manual JSON backup/restore between devices; no automatic sync promised | None |
| 30 | Optional ChatGPT plan integration using official Sign in with ChatGPT if eligible; otherwise local rules/manual ChatGPT handoff | No mandatory API purchase; existing plan limits apply |
| 31 | Deterministic local rules, reminders while app is running, AI suggestions with user confirmation | None for local rules; AI conditional on plan |

Reorder implementation by dependencies: finish 22, harden local security (25), complete PWA/offline (24) and mobile delivery (23), then build the local provider/session boundaries (26/27) before the optional AI proof of concept (30) and local automation (31). Remote portions of 26–29 are deferred. A new local backend must retain the existing browser origin or provide an explicit, tested migration path. Mobile PWA requires a secure context and a reachable distribution origin; 127.0.0.1 on a phone is the phone itself, not the PC. Decide the mobile installation method without exposing the financial server publicly. Manual cross-device backup copies contain sensitive information.

## V2 — opt-in features with possible costs

- Managed backend, always-on remote hosting, hosted database, cloud storage, multi-device automatic sync, remote authentication and email/SMS delivery. Free/self-hosted options exist; paid hosting and operation are not mandatory for V1.
- App Store/Google Play distribution, signing/verification arrangements and any required developer membership. Native development itself is not necessarily paid.
- Metered AI APIs, third-party OCR/document extraction, bank integrations, paid market/FX feeds and cloud agents.
- Domain names, commercial assets or hosted monitoring where genuinely needed.

Do not create a paid account, turn on metered billing, add payment details or silently switch to paid APIs. If an external service cannot be implemented within the no-extra-fee constraint, document the blocker and postpone that capability. Existing GitHub Actions usage is subject to the repository's allowance; do not assume unlimited free CI.

## AI architecture decision: account-based, optional, fail closed

OpenAI's official Sign in with ChatGPT documentation describes eligible plan-based requests for open-source and locally hosted clients. This is distinct from ordinary API-key billing. An eligible Plus/Pro account may authorize plan usage for supported requests; eligibility, allowed models, quotas and credits must be checked at runtime. Account sign-in by itself is not proof of inference permission.

The V1 design is a local AI adapter behind the Node/desktop runtime, not browser cookie scraping or automated operation of the ChatGPT web UI. Validate the actual integration before calling it supported.

1. Use the documented OAuth flow, system browser, PKCE, state/nonce, stable host ID and separate account registrations. Check ID-token validity and actually granted plan-usage scopes.
2. Keep credentials in protected local runtime storage, preferably OS credential storage. Never include them in financial backups, IndexedDB, browser localStorage, Git, logs or URLs (except protocol-defined authorization fields). Allow disconnect and revoke.
3. Discover permitted models; use eligible Responses API requests according to the official contract. No API key fallback, automatic purchase of credits or bypass of usage limits. Stop on missing permission, exhausted allowance or unsupported model; show status and leave the core working.
4. Separate financial data access from inference. Show a preview of minimized/redacted information and obtain explicit consent before sending. Do not transmit the whole ledger by default. Disable AI by default and keep it optional.
5. Validate model output and present changes as proposals. Require confirmation and route writes through existing finance services; never let the model alter balances or bypass validation directly.
6. No implicit access to existing ChatGPT conversations, memories, custom instructions or the identity of a particular chat assistant. MafiKO needs its own assistant instructions and explicitly provided context. A local rules engine and manual export/prompt handoff remain alternatives.
7. Acceptance gate: real eligible-account authorization, one supported request, quota/denial handling, sign-out, no paid fallback, redaction, and tests that offline finance still works. Until tested, mark integration planned.

### Official references (reviewed 2026-12-15)

- [Sign in with ChatGPT quickstart](https://developers.openai.com/siwc/quickstart)
- [ChatGPT plan usage for local/open-source clients](https://developers.openai.com/siwc/token-sharing-open-source)
- [Accounts and credential security](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
- [ChatGPT and API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform)
- [Apple developer membership](https://developer.apple.com/help/account/membership/programs-overview/)
- [Google Play developer registration](https://support.google.com/googleplay/android-developer/answer/6112435)

### Account ownership clarification

Each person connects their own eligible OpenAI/ChatGPT account through the official authorization flow. Do not embed the project owner's credentials or share tokens between users. Finance-only mode never requires sign-in. Separate local AI profiles, explicit account switching and revocation are required. Being signed into ChatGPT in the browser may simplify the authorization screen but does not grant MafiKO access automatically.
