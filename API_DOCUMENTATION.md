# API documentation

The Worker returns an `X-Request-ID` header and matching `requestId` response field. JSON responses are marked `no-store`.

## `POST /api/ask`

Public in the current demo configuration and rate-limited by client IP. Request JSON is capped at 16 KiB; question text is capped at 2,000 characters.

```json
{"question":"What does the paper say about retrieval?","topK":4,"mode":"mmr","source":"paper.pdf"}
```

`topK` is clamped to 1–10. `mode` is `mmr` (default) or `similarity`. `source` is an optional exact filter. Success includes `answer`, `sources` with source/page/chunk ID/support text, validated `citations`, `citationValidation`, `retrievalMode`, and timing fields. Invalid citation markers use the insufficient-evidence response. Metadata validation confirms that a source/page/chunk was retrieved; it does not establish semantic entailment.

## `POST /api/ingest`

Requires `Authorization: Bearer <INGEST_TOKEN>`. Request body is capped at 1,000,000 bytes and accepts 1–32 chunks. Each chunk has a 64-character lowercase SHA-256 `id`, non-empty `text` (maximum 5,000 characters), `source`, positive one-based `page`, and non-negative `chunkIndex`. Repeating the same IDs is an idempotent Vectorize upsert. There is no document registry or superseded-vector cleanup.

## `GET /api/health`

Returns `configured` if required bindings and Gemini secret are present, otherwise `degraded` (503). This checks configuration only, not upstream reachability.

## Errors

Invalid JSON returns 400; oversized JSON returns 413; invalid ingestion token returns 401; rate limit returns 429; missing configuration returns 503; provider failures return 502. Provider details are not sent in error bodies. Correlate errors using request IDs in Worker logs.
