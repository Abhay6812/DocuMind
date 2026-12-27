# RAG evaluation

## Current state

`scripts/benchmark_rag.py` is an online smoke benchmark with five manually selected questions and expected PDF pages. It measures latency and page-label proxies. These cases are not independent claim-level annotations, and the script does not measure faithfulness or answer relevancy. Historical README measurements are from a small 2026-12-25 run and are not results for this code change.

## Reproducibility

The benchmark needs the deployed Worker URL, indexed sample documents, and network access. Run `uv run python scripts/benchmark_rag.py --samples 10 --interval-seconds 8`. It makes live Gemini/Workers AI requests and may consume provider quota. No online benchmark was run as part of this change.

## Quality limits

`evaluation/datasets/page_smoke_v1.json` contains five small manually selected cases with expected answer summaries and relevant pages. The benchmark now reports Precision@K, Recall@K, MRR, NDCG@K, and Hit Rate@K over unique retrieved document-page pairs. These are page-level proxies, not chunk-level metrics, and the five-case smoke set is not statistically representative. There is no held-out dataset with expected supporting chunk IDs. Citation metadata validation checks that a model marker maps to a retrieved chunk; it does not establish claim entailment. Faithfulness, answer relevancy, context precision/recall at chunk level, and unsupported claim rate remain unmeasured.

## Next evaluation work

Create a versioned dataset with question, expected answer, document ID, relevant page IDs, and supporting chunk IDs. Separate retrieval metrics from generation judgment. Report dataset size, annotation method, per-case results, and uncertainty. Compare dense-only, BM25-only, and RRF on the same held-out examples before selecting weights or a reranker.
