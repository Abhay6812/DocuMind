import type { RetrievedChunk } from "./types";

export const INSUFFICIENT_EVIDENCE =
  "I could not find sufficient supporting information in the uploaded documents to answer this question reliably.";

export interface CitationSource {
  id: string;
  source: string;
  page: number;
  chunkId: string;
  supportingText: string;
  score: number;
}

/** Resolve model-visible [S#] markers only against the retrieved source list. */
export function validateAndRenderCitations(
  answer: string,
  chunks: RetrievedChunk[],
): { answer: string; citations: CitationSource[]; valid: boolean } {
  const markers = [...answer.matchAll(/\[S(\d+)\]/g)];
  if (markers.length === 0) {
    return { answer: INSUFFICIENT_EVIDENCE, citations: [], valid: false };
  }

  const used = new Set<number>();
  for (const marker of markers) {
    const index = Number(marker[1]) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= chunks.length) {
      return { answer: INSUFFICIENT_EVIDENCE, citations: [], valid: false };
    }
    used.add(index);
  }

  const citations = [...used].sort((a, b) => a - b).map((index) => {
    const chunk = chunks[index];
    return {
      id: `S${index + 1}`,
      source: chunk.source,
      page: chunk.page,
      chunkId: chunk.id,
      supportingText: chunk.text,
      score: chunk.score,
    };
  });
  const rendered = answer.replace(/\[S(\d+)\]/g, (_marker, number: string) => {
    const chunk = chunks[Number(number) - 1];
    return `[${chunk.source}, page ${chunk.page}]`;
  });
  return { answer: rendered, citations, valid: true };
}
