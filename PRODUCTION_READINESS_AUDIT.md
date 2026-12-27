# Production readiness audit

Audit date: 2026-12-27. Scope: all tracked application and configuration files, excluding generated dependencies, virtual environments, and local PDF data. This is a source review; it is not a penetration test or live-service health check.

## Findings by priority

| Priority | Finding | Evidence / impact |
|---|---|---|
| P0 | No end-user authentication or tenant boundary | `/api/ask` is public and Vectorize metadata has no tenant ID. Any caller can query the shared corpus; source filtering is not authorization. |
| P0 | Document lifecycle is absent | Only vector upsert exists. There is no document registry, deletion, replacement transaction, active-version predicate, or orphan cleanup. |
| P2 | Health endpoint checks configuration, not dependency reachability | `/api/health` now reports missing configuration, but does not probe Workers AI, Vectorize, or Gemini. |
| P1 | Retrieval is dense only | `retrieveChunks` uses Vectorize query. There is no lexical index, BM25, RRF, or cross-encoder. MMR is the only reranker and is applied to dense candidates. |
| P1 | Citation verification is structural only | Model markers are mapped to retrieved source/page/chunk metadata and unknown markers fail closed. There is no claim-to-evidence entailment check or controlled regeneration. |
| P1 | Ingestion is batch-only and only partially recoverable | Script now retries transient batch failures; it has no durable checkpoint/job status and still uses IDs scoped to source path/page/index/text rather than document/version identity. A full rerun is safe but reprocesses every chunk. |
| P1 | Secret rotation and automated leak detection are undocumented | `.env` is ignored and is not tracked in the current Git history. Worker secrets are required, but no automated secret scan or rotation process is documented. |
| P2 | Context uses a character cap, not a model token budget | Duplicate passages are removed and context is capped at 18,000 characters. Token usage is not measured, and the character limit is only an approximation of provider context use. |
| P2 | Parsing is text-only | PyPDFLoader extracts text; scanned-page OCR, heading metadata, and table-specific parsing are not implemented. |
| P2 | Observability is partial | Request IDs, stage timings, and redacted structured events are now present. There is no token accounting, per-tenant metrics, or dependency health probe. |
| P2 | Browser history is local-only | Conversation history is stored in the browser, not authenticated or synchronized. Source passage previews now render from retrieved text; document management and ingestion progress APIs remain absent. |
| P2 | Evaluation coverage is small | The benchmark has five manually page-labeled questions and now calculates ranking metrics over unique document-page pairs. It has no chunk-level gold labels, claim-level faithfulness, or before/after comparison. |
| P3 | Python package scaffold is incomplete | `src/rag/__init__.py` only prints “Hello from rag!” and has no relation to the production Worker path. |
| P3 | Documented measured results are historical | README includes a 2026-12-25 live smoke profile. It is explicitly small and must not be presented as a current or representative benchmark. |

## Existing controls worth preserving

- Strict TypeScript and schema-like checks for chunk fields, top-K bounds, question length, and JSON validity.
- Bearer token required for ingestion; no API key is embedded in source.
- Cloudflare rate limiter on `/api/ask`, with fail-closed behavior when unavailable.
- PDF page metadata and deterministic chunk IDs.
- Evidence-only Gemini system instruction explicitly treats excerpts as untrusted data.
- Browser-side answer rendering includes escaping before Markdown presentation (verify on future UI edits).
- Existing tests cover several API and retrieval behaviors.

## Assessment

Current state: **research demo / not production-ready for private or multi-user documents**. The P0 items block a defensible multi-tenant production claim. The current code can remain useful for a single shared demo corpus. Before exposing private corpora, add backend identity and tenant-scoped storage/indexing, then validate migration and deletion behavior against deployed resources. No runtime tests or live checks are claimed by this audit.
