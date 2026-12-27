import { describe, expect, it } from "vitest";
import { INSUFFICIENT_EVIDENCE, validateAndRenderCitations } from "../src/citations";
import type { RetrievedChunk } from "../src/types";

const chunk: RetrievedChunk = {
  id: "chunk-id", text: "RAG retrieves evidence.", source: "paper.pdf", page: 12,
  chunkIndex: 2, score: 0.8, values: [],
};

describe("validateAndRenderCitations", () => {
  it("renders only markers present in retrieved metadata", () => {
    const result = validateAndRenderCitations("RAG retrieves evidence [S1].", [chunk]);
    expect(result.valid).toBe(true);
    expect(result.answer).toBe("RAG retrieves evidence [paper.pdf, page 12].");
    expect(result.citations[0]).toMatchObject({ source: "paper.pdf", page: 12, chunkId: "chunk-id" });
  });

  it("fails closed for invented or missing markers", () => {
    expect(validateAndRenderCitations("Claim [S2].", [chunk]).answer).toBe(INSUFFICIENT_EVIDENCE);
    expect(validateAndRenderCitations("Uncited claim.", [chunk]).valid).toBe(false);
  });
});
