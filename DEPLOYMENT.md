# Deployment

## Local checks

Install Node dependencies with `npm ci`, then run `npm run typecheck` and `npm test`. Local Worker development uses `npm run cf:dev`; configure `GEMINI_API_KEY` and `INGEST_TOKEN` as local values without committing them.

## Cloudflare

Current bindings are in `wrangler.jsonc`: Workers AI, Vectorize `rag-docs`, the rate limiter, and static assets. Set secrets using Wrangler, then deploy with `npm run cf:deploy` only after reviewing the target account and configuration. Deployment was not performed by this change.

The health endpoint checks binding/secret configuration only. It does not establish that Gemini, Vectorize, or Workers AI are reachable.

## Data and operating limits

PDF parsing and chunking run locally in `scripts/ingest_pdfs.py`; it uploads chunks to the Worker with bounded retry for transient failures. There is no durable checkpoint, so a full rerun reprocesses chunks (deterministic upsert IDs make this safe). The Worker accepts at most 32 chunks per batch, 5,000 characters per chunk, and a 1 MB request body. Indexed vectors have no tenant, document version, or lifecycle registry. Do not use this deployment for private multi-tenant data.

No third-party service or dependency was added. D1, identity, OCR, and external cross-encoder provisioning remain future deployment work.
