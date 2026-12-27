# Changelog

## Unreleased — 2026-12-27

- Added architecture, audit, roadmap, API, security, evaluation, and deployment documentation.
- Added rank-based Reciprocal Rank Fusion as a standalone retrieval primitive; it is not wired to production retrieval because no lexical corpus/index is configured.
- Added bounded Worker JSON body reads, request IDs, no-store and nosniff headers, structured redacted failure logs, and configuration-aware health status.
- Added duplicate removal and a character-bounded context builder in the ask path.
- Added expandable supporting-passage previews to source cards in the existing UI and browser history.
- Added model citation markers resolved to retrieved source/page/chunk metadata, with a conservative insufficient-evidence fallback for invalid or absent markers.
- Added a Gemini request timeout and tests for RRF, citations, and oversized requests.
- Added a five-case page-level smoke dataset and standard ranking metric calculations; these are explicitly limited page proxies, not a representative quality benchmark.
- No live deployment, online benchmark, or Cloudflare resource migration was performed.
