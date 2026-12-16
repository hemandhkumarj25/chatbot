import fs from "node:fs";
import path from "node:path";
import faiss from "faiss-node";

const { IndexFlatIP } = faiss;

/**
 * Local FAISS store. Uses an exact inner-product index over normalized vectors
 * (= cosine similarity). Chunk text, metadata and vectors are kept in a JSON
 * docstore next to the index so the index can be rebuilt after deletions.
 */
export class FaissStore {
  constructor({ dir, dimension }) {
    this.dir = dir;
    this.dimension = dimension;
    this.indexPath = path.join(dir, "faiss.index");
    this.storePath = path.join(dir, "docstore.json");
    this.entries = []; // position i in this array == FAISS label i
    this.index = new IndexFlatIP(dimension);
  }

  async init() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (fs.existsSync(this.storePath)) {
      this.entries = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
      if (fs.existsSync(this.indexPath)) {
        this.index = IndexFlatIP.read(this.indexPath);
      }
      if (this.index.ntotal() !== this.entries.length) this.#rebuild();
    }
  }

  #rebuild() {
    this.index = new IndexFlatIP(this.dimension);
    if (this.entries.length) this.index.add(this.entries.flatMap((e) => e.vector));
  }

  #persist() {
    fs.writeFileSync(this.storePath, JSON.stringify(this.entries));
    if (this.index.ntotal() > 0) this.index.write(this.indexPath);
    else if (fs.existsSync(this.indexPath)) fs.unlinkSync(this.indexPath);
  }

  async upsert(records) {
    // Replace any existing records with the same ids.
    const ids = new Set(records.map((r) => r.id));
    if (this.entries.some((e) => ids.has(e.id))) {
      this.entries = this.entries.filter((e) => !ids.has(e.id));
      this.#rebuild();
    }
    this.index.add(records.flatMap((r) => r.vector));
    this.entries.push(...records);
    this.#persist();
  }

  async query(vector, topK) {
    const n = this.index.ntotal();
    if (n === 0) return [];
    const { distances, labels } = this.index.search(vector, Math.min(topK, n));
    return labels
      .map((label, i) => ({ label, score: distances[i] }))
      .filter(({ label }) => label >= 0)
      .map(({ label, score }) => {
        const { vector: _v, ...rest } = this.entries[label];
        return { ...rest, score };
      });
  }

  async deleteDocument(docId) {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.metadata.docId !== docId);
    if (this.entries.length !== before) {
      this.#rebuild();
      this.#persist();
    }
    return before - this.entries.length;
  }
}
