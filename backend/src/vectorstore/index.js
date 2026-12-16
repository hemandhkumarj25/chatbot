import path from "node:path";
import { config } from "../config.js";
import { FaissStore } from "./faiss.js";
import { PineconeStore } from "./pinecone.js";

let storePromise;

/** Returns the configured vector store (singleton). Each store implements init/upsert/query/deleteDocument. */
export function getVectorStore() {
  storePromise ??= (async () => {
    const store =
      config.vectorStore === "pinecone"
        ? new PineconeStore({
            apiKey: config.pinecone.apiKey,
            indexName: config.pinecone.index,
            namespace: config.pinecone.namespace,
            dimension: config.embeddingDim,
          })
        : new FaissStore({ dir: path.join(config.dataDir, "faiss"), dimension: config.embeddingDim });
    await store.init();
    return store;
  })();
  return storePromise;
}
