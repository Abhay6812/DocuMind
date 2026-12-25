import { generateAnswer } from "./gemini";
import { ingestChunks } from "./ingestion";
import { retrieveChunks } from "./retrieval";
import type { Env, IngestChunk, RetrievalMode } from "./types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIngestChunk(value: unknown): value is IngestChunk {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    /^[a-f0-9]{64}$/.test(value.id) &&
    typeof value.text === "string" &&
    value.text.length > 0 &&
    value.text.length <= 5000 &&
    typeof value.source === "string" &&
    value.source.length > 0 &&
    value.source.length <= 500 &&
    typeof value.page === "number" &&
    Number.isInteger(value.page) &&
    value.page >= 1 &&
    typeof value.chunkIndex === "number" &&
    Number.isInteger(value.chunkIndex) &&
    value.chunkIndex >= 0
  );
}

function getBearerToken(request: Request): string | null {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return null;
  }
  return authorization.slice("Bearer ".length);
}

function maskIpAddress(ip: string): string {
  if (!ip || ip === "unknown") {
    return "Device";
  }
  if (ip.includes(":")) {
    const parts = ip.split(":");
    return `${parts.slice(0, 3).join(":")}::`;
  }
  const parts = ip.split(".");
  return parts.length === 4 ? `${parts.slice(0, 3).join(".")}.*` : "Device";
}

async function handleIngest(request: Request, env: Env): Promise<Response> {
  if (!env.INGEST_TOKEN) {
    return jsonResponse({ error: "Ingestion is not configured." }, 503);
  }
  if (getBearerToken(request) !== env.INGEST_TOKEN) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Request body must be valid JSON." }, 400);
  }

  if (!isRecord(body) || !Array.isArray(body.chunks) || body.chunks.length < 1 || body.chunks.length > 32) {
    return jsonResponse({ error: "chunks must contain between 1 and 32 items." }, 400);
  }
  if (!body.chunks.every(isIngestChunk)) {
    return jsonResponse({ error: "Each chunk must include a valid id, text, source, page, and chunkIndex." }, 400);
  }

  try {
    const mutationId = await ingestChunks(env, body.chunks);
    return jsonResponse({ accepted: body.chunks.length, mutationId }, 202);
  } catch (error) {
    console.error("Vector ingestion failed:", error instanceof Error ? error.message : "Unknown error");
    return jsonResponse({ error: "Vector ingestion failed. Check Worker logs." }, 502);
  }
}

async function handleAsk(request: Request, env: Env): Promise<Response> {
  const requestStartedAt = performance.now();
  const clientIp = request.headers.get("CF-Connecting-IP") ?? "unknown";
  let rateLimitResult: Awaited<ReturnType<RateLimit["limit"]>>;
  try {
    rateLimitResult = await env.RAG_RATE_LIMITER.limit({ key: clientIp });
  } catch (error) {
    console.error("Rate limit check failed:", error instanceof Error ? error.message : "Unknown error");
    return jsonResponse({ error: "Rate limiting is unavailable. Check Worker logs." }, 503);
  }
  if (!rateLimitResult.success) {
    return jsonResponse({ error: "Rate limit exceeded. Try again in a minute." }, 429);
  }
  if (!env.GEMINI_API_KEY) {
    return jsonResponse({ error: "Gemini is not configured." }, 503);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Request body must be valid JSON." }, 400);
  }

  if (!isRecord(body) || typeof body.question !== "string" || !body.question.trim()) {
    return jsonResponse({ error: "question must be a non-empty string." }, 400);
  }
  const question = body.question.trim();
  if (question.length > 2000) {
    return jsonResponse({ error: "question must be 2000 characters or fewer." }, 400);
  }

  const topK = typeof body.topK === "number" && Number.isInteger(body.topK)
    ? Math.max(1, Math.min(body.topK, 10))
    : 4;
  const mode: RetrievalMode = body.mode === "similarity" ? "similarity" : "mmr";
  const source = typeof body.source === "string" && body.source.trim()
    ? body.source.trim()
    : undefined;
  const retrievalTimings = { embeddingMs: 0, vectorSearchMs: 0, rerankMs: 0 };

  try {
    const matches = await retrieveChunks(env, question, { topK, mode, source }, retrievalTimings);
    const timingsMs = {
      ...retrievalTimings,
      llmMs: 0,
      totalMs: 0,
    };
    if (matches.length === 0) {
      timingsMs.totalMs = performance.now() - requestStartedAt;
      return jsonResponse({
        answer: "I could not find relevant information in the indexed PDFs.",
        sources: [],
        retrievalMode: mode,
        deviceId: maskIpAddress(clientIp),
        timingsMs,
      });
    }

    const context = matches
      .map((match) => `[${match.source}, page ${match.page}]\n${match.text}`)
      .join("\n\n---\n\n");
    const llmStartedAt = performance.now();
    const answer = await generateAnswer(env.GEMINI_API_KEY, question, context);
    timingsMs.llmMs = performance.now() - llmStartedAt;
    timingsMs.totalMs = performance.now() - requestStartedAt;

    return jsonResponse({
      answer,
      sources: matches.map(({ source: filename, page, score }) => ({
        source: filename,
        page,
        score,
      })),
      retrievalMode: mode,
      deviceId: maskIpAddress(clientIp),
      timingsMs,
    });
  } catch (error) {
    console.error("RAG request failed:", error instanceof Error ? error.message : "Unknown error");
    return jsonResponse({ error: "RAG request failed. Check Worker logs." }, 502);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return env.ASSETS.fetch(request);
    }
    if (request.method === "GET" && url.pathname === "/api/health") {
      return jsonResponse({ status: "ok" });
    }
    if (request.method === "POST" && url.pathname === "/api/ingest") {
      return handleIngest(request, env);
    }
    if (request.method === "POST" && url.pathname === "/api/ask") {
      return handleAsk(request, env);
    }
    return jsonResponse({ error: "Not found." }, 404);
  },
};
