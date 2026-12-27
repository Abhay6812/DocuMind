import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/types";

describe("/api/ask safeguards", () => {
  it("returns 429 when the client IP is over the rate limit", async () => {
    const limit = vi.fn(async (_options: Parameters<Env["RAG_RATE_LIMITER"]["limit"]>[0]) => ({
      success: false,
    }));
    const env = { RAG_RATE_LIMITER: { limit } } as unknown as Env;
    const request = new Request("https://example.com/api/ask", {
      method: "POST",
      headers: { "CF-Connecting-IP": "192.0.2.10" },
      body: JSON.stringify({ question: "What is RAG?" }),
    });

    const response = await worker.fetch(request, env);

    expect(response.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: "192.0.2.10" });
  });

  it("returns 503 when Gemini is not configured", async () => {
    const env = {
      RAG_RATE_LIMITER: { limit: async () => ({ success: true }) },
    } as unknown as Env;
    const request = new Request("https://example.com/api/ask", {
      method: "POST",
      body: JSON.stringify({ question: "What is RAG?" }),
    });

    const response = await worker.fetch(request, env);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: "Gemini is not configured." });
    expect(response.headers.get("X-Request-ID")).toBeTruthy();
  });

  it("returns a JSON 503 when the rate limiter fails", async () => {
    const env = {
      RAG_RATE_LIMITER: {
        limit: async () => {
          throw new Error("Local rate-limit storage failed.");
        },
      },
    } as unknown as Env;
    const request = new Request("https://example.com/api/ask", {
      method: "POST",
      body: JSON.stringify({ question: "What is RAG?" }),
    });
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await worker.fetch(request, env);

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({ error: "Rate limiting is unavailable." });
    } finally {
      logError.mockRestore();
    }
  });

  it("rejects oversized JSON before processing the question", async () => {
    const env = { RAG_RATE_LIMITER: { limit: async () => ({ success: true }) }, GEMINI_API_KEY: "key" } as unknown as Env;
    const request = new Request("https://example.com/api/ask", {
      method: "POST",
      headers: { "Content-Length": "20000" },
      body: JSON.stringify({ question: "small" }),
    });
    const response = await worker.fetch(request, env);
    expect(response.status).toBe(413);
  });
});
