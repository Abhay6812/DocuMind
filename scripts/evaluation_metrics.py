"""Small, dependency-free retrieval metrics for page-labeled benchmark cases."""
from __future__ import annotations

import math
from collections.abc import Iterable


def retrieval_metrics(ranked_items: Iterable[str], relevant_items: set[str], k: int) -> dict[str, float]:
    if k < 1:
        raise ValueError("k must be positive")
    ranked = list(ranked_items)[:k]
    relevant = [item in relevant_items for item in ranked]
    hits = sum(relevant)
    reciprocal_rank = next((1 / index for index, hit in enumerate(relevant, 1) if hit), 0.0)
    dcg = sum(1 / math.log2(index + 1) for index, hit in enumerate(relevant, 1) if hit)
    ideal_hits = min(len(relevant_items), k)
    idcg = sum(1 / math.log2(index + 1) for index in range(1, ideal_hits + 1))
    return {
        "precision_at_k": hits / k,
        "recall_at_k": hits / len(relevant_items) if relevant_items else 0.0,
        "mrr": reciprocal_rank,
        "ndcg_at_k": dcg / idcg if idcg else 0.0,
        "hit_rate_at_k": float(hits > 0),
    }
