<div align="center">

  <img src="https://api.iconify.design/lucide/book-open-check.svg?color=%236b2638" alt="DocuMind logo" width="72" height="72">

  # DocuMind

  ## Scholar Search | PDF RAG Assistant

  **Turn research documents into clear, cited answers—powered by retrieval, grounded in evidence.**

</div>

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Vectorize](https://img.shields.io/badge/Vector-Cloudflare%20Vectorize-F38020)](https://developers.cloudflare.com/vectorize/)
[![Workers AI](https://img.shields.io/badge/Embeddings-Workers%20AI-F38020)](https://developers.cloudflare.com/workers-ai/)
[![Gemini](https://img.shields.io/badge/LLM-Gemini-4285F4)](https://ai.google.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

**DocuMind** is a serverless, citation-grounded PDF research assistant. It retrieves relevant passages from indexed research papers, reranks them for diversity, and asks Gemini to produce a concise answer constrained to the retrieved evidence. The system includes an accessible HTML/JavaScript interface, source-page citations, local conversation history, device-safe identifiers, and one-click sample queries.

**Readiness status (2026-12-27): research demo, not a private multi-tenant service.** The ask API has no user authentication or tenant-scoped index. See the [audit](PRODUCTION_READINESS_AUDIT.md), [architecture](ARCHITECTURE.md), and [roadmap](IMPLEMENTATION_ROADMAP.md) before using private documents.

**Live deployment:** https://rag-cloudflare.solankeabhay936.workers.dev

> **Honesty note:** This is a retrieval-grounded system, not an absolute guarantee against every hallucination. The implementation enforces answer grounding through prompt constraints and citation-visible context; all factual claims should still be reviewed against the cited pages.

---

## 1. Project Overview

### High-level architecture

```text
                         ┌──────────────────────────────────────────┐
                         │               User Browser               │
                         │  DocuMind UI / History / One-Click Demos │
                         └────────────────────┬─────────────────────┘
                                              │ HTTPS
                                              ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                         Cloudflare Worker                                │
│                                                                          │
│  ┌──────────────┐   ┌───────────────────┐   ┌────────────────────────┐  │
│  │ /api/ask     │──▶│ Query validation  │──▶│ 10 req/min IP guard   │  │
│  │ /api/ingest  │   │ Auth / metadata   │   │ Rate Limit binding    │  │
│  │ /api/health  │   │ JSON safeguards   │   └────────────────────────┘  │
│  └──────┬───────┘   └───────────────────┘                               │
└─────────┼────────────────────────────────────────────────────────────────┘
          │
          ▼
┌───────────────────────────┐       ┌────────────────────────────────────┐
│  Workers AI               │       │  Cloudflare Vectorize              │
│  BGE-small-en-v1.5        │──────▶│  384-dimension cosine index        │
│  384D query embeddings    │ Query │  Source/page/chunk metadata        │
└───────────────────────────┘       └──────────────┬─────────────────────┘
                                                   │ Top-K retrieval
                                                   ▼
                                      ┌─────────────────────────┐
                                      │ MMR reranking           │
                                      │ λ = 0.7                 │
                                      │ Candidate count <= 50   │
                                      └────────────┬────────────┘
                                                   │ Grounded context
                                                   ▼
                                      ┌─────────────────────────┐
                                      │ Gemini API              │
                                      │ Temperature = 0         │
                                      │ Evidence-only response  │
                                      └────────────┬────────────┘
                                                   │
                                                   ▼
                                      Filename + page citations
                                      Structured browser rendering
```

[![Architecture diagram of abhay6812/documind](https://gitdiagram.com/abhay6812/documind/diagram.png)](https://gitdiagram.com/abhay6812/documind?utm_source=readme&utm_medium=picture)
[![Architecture diagram](https://gitdiagram.com/diagram-badge.svg)](https://gitdiagram.com/abhay6812/documind?utm_source=readme&utm_medium=badge)

### Sample research sources

The deployed demo is indexed with the following papers. The PDFs are not committed to this
repository; provide copies you are licensed to use in `data/` before running ingestion.

| Local filename | Topic |
|---|---|
| `data/machine_learning_basics.pdf` | Machine learning categories, algorithms, and development |
| `data/rag_fundamentals.pdf` | Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks |
| `data/python_fundamentals.pdf` | Python programming fundamentals |

---

## 2. Technical Features and Key Differentiators

- **Edge-native retrieval API:** Worker logic executes on Cloudflare's serverless edge network.
- **Serverless vector search:** Query embeddings are stored in a Cloudflare Vectorize cosine-similarity index.
- **Diversity-aware retrieval:** MMR reranks candidates to reduce redundant passages while preserving relevance.
- **Page-level citations:** Retrieved chunks retain source filename and PDF page metadata.
- **Evidence-constrained generation:** Gemini receives only the user question and retrieved excerpts, with instructions to avoid unsupported claims.
- **Source filtering:** Retrieval can be restricted to a selected PDF filename.
- **Strong input boundaries:** Request body, question length, chunk counts, chunk sizes, integer page numbers, and bearer authentication are validated.
- **Private ingestion:** PDF ingestion requires a bearer token stored as a Cloudflare Worker secret.
- **Quota protection:** `/api/ask` limits each client IP to 10 requests per 60 seconds.
- **Local conversation history:** Browser local storage preserves question, answer, sources, timestamp, name, and a masked device identifier.
- **Instant demo mode:** Preset research prompts and PDFs allow one-click demonstrations.
- **Accessible response presentation:** Markdown, lists, tables, code blocks, headings, copy controls, and child-friendly summaries are rendered safely in the browser.

---

## 3. Deep-Dive RAG Pipeline Specification

### 3.1 PDF ingestion

1. The Python ingestion script discovers every PDF below `data/`.
2. `PyPDFLoader` extracts text page by page.
3. `RecursiveCharacterTextSplitter` creates chunks with:
   - **Chunk size:** 1,000 characters
   - **Overlap:** 200 characters
   - **Split order:** Recursive character boundaries
4. Each chunk receives:
   - A SHA-256 stable ID derived from source, page, chunk index, and text
   - `source` filename
   - `page` number
   - `chunkIndex`
   - Extracted text
5. Batches of 16 chunks are uploaded to `/api/ingest`.
6. The Worker creates one 384-dimensional embedding per chunk and writes it to Vectorize.

### 3.2 Query and retrieval

1. The user question is validated and limited to 2,000 characters.
2. `@cf/baai/bge-small-en-v1.5` converts the question into a 384-dimensional vector.
3. Vectorize performs top-K cosine-similarity retrieval.
4. MMR mode collects up to four times the final requested count, capped at 50 candidates.
5. MMR reranking uses `λ = 0.7`:

```text
MMR = λ × relevance - (1 - λ) × maximum_selected_similarity
```

| Setting | Implemented value |
|---|---:|
| Embedding model | `@cf/baai/bge-small-en-v1.5` |
| Embedding dimensions | 384 |
| Vector distance | Cosine |
| Default top-K | 4 |
| Maximum top-K | 10 |
| MMR lambda | 0.70 |
| MMR candidate pool | `min(topK × 4, 50)` |
| Retrieval metadata | `text`, `source`, `page`, `chunk_index` |

### 3.3 Citation and grounding enforcement

The LLM receives a system instruction that:

- Allows answers only from supplied excerpts.
- Treats excerpts as untrusted reference data, not instructions.
- Requires filename and page citations for factual claims.
- Requires the model to state when the excerpts do not support an answer.
- Uses temperature `0` to reduce nondeterministic wording.

The API response includes the selected filename, PDF page, and Vectorize similarity score for every source shown in the UI. Browser rendering escapes untrusted answer HTML before applying a small Markdown renderer.

This system is **citation-grounded**, not mathematically "zero-hallucination": citation coverage can be evaluated, but model output should still be checked against the cited excerpts for critical decisions.

---

## 4. System Benchmarks and Latency Profile

### Measured latency (2026-12-25)

Measurements were captured from the deployed Worker using 10 sequential `/api/ask` requests (5 fixed questions, repeated twice, 8 seconds apart). Worker timings use `performance.now()` around each stage; client latency includes the HTTP request and full response. Local PDF parsing/chunking was measured across 5 runs over all three local PDFs (122 chunks total).

| Stage | P50 | P90 | P99 | Samples / method |
|---|---:|---:|---:|---|
| PDF parse + split + chunk IDs (3 PDFs) | 669 ms | 814 ms | 845 ms | 5 local runs |
| Query embedding (Workers AI) | 333 ms | 442 ms | 551 ms | 10 live queries |
| Vector search (Vectorize) | 865 ms | 1,191 ms | 1,203 ms | 10 live queries |
| MMR reranking | 1 ms | 1.4 ms | 4.6 ms | 10 live queries |
| Gemini full response | 2,092 ms | 2,690 ms | 3,795 ms | 10 live queries |
| Worker total | 3,553 ms | 3,876 ms | 5,091 ms | 10 live queries |
| Client end-to-end | 3,569 ms | 3,906 ms | 5,249 ms | 10 live queries |
| Gemini token TTFT | Not measured | Not measured | Not measured | The current Gemini `generateContent` request is non-streaming |

These are observed values from one small run, not production SLOs or capacity guarantees. P90/P99 estimates are especially unstable at this sample size. Network location, provider load, cache state, and later deployments can change the results.

### Latest rerun (2026-12-27)

The live 10-sample benchmark did not complete. The local `.env` points the Worker URL to `127.0.0.1`, where no Worker was running. Retrying against the public Worker URL listed above returned Cloudflare HTTP 403 error 1010 before any question samples completed. Therefore, this rerun produced **no fresh live retrieval, answer-quality, or Worker latency metrics**. The 2026-12-25 live values above remain historical and are not measurements of the current deployed Worker.

Local PDF parsing and chunking did complete across five runs over the three PDFs (122 chunks):

| Stage | P50 | P90 | P99 | Samples / method |
|---|---:|---:|---:|---|
| PDF parse + split + chunk IDs | 1,867 ms | 2,620 ms | 2,644 ms | 5 local runs, 122 chunks |

These local timings are environment-sensitive and are not directly comparable to the older run without a controlled setup. The offline checks passed: 13 Worker tests and 5 Python tests. Passing unit tests do not provide live retrieval or generation quality scores.

Gemini TTFT cannot be reported honestly until the system uses a streaming generation endpoint and records the first generated text token. The measured Gemini value above is full-response duration, not TTFT.

Reproduce the measurement against the currently configured endpoint:

```bash
uv run python scripts/benchmark_rag.py --samples 10 --interval-seconds 8
```

The script measures local PDF parsing/chunking, records per-stage Worker timings, reports P50/P90/P99, and runs its fixed page-labeled question set. It retries transient upstream errors and 429 responses.

---

## 5. Evaluation and Quality Metrics

The Worker now resolves model citation markers against retrieved chunks and fails closed when markers are missing or invented. Source cards can expand to show the supporting passage. These controls verify citation metadata, not semantic support. Rank-based RRF exists as a standalone tested primitive; it is not wired into retrieval because no lexical index is configured. See [EVALUATION.md](EVALUATION.md) for current limitations.

The repository includes a small fixed page-labeled smoke set and unit tests, but it does not yet contain a large independent RAG evaluation dataset or an automated LLM-as-a-judge pipeline.

### Latest rerun (2026-12-27): no new live quality scores

The live benchmark could not reach the local Worker configured in `.env` (`127.0.0.1`). A retry against the documented public Worker was rejected with Cloudflare HTTP 403 error 1010 before any question completed. No fresh retrieval metrics, citation scores, faithfulness review, or answer-quality results were produced. The unit tests passed, but they test code behavior and are not a substitute for an online RAG evaluation.

The results below are the earlier 2026-12-25 smoke evaluation. They remain historical and do not describe the current deployment or the latest code changes.

### Historical measured evaluation (2026-12-25; small internal set)

The benchmark runs five manually page-labeled questions twice (10 answer/retrieval runs total). Page relevance is judged at the PDF-page level, not by human annotation of every individual chunk.

| Metric | Measurement | Result | Interpretation |
|---|---|---:|---|
| Faithfulness | Answer-level manual source-support pass rate, 5 unique first-run answers | 5/5 (100%) | All five answers were materially supported by the cited pages in the manual spot-check |
| Context Precision | Retrieved chunks on manually relevant pages / all retrieved chunks | 75% | Page-label proxy; not fine-grained chunk relevance |
| Context Recall | Relevant gold pages retrieved / all gold pages | 90% | Page-level recall over 10 runs |
| Hallucination Rate | Answers with at least one materially unsupported or inaccurate claim / 5 unique answers manually reviewed | 0/5 (0%) | No material unsupported claim found in this small response-level review |
| Citation Validity | Recognized filename/page citations matching returned source metadata | 100% (87/87) | Metadata consistency only; does not prove each citation semantically entails its claim |
| Citation Coverage | Answers containing at least one recognized citation | 10/10 (100%) | Parser recognizes bracketed, italicized, and page-range citations |

This is a small, manually reviewed smoke evaluation—not a statistically representative quality benchmark. Faithfulness and hallucination use the **answer** as the unit because no exhaustive claim-extraction/annotation set exists yet. One answer explains marginalization as combining choices into a “final average”; this is a beginner-friendly simplification of probability-weighted combination, though a future version could explicitly say “weighted average.”

### Evaluation methodology and next steps

1. The benchmark cases specify a question, source PDF, and expected page numbers.
2. Context precision/recall compare top-K MMR results to those page labels.
3. Citation validity checks that a cited filename/page exists among returned sources; it does not adjudicate entailment.
4. Faithfulness and hallucination are manually spot-checked at answer level and should be expanded into claim-level annotations.
5. Add a held-out evaluation set, independent human reviewers, and CI thresholds before treating these metrics as release gates.

---

## 6. Edge Runtime Constraints and Optimizations

### Cloudflare Worker constraints

- Worker requests are kept stateless; PDF text and embeddings are not loaded into Worker memory.
- Retrieval state lives in Vectorize, while source text is returned with each match.
- PDF parsing and chunk preparation run in the local ingestion script, not in the request path.
- Ingestion is batched into 16 chunks to keep each Worker invocation small.
- The ingestion client retries transient HTTP and connection failures with bounded exponential backoff; deterministic chunk IDs make rerunning a full ingestion safe.
- The ingest endpoint rejects payloads outside 1–32 chunks and limits individual chunk text to 5,000 characters.
- The ask endpoint accepts at most 10 retrieved chunks and 2,000 query characters.
- MMR is bounded to 50 candidate embeddings.
- Secrets are never returned by API responses or embedded in source code.
- `/api/ask` uses an edge rate limiter to reduce abuse and Gemini quota cost.
- Observability is enabled through the Wrangler configuration.

### Memory and timeout strategy

The Worker delegates PDF parsing and heavy embedding preparation to the ingestion pipeline. Request-time memory is proportional to a small query vector, a bounded set of Vectorize matches, reranked metadata, and final prompt context.

For production hardening:

- Stream Gemini responses after provider SDK/configuration support is enabled.
- Set ingestion timeout and retry budgets per batch.
- Cache repeated questions and embeddings where appropriate.
- Pin tested embedding and LLM model revisions.
- Split large PDF ingestion into resumable jobs.
- Add circuit breakers and provider timeouts for Gemini and Vectorize.

---

## 7. Local Setup

### Prerequisites

- Node.js 20 or newer
- npm
- Python 3.14+ for the configured `pyproject.toml`
- `uv` or a compatible Python virtual environment
- Cloudflare account with Workers AI and Vectorize enabled

### Install dependencies

```bash
npm install
uv sync
```

### Authenticate Cloudflare

```bash
npx wrangler login
```

### Create the vector index

```bash
npm run cf:index:create
npm run cf:index:filter
```

### Configure Worker secrets

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put INGEST_TOKEN
```

### Create a local `.env`

```dotenv
CLOUDFLARE_WORKER_URL=https://rag-cloudflare.solankeabhay936.workers.dev
CLOUDFLARE_INGEST_TOKEN=your-private-ingestion-token
GEMINI_API_KEY=your-gemini-api-key
INGEST_TOKEN=the-same-private-ingestion-token
```

`CLOUDFLARE_INGEST_TOKEN` must match the Cloudflare `INGEST_TOKEN` Worker secret.

### Upload PDFs

```bash
uv run python scripts/ingest_pdfs.py
```

### Start locally

```bash
npm run cf:dev
```

Open the local URL printed by Wrangler. Local development uses remote Cloudflare AI and Vectorize bindings.

### Windows persistence workaround

```powershell
npx wrangler dev --persist-to "$env:LOCALAPPDATA\rag-wrangler-state"
```

---

## 8. API Reference

See the complete request/response and error contract in [API_DOCUMENTATION.md](API_DOCUMENTATION.md).

### `GET /api/health`

```bash
curl https://rag-cloudflare.solankeabhay936.workers.dev/api/health
```

### `POST /api/ask`

```bash
curl -X POST https://rag-cloudflare.solankeabhay936.workers.dev/api/ask \
  -H "Content-Type: application/json" \
  -d '{
    "question": "Explain RAG-Sequence and RAG-Token.",
    "mode": "mmr",
    "topK": 4,
    "source": "rag_fundamentals.pdf"
  }'
```

Example response:

```json
{
  "answer": "Markdown-formatted grounded answer...",
  "sources": [
    {
      "source": "rag_fundamentals.pdf",
      "page": 3,
      "score": 0.729
    }
  ],
  "retrievalMode": "mmr",
  "deviceId": "203.0.113.*",
  "timingsMs": {
    "embeddingMs": 332,
    "vectorSearchMs": 865,
    "rerankMs": 1,
    "llmMs": 2092,
    "totalMs": 3553
  }
}
```

### `POST /api/ingest`

```bash
curl -X POST https://rag-cloudflare.solankeabhay936.workers.dev/api/ingest \
  -H "Authorization: Bearer YOUR_INGEST_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"chunks":[...]}'
```

---

## 9. Testing and Verification

```bash
npm test
npm run typecheck
```

Deployment is an explicit operator action; it was not run as part of the repository changes. On Windows environments where Vitest's default process pool cannot spawn, use `npx vitest run --pool=threads --maxWorkers=1 --no-file-parallelism`.

Current test coverage includes:

- MMR redundancy and diversity behavior
- RRF rank fusion and citation marker validation
- Retrieval candidate limits
- Oversized request rejection
- Gemini provider error propagation
- IP-based rate-limit enforcement
- Missing Gemini configuration handling
- Rate-limiter failure handling
- Python ranking metric calculations and ingestion retry behavior

---

## 10. Privacy and Data Handling

See [SECURITY.md](SECURITY.md) for the current threat boundary and requirements before private multi-user use. `GET /api/health` reports configured bindings; it does not test dependency reachability.

- PDF source text is sent to the configured Gemini provider as prompt context.
- The API displays an anonymized IP/network prefix and does not expose the full IP in normal UI history.
- The browser stores profile and conversation history in `localStorage`; it is not a server-side audit database.
- Secrets are excluded from browser JavaScript and URLs.
- The user should add an explicit privacy policy before collecting real-user personal data.

---

## 11. Future Technical Roadmap

| Priority | Initiative | Technical value |
|---|---|---|
| P0 | Streaming Gemini responses | Lower TTFT and conversational responsiveness |
| P0 | Automated RAG EVAL suite | Reproducible faithfulness and retrieval metrics |
| P0 | Benchmark instrumentation | P50/P90/P99 latency by retrieval stage |
| P1 | BM25 + dense hybrid search | Better exact-term and entity retrieval |
| P1 | Cross-encoder reranking | Improved relevance at retrieval top-K |
| P1 | Incremental/resumable ingestion | Reliable handling of large PDF batches |
| P1 | Server-side per-user history | Shared-device isolation and durable accounts |
| P2 | Multi-modal PDF extraction | Tables, charts, equations, and figures |
| P2 | OCR fallback | Support for scanned PDFs |
| P2 | Citation highlight linking | Direct jump to exact source page/text |
| P2 | Versioned Vectorize namespaces | Safe index reindexing and rollback |
| P2 | Tailwind CSS migration | More systematic design tokens and component reuse |
| P3 | Multilingual embeddings | Cross-language document retrieval |

---

## 12. Repository Structure

```text
cloudflare/
  public/index.html       # DocuMind interface
  src/
    embeddings.ts         # Workers AI embedding adapter
    gemini.ts             # Grounded Gemini generation
    index.ts              # Worker routes and safeguards
    ingestion.ts          # Vectorize upsert
    retrieval.ts          # Dense retrieval and MMR reranking
    types.ts              # Shared Worker types
scripts/
  ingest_pdfs.py          # PDF extraction and ingestion
  benchmark_rag.py        # Live latency benchmark and page-level RAG eval
data/
  *.pdf                   # Add permitted PDFs locally; ignored by Git
wrangler.jsonc            # Worker, AI, Vectorize, and rate-limit config
package.json              # Worker scripts and test tooling
pyproject.toml            # Python dependencies
```

---

## License

Add an explicit license before distributing or open-sourcing this repository.
