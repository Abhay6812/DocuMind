import { describe, expect, it } from "vitest";
import { rerankWithMMR } from "../src/retrieval";
import type { RetrievedChunk } from "../src/types";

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
