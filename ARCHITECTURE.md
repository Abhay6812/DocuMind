# DocuMind architecture

## Current system (audited 2026-12-27)

The repository contains a Cloudflare Worker, a static browser application, and Python PDF preparation and benchmark scripts. The production request path is:

```mermaid
flowchart LR
  Browser -->|POST /api/ask| Worker
  Worker -->|question embedding| WorkersAI[Workers AI BGE small]
  WorkersAI --> Vectorize[Cloudflare Vectorize]
  Vectorize -->|dense top K, optional source filter| Worker
  Worker -->|MMR or similarity| Worker
  Worker -->|evidence prompt| Gemini
  Gemini --> Worker -->|answer and page sources| Browser
  PDFs --> Python[PyPDFLoader + recursive splitter]
  Python -->|authenticated batches| Worker
  Worker --> WorkersAI
  Worker --> Vectorize
```

`cloudflare/src/index.ts` owns HTTP routing and request validation. `embeddings.ts`, `ingestion.ts`, `retrieval.ts`, and `gemini.ts` hold the provider calls. Vector metadata currently contains text, source, page, and chunk index. The Python ingestion script extracts pages, creates deterministic chunk IDs, and uploads batches. The UI and local conversation history are in `cloudflare/public/index.html`.

## Implemented behavior

- Dense 384-dimensional Workers AI embeddings and Vectorize cosine search.
- Optional MMR selection over returned vectors; similarity mode is also available.
- Filename/source filtering in Vectorize metadata.
- Authenticated, bounded JSON chunk ingestion and a Cloudflare rate-limit binding for ask requests.
- Gemini generation with an evidence-only instruction and source/page labels in prompt context.
- Page/source and similarity metadata returned to the existing UI.
- Recursive per-page PDF chunking and stable content-derived chunk IDs.
- Unit tests for MMR, timing fields, API rate-limit handling, and Gemini request behavior.

## Production target architecture

Dense Vectorize and lexical retrieval need a shared authoritative chunk catalog. A Cloudflare D1 catalog with an FTS index is the proposed low-dependency option. It should own tenant/document/version/chunk state and support lexical search; Vectorize remains the dense index. Both retrievers must apply tenant, active-version, and source predicates. RRF combines ranks before optional reranking. A provider interface isolates external cross-encoder inference, which stays disabled until configured and measured. MMR remains an independent optional ranker.

```mermaid
flowchart TD
  Client --> Auth[Identity and tenant middleware]
  Auth --> Query[Validation and optional query contextualization]
  Query --> Dense[Vectorize dense search]
  Query --> Lexical[D1 FTS BM25 search]
  Dense --> RRF[Reciprocal Rank Fusion]
  Lexical --> RRF
  RRF --> Rerank[Optional cross-encoder provider]
  Rerank --> MMR[Optional diversity selection]
  MMR --> Context[Deduplication and bounded context]
  Context --> Gemini[Grounded generation]
  Gemini --> Verify[Verified citation and conservative checks]
  Verify --> Client
  Upload --> Parse[Page parser and configurable chunker]
  Parse --> Jobs[Idempotent resumable ingestion state]
  Jobs --> D1
  Jobs --> Vectorize
```

## Deployment boundary

The current Worker only binds Workers AI, Vectorize, assets, and a rate limiter. It has no D1, R2, Queue, identity provider, or OCR service binding. The browser has no authenticated user identity. Multi-tenancy, end-user authentication, document lifecycle APIs, durable resumable jobs, and complete BM25 therefore require storage and identity design beyond a local code-only edit. Do not represent the current public demo as tenant-isolated. Provisioning or migrating Cloudflare resources requires deployment-owner action and is not performed by repository changes.
