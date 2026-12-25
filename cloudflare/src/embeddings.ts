import type { Env } from "./types";

export const EMBEDDING_MODEL = "@cf/baai/bge-small-en-v1.5";
export const EMBEDDING_DIMENSIONS = 384;

export async function embedTexts(env: Env, texts: string[]): Promise<number[][]> {
  if (texts.length === 0) {
    return [];
  }

  const response = await env.AI.run(EMBEDDING_MODEL, { text: texts });
  if (!("data" in response) || !Array.isArray(response.data) || response.data.length !== texts.length) {
    throw new Error("Workers AI returned an unexpected embedding response.");
  }

  if (response.data.some((vector) => vector.length !== EMBEDDING_DIMENSIONS)) {
    throw new Error(`Workers AI embeddings must have ${EMBEDDING_DIMENSIONS} dimensions.`);
  }

  return response.data;
}
