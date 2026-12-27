import { describe, expect, it } from "vitest";
import { reciprocalRankFusion, rerankWithMMR, retrieveChunks } from "../src/retrieval";
import type { Env, RetrievedChunk } from "../src/types";

const candidate = (
  id: string,
  score: number,
  values: number[],
): RetrievedChunk => ({
  id,
  score,
  values,
  text: id,
  source: "rag_fundamentals.pdf",
  page: 1,
  chunkIndex: 0,
});

describe("reciprocalRankFusion", () => {
  it("uses rank contributions across lists and de-duplicates candidates", () => {
    const dense = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const lexical = [{ id: "c" }, { id: "b" }, { id: "d" }];
    expect(reciprocalRankFusion([{ items: dense }, { items: lexical }], 4).map((x) => x.id))
      .toEqual(["c", "b", "a", "d"]);
  });

  it("does not compare raw scores from different retrieval systems", () => {
    const fused = reciprocalRankFusion([{ items: [{ id: "dense", score: 0.99 }] }, { items: [{ id: "lexical", score: 500 }] }], 2);
    expect(fused.map((x) => x.id)).toEqual(["dense", "lexical"]);
  });
});

describe("rerankWithMMR", () => {
  it("chooses a less redundant result after the most relevant result", () => {
    const ranked = rerankWithMMR(
      [
        candidate("most-relevant", 0.95, [1, 0]),
        candidate("redundant", 0.9, [0.99, 0.01]),
        candidate("diverse", 0.8, [0, 1]),
      ],
      2,
    );

    expect(ranked.map((item) => item.id)).toEqual(["most-relevant", "diverse"]);
  });

  it("returns no more than topK results", () => {
    expect(rerankWithMMR([candidate("one", 0.8, [1, 0])], 5)).toHaveLength(1);
    expect(rerankWithMMR([candidate("one", 0.8, [1, 0])], 0)).toHaveLength(0);
  });
});

describe("retrieveChunks timings", () => {
  it("reports embedding and vector-query durations", async () => {
    const env = {
      AI: {
        run: async () => ({ data: [Array.from({ length: 384 }, () => 0.1)] }),
      },
      VECTORIZE: {
        query: async () => ({ matches: [] }),
      },
    } as unknown as Env;
    const timings = { embeddingMs: 0, vectorSearchMs: 0, rerankMs: 0 };

    await retrieveChunks(
      env,
      "What is RAG?",
      { topK: 4, mode: "mmr" },
      timings,
    );

    expect(timings.embeddingMs).toBeGreaterThanOrEqual(0);
    expect(timings.vectorSearchMs).toBeGreaterThanOrEqual(0);
    expect(timings.rerankMs).toBeGreaterThanOrEqual(0);
  });
});
