import argparse
import json
import math
import os
import re
import statistics
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from scripts.ingest_pdfs import build_chunks

EVAL_CASES = [
    {
        "id": "rag-models",
        "source": "rag_fundamentals.pdf",
        "question": "Explain the difference between RAG-Sequence and RAG-Token.",
        "evidence_pages": [2, 3],
    },
    {
        "id": "rag-hot-swap",
        "source": "rag_fundamentals.pdf",
        "question": "How does replacing the retrieval index update the knowledge used by RAG?",
        "evidence_pages": [7, 8],
    },
    {
        "id": "ml-learning-types",
        "source": "machine_learning_basics.pdf",
        "question": "What are supervised, unsupervised, and reinforcement learning?",
        "evidence_pages": [2, 3],
    },
    {
        "id": "ml-tree-algorithms",
        "source": "machine_learning_basics.pdf",
        "question": "How do decision trees and random forests work?",
        "evidence_pages": [3],
    },
    {
        "id": "ml-backpropagation",
        "source": "machine_learning_basics.pdf",
        "question": "Describe the information flow in the backpropagation neural network.",
        "evidence_pages": [4, 5],
    },
]


def percentile(values: list[float], quantile: float) -> float:
    ordered = sorted(values)
    if not ordered:
        raise ValueError("Cannot calculate a percentile from an empty sample.")
    position = (len(ordered) - 1) * quantile
    lower = math.floor(position)
    upper = math.ceil(position)
    if lower == upper:
        return ordered[lower]
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower)


def summarize(values: list[float]) -> dict[str, float]:
    return {
        "p50": round(percentile(values, 0.50), 2),
        "p90": round(percentile(values, 0.90), 2),
        "p99": round(percentile(values, 0.99), 2),
        "mean": round(statistics.mean(values), 2),
        "samples": len(values),
    }


def timed_pdf_chunking(repeats: int) -> tuple[list[float], int]:
    durations = []
    chunk_count = 0
    for _ in range(repeats):
        started = time.perf_counter()
        chunks = build_chunks(PROJECT_ROOT / "data")
        durations.append((time.perf_counter() - started) * 1000)
        chunk_count = len(chunks)
    return durations, chunk_count


def request_answer(
    worker_url: str,
    case: dict[str, object],
    max_attempts: int = 3,
) -> tuple[dict, float]:
    payload = {
        "question": case["question"],
        "source": case["source"],
        "mode": "mmr",
        "topK": 4,
    }
    request = Request(
        f"{worker_url.rstrip('/')}/api/ask",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    for attempt in range(max_attempts):
        started = time.perf_counter()
        try:
            with urlopen(request, timeout=120) as response:
                result = json.loads(response.read().decode("utf-8"))
            return result, (time.perf_counter() - started) * 1000
        except HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")[:500]
            if error.code not in {429, 502, 503, 504} or attempt + 1 == max_attempts:
                raise RuntimeError(
                    f"Ask request failed with HTTP {error.code}: {detail}"
                ) from error
            delay = 62 if error.code == 429 else 3 * (attempt + 1)
            print(
                f"Transient HTTP {error.code}; retrying in {delay}s "
                f"({attempt + 1}/{max_attempts - 1}).",
                flush=True,
            )
            time.sleep(delay)
        except URLError as error:
            if attempt + 1 == max_attempts:
                raise RuntimeError("Could not reach the Worker /api/ask endpoint.") from error
            time.sleep(3 * (attempt + 1))
    raise RuntimeError("Ask request attempts were exhausted.")


def score_case(case: dict[str, object], result: dict) -> dict[str, object]:
    expected_pages = set(case["evidence_pages"])
    sources = result.get("sources", [])
    retrieved_pages = {
        int(item["page"])
        for item in sources
        if item.get("source") == case["source"] and isinstance(item.get("page"), int)
    }
    relevant_chunks = sum(
        1
        for item in sources
        if item.get("source") == case["source"] and item.get("page") in expected_pages
    )
    precision = relevant_chunks / len(sources) if sources else 0.0
    recall = len(expected_pages & retrieved_pages) / len(expected_pages)

    citations = re.findall(
        r"([A-Za-z0-9_./-]+\.pdf)[`*_]*\s*,\s*pages?\s+"
        r"(\d+(?:(?:\s*[-\u2013\u2014]\s*|\s*,\s*)\d+)*)",
        str(result.get("answer", "")),
        flags=re.IGNORECASE,
    )
    retrieved_pairs = {(item.get("source"), str(item.get("page"))) for item in sources}
    valid_citations = 0
    for citation_source, cited_pages in citations:
        page_numbers = set()
        for page_token in re.findall(
            r"\d+\s*[-\u2013\u2014]\s*\d+|\d+",
            cited_pages,
        ):
            if re.search(r"[-\u2013\u2014]", page_token):
                start, end = re.split(r"\s*[-\u2013\u2014]\s*", page_token)
                page_numbers.update(str(page) for page in range(int(start), int(end) + 1))
            else:
                page_numbers.add(page_token)
        if page_numbers and all(
            (citation_source.strip(), page) in retrieved_pairs for page in page_numbers
        ):
            valid_citations += 1
    citation_validity = valid_citations / len(citations) if citations else 0.0

    return {
        "id": case["id"],
        "expected_pages": sorted(expected_pages),
        "retrieved_pages": sorted(retrieved_pages),
        "retrieved_chunk_count": len(sources),
        "page_precision_proxy": round(precision, 3),
        "page_recall": round(recall, 3),
        "citation_validity": round(citation_validity, 3) if citations else None,
        "citation_count": len(citations),
        "answer": result.get("answer", ""),
        "timings_ms": result.get("timingsMs", {}),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Measure local PDF chunking and deployed DocuMind retrieval/answer latency."
    )
    parser.add_argument("--samples", type=int, default=10)
    parser.add_argument("--interval-seconds", type=float, default=7.0)
    args = parser.parse_args()
    if args.samples < len(EVAL_CASES):
        raise ValueError(f"--samples must be at least {len(EVAL_CASES)} for the full evaluation set.")
    if args.interval_seconds < 0:
        raise ValueError("--interval-seconds cannot be negative.")

    load_dotenv(PROJECT_ROOT / ".env")
    worker_url = os.getenv("CLOUDFLARE_WORKER_URL")
    if not worker_url:
        raise RuntimeError("Set CLOUDFLARE_WORKER_URL in the project .env file.")

    parse_samples = min(args.samples, 5)
    parse_durations, chunk_count = timed_pdf_chunking(parse_samples)
    client_durations: list[float] = []
    worker_durations: list[float] = []
    embedding_durations: list[float] = []
    vector_durations: list[float] = []
    rerank_durations: list[float] = []
    llm_durations: list[float] = []
    evaluations = []

    for sample_index in range(args.samples):
        case = EVAL_CASES[sample_index % len(EVAL_CASES)]
        result, client_ms = request_answer(worker_url, case)
        timings = result.get("timingsMs")
        if not isinstance(timings, dict):
            raise RuntimeError(
                "The deployed Worker does not return timingsMs. Deploy the instrumented Worker first."
            )
        client_durations.append(client_ms)
        worker_durations.append(float(timings["totalMs"]))
        embedding_durations.append(float(timings["embeddingMs"]))
        vector_durations.append(float(timings["vectorSearchMs"]))
        rerank_durations.append(float(timings["rerankMs"]))
        llm_durations.append(float(timings["llmMs"]))
        evaluations.append(score_case(case, result))

        print(
            f"Sample {sample_index + 1}/{args.samples}: {case['id']} "
            f"({client_ms:.0f} ms total)",
            flush=True,
        )
        if sample_index + 1 < args.samples and args.interval_seconds:
            time.sleep(args.interval_seconds)

    report = {
        "measurement_note": (
            "Observed timings from this run only. Gemini uses non-streaming generateContent; "
            "llm_ms is full generation response time, not token TTFT. Page precision/recall "
            "are page-label proxies from the checked-in question set."
        ),
        "samples": args.samples,
        "pdf_files": sorted(path.name for path in (PROJECT_ROOT / "data").glob("*.pdf")),
        "chunks_prepared": chunk_count,
        "latency_ms": {
            "local_pdf_parse_and_chunk_all_pdfs": summarize(parse_durations),
            "client_end_to_end": summarize(client_durations),
            "worker_total": summarize(worker_durations),
            "query_embedding": summarize(embedding_durations),
            "vector_search": summarize(vector_durations),
            "mmr_rerank": summarize(rerank_durations),
            "gemini_full_response_not_ttft": summarize(llm_durations),
        },
        "evaluation": {
            "case_count": len({item["id"] for item in evaluations}),
            "sample_count": len(evaluations),
            "page_precision_proxy": round(
                statistics.mean(item["page_precision_proxy"] for item in evaluations), 3
            ),
            "page_recall": round(
                statistics.mean(item["page_recall"] for item in evaluations), 3
            ),
            "citation_validity": (
                round(
                    statistics.mean(
                        item["citation_validity"]
                        for item in evaluations
                        if item["citation_validity"] is not None
                    ),
                    3,
                )
                if any(item["citation_validity"] is not None for item in evaluations)
                else None
            ),
            "citation_coverage": round(
                sum(item["citation_count"] > 0 for item in evaluations) / len(evaluations),
                3,
            ),
            "cases": evaluations,
        },
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
