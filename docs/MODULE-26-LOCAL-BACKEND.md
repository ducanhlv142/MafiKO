# Module 26 — Local backend and provider boundary

V1 retains IndexedDB as the source of truth. The Node runtime on 127.0.0.1:8000 serves static assets and a small versioned API; it never reads or writes the ledger. No new service, framework, paid dependency, or remote listener. The mobile package remains static-only. The API and all server modules are excluded from mobile distribution.

## API v1
All API requests require X-MafiKO-Client: 1 and the canonical loopback Host. Browser Fetch Metadata, if present, must be same-origin. POST additionally requires the exact local Origin, application/json, explicit Content-Length <= 1024 bytes, and no content encoding or chunked transfer. API responses are no-store. These are browser request isolation controls, not identity authentication or protection from a malicious local process.

| Method | Path | Purpose |
| --- | --- | --- |
| GET/HEAD | /api/v1/health | Fixed runtime version, readiness, ledger location, AI disabled |
| GET/HEAD | /api/v1/providers | Provider descriptors and availability |
| POST | /api/v1/providers/probe | Strict object containing only provider ID; diagnostic only |

Provider IDs: local-runtime (available diagnostic), local-rules (disabled until implementation), chatgpt (disabled until authorization). A disabled provider returns 503 with a stable reason. Unknown ID returns 404. No inference proxy, arbitrary URL, shell execution, file access, credential handling or ledger inputs. Provider catalog is immutable internally; callers receive copies.

## Frontend and offline behavior
Overview contains a bilingual local backend panel. Checking is explicit, sends only provider ID and uses a 4-second timeout for each request. Static HTTPS builds do not probe the PC. Static loopback preview and offline runtime failure display unavailable without changing financial data. Service worker does not cache API responses. Existing 12 offline workspaces continue to work.

## Quality gate
Runtime smoke tests cover health, method/headers, no-store, schema, media type, encoding, size limits, disabled providers and server source isolation. Browser test verifies diagnostics online, fail-closed behavior offline and no API on the exported mobile package; existing encrypted transfer and financial regression tests remain.

## Boundaries and follow-up
Module 27 must implement session/authorization boundaries before sensitive actions or OAuth. Module 30 implements eligible account-based inference only after official contract verification; no plan access or token handling is claimed here. Module 31 will implement deterministic rules. Remote backend, database sync and app authentication are deliberately deferred for V1. No credentials or data are sent to an external service.
