import { afterEach, describe, expect, it, vi } from "vitest";
import { generateAnswer } from "../src/gemini";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generateAnswer", () => {
  it("requests clear, child-friendly, structured answer formatting", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "## Simple summary\n\n- First idea" }] } }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await generateAnswer("test-key", "Explain RAG", "RAG combines retrieval and generation.");

    const request = fetchMock.mock.calls[0][1] as RequestInit;
    const body = JSON.parse(String(request.body));
    expect(body.systemInstruction.parts[0].text).toContain("children and adult beginners");
    expect(body.systemInstruction.parts[0].text).toContain("short bullet points");
    expect(body.systemInstruction.parts[0].text).toContain("unsupported claims about speed");
    expect(body.systemInstruction.parts[0].text).toContain("only the source markers like [S1]");
  });

  it("includes the provider error detail when Gemini rejects a request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response('{"error":{"message":"model not found"}}', { status: 404 }),
      ),
    );

    await expect(generateAnswer("test-key", "What is RAG?", "Some context")).rejects.toThrow(
      "Gemini request failed with HTTP 404: {\"error\":{\"message\":\"model not found\"}}",
    );
  });
});
