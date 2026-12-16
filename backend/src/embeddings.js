import { pipeline } from "@huggingface/transformers";
import { config } from "./config.js";

let extractorPromise;

function getExtractor() {
  // The model (~23 MB) downloads on first use and is cached locally afterwards.
  extractorPromise ??= pipeline("feature-extraction", config.embeddingModel, { dtype: "fp32" });
  return extractorPromise;
}

/** Embed texts into L2-normalized vectors (so inner product == cosine similarity). */
export async function embed(texts, batchSize = 32) {
  const extractor = await getExtractor();
  const vectors = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const output = await extractor(batch, { pooling: "mean", normalize: true });
    vectors.push(...output.tolist());
  }
  return vectors;
}

export async function embedOne(text) {
  const [v] = await embed([text]);
  return v;
}
