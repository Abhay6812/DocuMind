import { validateAndRenderCitations } from "./citations";
import { generateAnswer } from "./gemini";
import { ingestChunks } from "./ingestion";
import { retrieveChunks } from "./retrieval";
import type { Env, IngestChunk, RetrievalMode } from "./types";

function jsonResponse(body: unknown, status = 200, requestId?: string): Response {
  const payload = requestId && isRecord(body) ? { ...body, requestId } : body;
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(requestId ? { "X-Request-ID": requestId } : {}),
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new Error("BODY_TOO_LARGE");
  if (!request.body) throw new Error("INVALID_JSON");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("BODY_TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new Error("INVALID_JSON");
  }
}

function isIngestChunk(value: unknown): value is IngestChunk {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" && /^[a-f0-9]{64}$/.test(value.id) &&
    typeof value.text === "string" && value.text.length > 0 && value.text.length <= 5000 &&
    typeof value.source === "string" && value.source.length > 0 && value.source.length <= 500 &&
    typeof value.page === "number" && Number.isInteger(value.page) && value.page >= 1 &&
    typeof value.chunkIndex === "number" && Number.isInteger(value.chunkIndex) && value.chunkIndex >= 0
  );
}

function getBearerToken(request: Request): string | null {
  const authorization = request.headers.get("Authorization");
  return authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : null;
}

function maskIpAddress(ip: string): string {
  if (!ip || ip === "unknown") return "Device";
  if (ip.includes(":")) return `${ip.split(":").slice(0, 3).join(":")}::`;
  const parts = ip.split(".");
  return parts.length === 4 ? `${parts.slice(0, 3).join(".")}.*` : "Device";
}

function invalidBodyResponse(error: unknown, requestId: string): Response {
  const tooLarge = error instanceof Error && error.message === "BODY_TOO_LARGE";
  return jsonResponse({ error: tooLarge ? "Request body is too large." : "Request body must be valid JSON." }, tooLarge ? 413 : 400, requestId);
}

async function handleIngest(request: Request, env: Env, requestId: string): Promise<Response> {
  if (!env.INGEST_TOKEN) return jsonResponse({ error: "Ingestion is not configured." }, 503, requestId);
  if (getBearerToken(request) !== env.INGEST_TOKEN) return jsonResponse({ error: "Unauthorized." }, 401, requestId);

  let body: unknown;
  try {
    body = await readJson(request, 1_000_000);
  } catch (error) {
    return invalidBodyResponse(error, requestId);
  }
  if (!isRecord(body) || !Array.isArray(body.chunks) || body.chunks.length < 1 || body.chunks.length > 32) {
    return jsonResponse({ error: "chunks must contain between 1 and 32 items." }, 400, requestId);
  }
  if (!body.chunks.every(isIngestChunk)) {
    return jsonResponse({ error: "Each chunk must include a valid id, text, source, page, and chunkIndex." }, 400, requestId);
  }
  try {
    const mutationId = await ingestChunks(env, body.chunks);
    return jsonResponse({ accepted: body.chunks.length, mutationId }, 202, requestId);
  } catch (error) {
    console.error(JSON.stringify({ event: "ingestion_failed", requestId, error: error instanceof Error ? error.name : "unknown" }));
    return jsonResponse({ error: "Vector ingestion failed." }, 502, requestId);
  }
}

async function handleAsk(request: Request, env: Env, requestId: string): Promise<Response> {
  const requestStartedAt = performance.now();
  const clientIp = request.headers.get("CF-Connecting-IP") ?? "unknown";
  let rateLimitResult: Awaited<ReturnType<RateLimit["limit"]>>;
  try {
    rateLimitResult = await env.RAG_RATE_LIMITER.limit({ key: clientIp });
  } catch {
    console.error(JSON.stringify({ event: "rate_limit_unavailable", requestId }));
    return jsonResponse({ error: "Rate limiting is unavailable." }, 503, requestId);
  }
  if (!rateLimitResult.success) return jsonResponse({ error: "Rate limit exceeded. Try again in a minute." }, 429, requestId);
  if (!env.GEMINI_API_KEY) return jsonResponse({ error: "Gemini is not configured." }, 503, requestId);

  let body: unknown;
  try {
    body = await readJson(request, 16_384);
  } catch (error) {
    return invalidBodyResponse(error, requestId);
  }
  if (!isRecord(body) || typeof body.question !== "string" || !body.question.trim()) {
    return jsonResponse({ error: "question must be a non-empty string." }, 400, requestId);
  }
  const question = body.question.trim();
  if (question.length > 2000) return jsonResponse({ error: "question must be 2000 characters or fewer." }, 400, requestId);

  const topK = typeof body.topK === "number" && Number.isInteger(body.topK) ? Math.max(1, Math.min(body.topK, 10)) : 4;
  const mode: RetrievalMode = body.mode === "similarity" ? "similarity" : "mmr";
  const source = typeof body.source === "string" && body.source.trim() ? body.source.trim() : undefined;
  const retrievalTimings = { embeddingMs: 0, vectorSearchMs: 0, rerankMs: 0 };

  try {
    const matches = await retrieveChunks(env, question, { topK, mode, source }, retrievalTimings);
    const timingsMs = { ...retrievalTimings, llmMs: 0, totalMs: 0 };
    if (matches.length === 0) {
      timingsMs.totalMs = performance.now() - requestStartedAt;
      return jsonResponse({
        answer: "I could not find sufficient supporting information in the uploaded documents to answer this question reliably.",
        sources: [], citations: [], citationValidation: "no_evidence", retrievalMode: mode,
        deviceId: maskIpAddress(clientIp), timingsMs,
      }, 200, requestId);
    }

    const seen = new Set<string>();
    let contextChars = 0;
    const boundedMatches = matches.filter((match) => {
      const key = `${match.source}\0${match.page}\0${match.text.trim()}`;
      if (seen.has(key)) return false;
      const size = match.text.length + 48;
      if (contextChars + size > 18_000) return false;
      seen.add(key);
      contextChars += size;
      return true;
    });
    const context = boundedMatches.map((match, index) => `[S${index + 1}] [${match.source}, page ${match.page}]\n${match.text}`).join("\n\n---\n\n");
    const llmStartedAt = performance.now();
    const rawAnswer = await generateAnswer(env.GEMINI_API_KEY, question, context);
    const validated = validateAndRenderCitations(rawAnswer, boundedMatches);
    timingsMs.llmMs = performance.now() - llmStartedAt;
    timingsMs.totalMs = performance.now() - requestStartedAt;

    console.log(JSON.stringify({
      event: "rag_request_complete", requestId,
      retrievalMs: timingsMs.embeddingMs + timingsMs.vectorSearchMs + timingsMs.rerankMs,
      llmMs: timingsMs.llmMs, totalMs: timingsMs.totalMs,
      sourceCount: boundedMatches.length, citationValid: validated.valid,
    }));
    return jsonResponse({
      answer: validated.answer,
      citations: validated.citations,
      citationValidation: validated.valid ? "metadata_validated" : "failed_closed",
      sources: boundedMatches.map(({ id, source: filename, page, score, chunkIndex, text }) => ({
        chunkId: id, source: filename, page, score, chunkIndex, supportingText: text,
      })),
      retrievalMode: mode,
      deviceId: maskIpAddress(clientIp),
      timingsMs,
    }, 200, requestId);
  } catch (error) {
    console.error(JSON.stringify({ event: "rag_request_failed", requestId, error: error instanceof Error ? error.name : "unknown" }));
    return jsonResponse({ error: "RAG request failed." }, 502, requestId);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") return env.ASSETS.fetch(request);
    if (request.method === "GET" && url.pathname === "/api/health") {
      const configured = Boolean(env.AI && env.VECTORIZE && env.RAG_RATE_LIMITER && env.GEMINI_API_KEY);
      return jsonResponse({ status: configured ? "configured" : "degraded", dependenciesConfigured: configured }, configured ? 200 : 503, requestId);
    }
    if (request.method === "POST" && url.pathname === "/api/ingest") return handleIngest(request, env, requestId);
    if (request.method === "POST" && url.pathname === "/api/ask") return handleAsk(request, env, requestId);
    return jsonResponse({ error: "Not found." }, 404, requestId);
  },
};
