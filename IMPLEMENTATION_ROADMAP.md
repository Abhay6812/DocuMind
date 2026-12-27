# Implementation roadmap

This plan preserves the Worker and existing UI. Priority is based on security and data integrity before retrieval quality.

## Stage A — repository-contained, reviewable changes

1. **P0: Honest operational boundaries and bounded API input.** Keep current demo routes working, add explicit body caps, request IDs, stable error responses, and a dependency-aware health response that distinguishes configured bindings from actual dependency checks.
2. **P1: Retrieval foundation.** Define modular dense, lexical, fusion, and reranking interfaces. Implement RRF as a pure rank-based module and tests. Keep current dense/MMR behavior as a supported path. Do not claim BM25 works until a persistent lexical corpus/index is bound and populated.
3. **P1: Grounded response boundaries.** Build deduplicated, bounded context from verified returned metadata; add citation parsing/validation against retrieved source/page/chunk IDs; provide conservative fallback for invalid citations. This is structural validation, not semantic proof.
4. **P1: Ingestion reliability.** Bounded retries with exponential backoff and jitter for transient HTTP/network errors are implemented. Durable progress/checkpoint reporting remains; deterministic IDs make full reruns safe but not efficient.
5. **P2: Evaluation harness.** Add a separately versioned dataset format and offline metric functions for Recall@K, Precision@K, MRR, NDCG, and Hit Rate. Generation metrics that require annotation or a judge remain explicitly unmeasured until a suitable dataset/provider is supplied.
6. **P2: Documentation.** Document current capabilities, deployment requirements, threat model, API contract, and gaps. Do not copy historical benchmark values as newly measured results.

## Stage B — Cloudflare account resources and identity design

1. Provision D1 and create document, version, chunk, ingestion-job, and FTS tables with tenant-scoped indexes.
2. Choose and configure an identity provider (Cloudflare Access or an application identity provider) and verify signed identity server-side. Define roles and tenant derivation; never accept tenant IDs as authorization claims from request JSON.
3. Backfill existing vectors with tenant/document/version metadata and build the lexical index. Use dual-read validation before switching retrieval; retire old vectors only after verification.
4. Implement replacement/deletion as a recoverable state machine: mark version inactive, remove vectors in bounded batches, remove lexical rows, then finalize registry state. Reconcile incomplete jobs.
5. Add authenticated document listing, deletion, and source preview, plus tenant-specific quotas and cache keys.

## Stage C — quality, reliability, and performance

1. Benchmark dense-only against dense+BM25+RRF on a held-out dataset with expected chunk IDs and page labels.
2. Evaluate a hosted cross-encoder provider behind a timeout/cost boundary; compare relevance metrics and latency before enabling it. Keep MMR configurable.
3. Add optional query contextualization/multi-query behind explicit configuration and evaluation.
4. Add OCR only for pages with low extracted-text yield and after selecting a compatible service/model and retention policy.
5. Add queues or durable job orchestration for large ingestion; report progress and retry state.
6. Add integration, security, and failure-injection coverage against local mocks and staging resources. Run against staging before production deployment.

## Dependencies and service implications

- **D1** is the proposed lexical/document metadata store; it is a Cloudflare service, but requires account provisioning, migration, and ongoing storage/read/write usage.
- **Identity provider** is required for user authentication and tenant isolation. Cloudflare Access can fit a controlled organization deployment; public customer accounts may need a dedicated identity product.
- **Cross-encoder** may require a paid external inference provider or a separate model-serving environment. No provider is selected or enabled until cost, latency, and data handling are reviewed.
- **OCR** may add compute/service cost and needs a scanned-document data handling decision. It is not enabled by the current Worker.

## Current execution boundary

Repository changes can implement pure modules, validation, retry logic, and documentation. They cannot prove tenant isolation or complete hybrid search without configured persistent storage and identity. No production deploy or Cloudflare resource migration is included.
