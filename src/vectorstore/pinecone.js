import { Pinecone } from "@pinecone-database/pinecone";

/**
 * Pinecone store. Creates a serverless index (cosine metric) on first run if
 * it doesn't exist. Record ids are "<docId>#<chunkNo>" so a document's chunks
 * can be listed by prefix and deleted.
 */
export class PineconeStore {
  constructor({ apiKey, indexName, namespace, dimension }) {
    if (!apiKey) throw new Error("PINECONE_API_KEY is required when VECTOR_STORE=pinecone");
    this.pc = new Pinecone({ apiKey });
    this.indexName = indexName;
    this.namespaceName = namespace;
    this.dimension = dimension;
  }

  async init() {
    const { indexes = [] } = await this.pc.listIndexes();
    if (!indexes.some((i) => i.name === this.indexName)) {
      console.log(`Creating Pinecone index "${this.indexName}" (dim ${this.dimension}, cosine)...`);
      await this.pc.createIndex({
        name: this.indexName,
        dimension: this.dimension,
        metric: "cosine",
        spec: { serverless: { cloud: "aws", region: "us-east-1" } },
        waitUntilReady: true,
      });
    }
    this.ns = this.pc.index(this.indexName).namespace(this.namespaceName);
  }

  async upsert(records) {
    const BATCH = 100;
    for (let i = 0; i < records.length; i += BATCH) {
      await this.ns.upsert({
        records: records.slice(i, i + BATCH).map((r) => ({
          id: r.id,
          values: r.vector,
          // Pinecone metadata can't hold null values.
          metadata: Object.fromEntries(
            Object.entries({ ...r.metadata, text: r.text }).filter(([, v]) => v !== null && v !== undefined),
          ),
        })),
      });
    }
  }

  async query(vector, topK) {
    const res = await this.ns.query({ vector, topK, includeMetadata: true });
    return (res.matches ?? []).map((m) => {
      const { text, ...metadata } = m.metadata ?? {};
      return { id: m.id, text, metadata: { page: null, ...metadata }, score: m.score ?? 0 };
    });
  }

  async deleteDocument(docId) {
    let deleted = 0;
    let paginationToken;
    do {
      const page = await this.ns.listPaginated({ prefix: `${docId}#`, paginationToken });
      const ids = (page.vectors ?? []).map((v) => v.id);
      if (ids.length) {
        await this.ns.deleteMany({ ids });
        deleted += ids.length;
      }
      paginationToken = page.pagination?.next;
    } while (paginationToken);
    return deleted;
  }
}
