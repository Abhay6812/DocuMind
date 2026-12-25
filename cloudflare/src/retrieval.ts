import { embedTexts } from "./embeddings";
import type { Env, RetrievalMode, RetrievedChunk } from "./types";

interface Candidate extends RetrievedChunk {}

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
): Promise<RetrievedChunk[]> {
  const [queryVector] = await embedTexts(env, [question]);
  const candidateCount = options.mode === "mmr" ? Math.min(options.topK * 4, 50) : options.topK;
  const result = await env.VECTORIZE.query(queryVector, {
    topK: candidateCount,
    returnValues: true,
    returnMetadata: "all",
    ...(options.source ? { filter: { source: options.source } } : {}),
  });

  const candidates: Candidate[] = result.matches.map((match) => {
    const metadata = match.metadata ?? {};
    return {
      id: match.id,
      score: match.score,
      values: match.values ? Array.from(match.values) : [],
      text: typeof metadata.text === "string" ? metadata.text : "",
      source: typeof metadata.source === "string" ? metadata.source : "unknown",
      page: typeof metadata.page === "number" ? metadata.page : 0,
    };
  });

  if (options.mode === "mmr") {
    return rerankWithMMR(candidates, options.topK);
  }
  return candidates.slice(0, options.topK);
}
