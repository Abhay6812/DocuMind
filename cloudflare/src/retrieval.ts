import { embedTexts } from "./embeddings";
import type { Env, RetrievalMode, RetrievedChunk } from "./types";

interface Candidate extends RetrievedChunk {}

export interface RankedList<T extends { id: string }> {
  items: T[];
}

/** Reciprocal Rank Fusion combines ordered lists without comparing raw scores. */
export function reciprocalRankFusion<T extends { id: string }>(
  rankedLists: RankedList<T>[],
  limit: number,
  constant = 60,
): T[] {
  if (limit <= 0 || constant <= 0) return [];
  const scores = new Map<string, { item: T; score: number; firstSeen: number }>();
  let order = 0;
  for (const list of rankedLists) {
    const seenInList = new Set<string>();
    list.items.forEach((item, rank) => {
      if (seenInList.has(item.id)) return;
      seenInList.add(item.id);
      const existing = scores.get(item.id);
      const contribution = 1 / (constant + rank + 1);
      if (existing) existing.score += contribution;
      else scores.set(item.id, { item, score: contribution, firstSeen: order++ });
    });
  }
  return [...scores.values()]
    .sort((a, b) => b.score - a.score || a.firstSeen - b.firstSeen)
    .slice(0, limit)
    .map(({ item }) => item);
}

export interface RetrievalTimings {
  embeddingMs: number;
  vectorSearchMs: number;
  rerankMs: number;
}

function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) {
    return 0;
  }

  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] ** 2;
    rightNorm += right[index] ** 2;
  }

  if (leftNorm === 0 || rightNorm === 0) {
    return 0;
  }
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

export function rerankWithMMR(
  candidates: Candidate[],
  topK: number,
  lambda = 0.7,
): Candidate[] {
  const remaining = [...candidates];
  const selected: Candidate[] = [];

  while (remaining.length > 0 && selected.length < topK) {
    let bestIndex = 0;
    let bestValue = Number.NEGATIVE_INFINITY;

    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      const redundancy = selected.length
        ? Math.max(...selected.map((item) => cosineSimilarity(candidate.values, item.values)))
        : 0;
      const mmrValue = lambda * candidate.score - (1 - lambda) * redundancy;

      if (mmrValue > bestValue) {
        bestValue = mmrValue;
        bestIndex = index;
      }
    }

    selected.push(remaining.splice(bestIndex, 1)[0]);
  }

  return selected;
}

export async function retrieveChunks(
  env: Env,
  question: string,
  options: { topK: number; mode: RetrievalMode; source?: string },
  timings?: RetrievalTimings,
): Promise<RetrievedChunk[]> {
  const embeddingStartedAt = performance.now();
  const [queryVector] = await embedTexts(env, [question]);
  if (timings) {
    timings.embeddingMs = performance.now() - embeddingStartedAt;
  }
  const candidateCount = options.mode === "mmr" ? Math.min(options.topK * 4, 50) : options.topK;
  const vectorSearchStartedAt = performance.now();
  const result = await env.VECTORIZE.query(queryVector, {
    topK: candidateCount,
    returnValues: true,
    returnMetadata: "all",
    ...(options.source ? { filter: { source: options.source } } : {}),
  });
  if (timings) {
    timings.vectorSearchMs = performance.now() - vectorSearchStartedAt;
  }

  const candidates: Candidate[] = result.matches.map((match) => {
    const metadata = match.metadata ?? {};
    return {
      id: match.id,
      score: match.score,
      values: match.values ? Array.from(match.values) : [],
      text: typeof metadata.text === "string" ? metadata.text : "",
      source: typeof metadata.source === "string" ? metadata.source : "unknown",
      page: typeof metadata.page === "number" ? metadata.page : 0,
      chunkIndex: typeof metadata.chunk_index === "number" ? metadata.chunk_index : 0,
    };
  }).filter((candidate) => candidate.text.length > 0 && candidate.source !== "unknown" && candidate.page >= 1);

  if (options.mode === "mmr") {
    const rerankStartedAt = performance.now();
    const reranked = rerankWithMMR(candidates, options.topK);
    if (timings) {
      timings.rerankMs = performance.now() - rerankStartedAt;
    }
    return reranked;
  }
  if (timings) {
    timings.rerankMs = 0;
  }
  return candidates.slice(0, options.topK);
}
