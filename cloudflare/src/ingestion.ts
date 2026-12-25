import { embedTexts } from "./embeddings";
import type { Env, IngestChunk } from "./types";

export async function ingestChunks(env: Env, chunks: IngestChunk[]): Promise<string> {
  if (chunks.length === 0 || chunks.length > 32) {
    throw new Error("Each ingest request must contain between 1 and 32 chunks.");
  }

  const embeddings = await embedTexts(
    env,
    chunks.map((chunk) => chunk.text),
  );
  const result = await env.VECTORIZE.upsert(
    chunks.map((chunk, index) => ({
      id: chunk.id,
      values: embeddings[index],
      metadata: {
        text: chunk.text,
        source: chunk.source,
        page: chunk.page,
        chunk_index: chunk.chunkIndex,
      },
    })),
  );

  return result.mutationId;
}
