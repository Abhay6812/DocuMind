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

No reproducible P50/P90/P99 benchmark suite is committed to this repository yet. The table below deliberately distinguishes targets from measured service telemetry.

### Recommended production benchmark profile

| Phase | P50 target | P90 target | P99 target | Measurement source |
|---|---:|---:|---:|---|
| PDF parsing | 120 ms / page | 250 ms / page | 500 ms / page | Python ingestion instrumentation |
| Chunk preparation | 20 ms / 1 MB | 50 ms / 1 MB | 100 ms / 1 MB | Ingestion script timing |
| Query embedding | 100 ms | 250 ms | 500 ms | Workers AI duration |
| Vector search | 20 ms | 80 ms | 150 ms | Vectorize query duration |
| MMR reranking | 5 ms | 15 ms | 30 ms | Worker CPU timing |
| LLM TTFT | 700 ms | 1.5 s | 3 s | Gemini streaming/provider telemetry |
| Total response | 1.2 s | 2.5 s | 5 s | End-to-end `/api/ask` timing |

**Status:** targets and measurement plan, not claims of current production measurements.

The implementation currently uses a complete Gemini HTTP response rather than token streaming. The README's edge-streaming description should become accurate after Gemini streaming is implemented and the frontend consumes incremental chunks.

---

## 5. Evaluation and Quality Metrics

The repository has unit coverage for retrieval reranking and API safeguards, but it does not yet contain a committed RAG EVAL dataset or automated LLM-as-a-judge pipeline.

### Quality metric specification

| Metric | Definition | Suggested target | Current status |
|---|---|---:|---|
| Faithfulness | Percentage of answer statements supported by retrieved passages | ≥ 95% | Not yet measured |
| Context Precision | Relevant retrieved chunks divided by retrieved chunks | ≥ 80% | Not yet measured |
| Context Recall | Relevant evidence retrieved divided by all relevant evidence | ≥ 85% | Not yet measured |
| Hallucination Rate | Unsupported answer statements divided by total statements | ≤ 5% | Not yet measured |
| Citation Validity | Citations whose filename/page support the linked claim | ≥ 95% | Not yet measured |
| Retrieval Latency | P95 end-to-end retrieval time | ≤ 500 ms | Not yet measured |

### Recommended evaluation loop

1. Maintain a frozen test set of questions, expected answers, source filenames, and supporting page numbers.
2. Run top-K and MMR retrieval.
3. Log retrieved chunks, similarity scores, generated answer, and cited filename/page.
4. Use an independent judge model or human reviewer for faithfulness and hallucination labels.
5. Compute context precision and recall against reference evidence.
6. Fail the release if faithfulness or citation validity drops below the configured threshold.

---

## 6. Edge Runtime Constraints and Optimizations

### Cloudflare Worker constraints

- Worker requests are kept stateless; PDF text and embeddings are not loaded into Worker memory.
- Retrieval state lives in Vectorize, while source text is returned with each match.
- PDF parsing and chunk preparation run in the local ingestion script, not in the request path.
- Ingestion is batched into 16 chunks to keep each Worker invocation small.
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
  "deviceId": "203.0.113.*"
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
npm run cf:deploy
```

Current test coverage includes:

- MMR redundancy and diversity behavior
- Retrieval candidate limits
- Gemini provider error propagation
- IP-based rate-limit enforcement
- Missing Gemini configuration handling
- Rate-limiter failure handling

---

## 10. Privacy and Data Handling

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
data/
  *.pdf                   # Add permitted PDFs locally; ignored by Git
wrangler.jsonc            # Worker, AI, Vectorize, and rate-limit config
package.json              # Worker scripts and test tooling
pyproject.toml            # Python dependencies
```

---

## License

Add an explicit license before distributing or open-sourcing this repository.
