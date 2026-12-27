export interface Env {
  AI: Ai;
  VECTORIZE: Vectorize;
  RAG_RATE_LIMITER: RateLimit;
  ASSETS: Fetcher;
  GEMINI_API_KEY: string;
  INGEST_TOKEN: string;
}

export interface IngestChunk {
  id: string;
  text: string;
  source: string;
  page: number;
  chunkIndex: number;
}

export interface RetrievedChunk {
  id: string;
  text: string;
  source: string;
  page: number;
  chunkIndex: number;
  score: number;
  values: number[];
}

export type RetrievalMode = "similarity" | "mmr";
