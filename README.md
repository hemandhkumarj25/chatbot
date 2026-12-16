# AI-Powered Document Q&A Chatbot

A retrieval-augmented generation (RAG) chatbot in Node.js. Upload documents, ask questions, and get answers grounded in those documents with numbered citations.

**Stack:** Node.js · Express · FAISS (local) or Pinecone (cloud) · local embeddings via transformers.js · Claude (`claude-opus-5-5`) for answers.

## How it works

```
 Upload ─► Extract text ─► Chunk ─► Embed ─► Vector DB (FAISS / Pinecone)
                                                   │
 Question ─► Embed ─► Top-K similarity search ◄────┘
                               │
                 Retrieved chunks + question ─► Claude ─► Streamed answer with [1][2] citations
```

1. **Ingestion** ([src/ingest.js](src/ingest.js)): files are parsed ([src/loaders.js](src/loaders.js); PDF per page, DOCX, TXT, MD, HTML, CSV, JSON), split into ~1000-character overlapping chunks along paragraph and sentence boundaries ([src/chunker.js](src/chunker.js)), and embedded.
2. **Embeddings** ([src/embeddings.js](src/embeddings.js)): `all-MiniLM-L6-v2` runs locally (384 dims, normalized), so embedding needs no API key or per-call cost. The model (~23 MB) downloads on first use.
3. **Vector store** ([src/vectorstore/](src/vectorstore/)): choose one with `VECTOR_STORE`:
   - `faiss` (default): exact inner-product index (`IndexFlatIP`), saved to `./data/faiss/`.
   - `pinecone`: serverless index (cosine), created automatically on first run.
4. **Generation** ([src/rag.js](src/rag.js)): the top-K chunks above `MIN_SCORE` go to Claude as numbered sources. Claude answers only from them, cites them, and says when the documents don't contain the answer. The answer streams to the browser over Server-Sent Events.

## Setup

Requires Node.js 20+.

```bash
npm install
cp .env.example .env      # Windows: copy .env.example .env
```

Claude credentials: run `ant auth login` once (browser sign-in to a Claude Console account; the SDK picks it up automatically), **or** set `ANTHROPIC_API_KEY` in `.env` with a key from console.anthropic.com.

For Pinecone, also set `VECTOR_STORE=pinecone` and `PINECONE_API_KEY`.

## Run

```bash
npm start                 # http://localhost:3000
```

Drag documents into the sidebar, then ask questions. Expand "sources" under an answer to see the retrieved passages.

### CLI

```bash
npm run ingest -- samples/          # index a file or folder
node src/cli.js list                # list indexed documents
npm run ask -- "How much is the home office stipend?"
npm run chat                        # interactive multi-turn chat
```

## API

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Model and vector store in use |
| `GET` | `/api/documents` | List indexed documents |
| `POST` | `/api/documents` | Multipart upload, field `files` (up to 20 files, 25 MB each) |
| `DELETE` | `/api/documents/:id` | Remove a document and its vectors |
| `POST` | `/api/chat` | `{ "question": "...", "history": [{ "role": "user", "content": "..." }, ...] }`. Streams SSE events: `sources`, `token`, `done`, `error` |

## Configuration (`.env`)

| Variable | Default | Notes |
|---|---|---|
| `CLAUDE_MODEL` | `claude-opus-5-5` | |
| `CLAUDE_EFFORT` | `medium` | `low` is faster and cheaper; `high` is more thorough |
| `VECTOR_STORE` | `faiss` | `faiss` or `pinecone` |
| `CHUNK_SIZE` / `CHUNK_OVERLAP` | `1000` / `200` | Characters. Re-ingest after changing |
| `TOP_K` | `5` | Chunks retrieved per question |
| `MIN_SCORE` | `0.2` | Cosine-similarity cutoff for "relevant" |
| `EMBEDDING_MODEL` / `EMBEDDING_DIM` | `Xenova/all-MiniLM-L6-v2` / `384` | Changing the model requires re-ingesting, and a new Pinecone index if the dimension changes |

## Notes

- Re-uploading the same file content replaces its old chunks; document ids are content hashes.
- Follow-up questions include the previous user turn in the retrieval query, so "what about the second one?" still finds the right passages.
- Requests enable Claude's server-side refusal fallback (`fallbacks: "default"`). Remove it in [src/rag.js](src/rag.js) if you don't want it.
- The FAISS docstore keeps vectors in `data/faiss/docstore.json` so the index can be rebuilt after deletions. That works well up to tens of thousands of chunks; use Pinecone beyond that.
