import "dotenv/config";
import path from "node:path";

const int = (v, d) => (v === undefined || v === "" ? d : parseInt(v, 10));

export const config = {
  port: int(process.env.PORT, 3000),

  // LLM provider for answers: "claude" (default), "gemini" or "openai"
  provider: (process.env.LLM_PROVIDER || "claude").toLowerCase(),
  model: process.env.CLAUDE_MODEL || "claude-opus-5-5",
  effort: process.env.CLAUDE_EFFORT || "medium", // low | medium | high | xhigh | max
  gemini: {
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL || "gemini-flash-latest",
    // Tried in order when the main model is overloaded (503/429)
    fallbackModels: (process.env.GEMINI_FALLBACK_MODELS || "gemini-3.5-flash,gemini-3.5-flash-lite,gemini-flash-lite-latest")
      .split(",").map((s) => s.trim()).filter(Boolean),
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY,
    model: process.env.OPENAI_MODEL || "gpt-5-mini",
    fallbackModels: (process.env.OPENAI_FALLBACK_MODELS || "")
      .split(",").map((s) => s.trim()).filter(Boolean),
  },

  // Embeddings (run locally with transformers.js — no API key needed)
  embeddingModel: process.env.EMBEDDING_MODEL || "Xenova/all-MiniLM-L6-v2",
  embeddingDim: int(process.env.EMBEDDING_DIM, 384),

  // Chunking
  chunkSize: int(process.env.CHUNK_SIZE, 1000),
  chunkOverlap: int(process.env.CHUNK_OVERLAP, 200),

  // Retrieval
  topK: int(process.env.TOP_K, 5),
  minScore: Number(process.env.MIN_SCORE ?? 0.2),

  // Vector store: "faiss" (local, default) or "pinecone"
  vectorStore: (process.env.VECTOR_STORE || "faiss").toLowerCase(),
  dataDir: path.resolve(process.env.DATA_DIR || "./data"),
  pinecone: {
    apiKey: process.env.PINECONE_API_KEY,
    index: process.env.PINECONE_INDEX || "doc-qa",
    namespace: process.env.PINECONE_NAMESPACE || "default",
  },
};
