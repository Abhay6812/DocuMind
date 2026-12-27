# Security notes

## Current deployment model

The ask endpoint serves a shared public demo corpus. It has IP rate limiting but no end-user authentication, roles, or tenant IDs. Do not put confidential documents in this deployment. Source filters are query filters, not access controls.

Ingestion uses a bearer token from the Worker secret `INGEST_TOKEN`. Configure it with Wrangler secret management and keep local `.env` untracked. Rotate the token if exposed. Never put `GEMINI_API_KEY` or `INGEST_TOKEN` in browser assets, source control, or logs.

## Implemented controls

- Bounded JSON body reads, question/chunk validation, and bounded top-K.
- Ingestion bearer authentication, rate limiting, no-store response headers, request IDs, and redacted structured error logs.
- Retrieved passages are labeled as untrusted evidence in the Gemini instruction. Model citation markers resolve only against the current retrieved results; unknown markers fail closed.
- Context is deduplicated and limited to 18,000 characters.

Citation validation checks metadata integrity, not proof that a passage supports each claim. Prompt injection resistance is not guaranteed.

## Required before private multi-user use

Add verified server-side identity, role checks, and tenant-scoped document and chunk records. Derive tenant identity from verified credentials, never from request JSON. Apply tenant and active-version filters to dense search, lexical search, context, caches, deletion, and previews. Add cross-tenant integration tests before accepting private documents. A shared client identifier or IP address is not a tenant identity.

The browser app is same-origin, so no cross-origin policy is currently needed. If another browser origin is added, configure a narrow explicit allowlist and credential policy.
