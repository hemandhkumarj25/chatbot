import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";
import { loadDocument } from "./loaders.js";
import { chunkSections } from "./chunker.js";
import { embed } from "./embeddings.js";
import { getVectorStore } from "./vectorstore/index.js";

// Registry of ingested documents (works the same for FAISS and Pinecone).
const registryPath = () => path.join(config.dataDir, "documents.json");

export function listDocuments() {
  try {
    return JSON.parse(fs.readFileSync(registryPath(), "utf8"));
  } catch {
    return [];
  }
}

function saveDocuments(docs) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(registryPath(), JSON.stringify(docs, null, 2));
}

/** Load → chunk → embed → store. Re-ingesting the same file content replaces the old copy. */
export async function ingestDocument(buffer, filename) {
  const docId = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16);
  const sections = await loadDocument(buffer, filename);
  const chunks = chunkSections(sections, { chunkSize: config.chunkSize, chunkOverlap: config.chunkOverlap });
  if (chunks.length === 0) throw new Error(`No extractable text found in "${filename}"`);

  const vectors = await embed(chunks.map((c) => c.text));
  const store = await getVectorStore();
  await store.deleteDocument(docId);
  await store.upsert(
    chunks.map((c, i) => ({
      id: `${docId}#${i}`,
      vector: vectors[i],
      text: c.text,
      metadata: { docId, source: filename, page: c.page, chunk: i },
    })),
  );

  const doc = { id: docId, name: filename, chunks: chunks.length, size: buffer.length, addedAt: new Date().toISOString() };
  saveDocuments([...listDocuments().filter((d) => d.id !== docId), doc]);
  return doc;
}

/**
 * Load the files in backend/samples/ when the library is empty, so a fresh deployment
 * (e.g. Render's free plan, whose disk resets on restart) always has something to ask about.
 */
export async function seedSamplesIfEmpty() {
  if (!config.seedSamples || listDocuments().length > 0) return [];
  const dir = config.samplesDir;
  if (!fs.existsSync(dir)) return [];
  const added = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    if (!fs.statSync(file).isFile()) continue;
    try {
      added.push(await ingestDocument(fs.readFileSync(file), name));
    } catch (err) {
      console.warn(`Could not load sample ${name}: ${err.message}`);
    }
  }
  return added;
}

export async function deleteDocument(docId) {
  const store = await getVectorStore();
  const removed = await store.deleteDocument(docId);
  saveDocuments(listDocuments().filter((d) => d.id !== docId));
  return removed;
}
