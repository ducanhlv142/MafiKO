# Module 30 — AI integration (partial, live acceptance pending)

## Implemented
- Dashboard manual handoff: user selects topic, locally validates ledger and generates a read-only preview of aggregate currency totals and record counts. No identifiers, notes, raw ledger, credentials or preferences. Counts do not establish spending patterns. User reviews and explicitly enables copy; opening ChatGPT does not transmit the preview. No network requests by the feature; user manually pastes. Amounts remain sensitive. No automatic ledger writes.
- Experimental local terminal proof: npm run ai:probe. Official Sign in with ChatGPT dynamic registration or reuse of saved client ID, stable host identifier, state, nonce, PKCE, loopback callback, RS256 ID-token verification against official JWKS, granted plan scopes, account-specific model catalog and one explicit synthetic streamed request. No API-key fallback. No actual financial input. The terminal shows the authorization URL for the user's system browser. Uses existing ChatGPT plan/available credits subject to eligibility and limits; set account/app limits before use. Does not purchase anything.
- Tokens stay in process memory and renewable-session revocation is attempted on exit. Only opaque host ID, issued client IDs and hashes of validated subject IDs are stored outside the repository in ~/.mafiko-ai/registrations.json, with owner-only mode on Unix; Windows inherits OS account ACLs. No persistent access/refresh/ID tokens. This prototype requires new authorization on each run, with account registration choice. No refresh flow, automatic retries, OS credential vault, live account switching in UI or remote AI endpoint. If revocation is not confirmed, disconnect from ChatGPT Settings. Local malware/compromised device is outside boundary.
- Mock contract tests verify PKCE, state, ID token claims/signature, scopes, models and completed stream; no OpenAI account is used in CI.

## Acceptance gap
Real authorization and a supported completed inference must be tested by an eligible user on their own device. A successful mocked test does not establish live eligibility or cost. In-app automatic inference is intentionally disabled until real consent, account binding, protected credential lifecycle and validated scope/limits are verified. Manual handoff remains functional on desktop/mobile. No access to prior ChatGPT chats/memory. Module 30 is not fully accepted as direct in-app AI.

Official references:
https://developers.openai.com/siwc/token-sharing-open-source/sign-in
https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions
https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
https://auth.openai.com/.well-known/openid-configuration
