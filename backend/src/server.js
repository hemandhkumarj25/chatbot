import fs from "node:fs";
import express from "express";
import multer from "multer";
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { ingestDocument, deleteDocument, listDocuments, seedSamplesIfEmpty } from "./ingest.js";
import { answer, LLMError } from "./rag.js";
import { getVectorStore } from "./vectorstore/index.js";
import { SUPPORTED_EXTENSIONS } from "./loaders.js";

const app = express();
const activeModel = { gemini: config.gemini.model, openai: config.openai.model }[config.provider] ?? config.model;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// CORS: only for origins listed in CORS_ORIGINS (a separately hosted frontend).
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (config.corsOrigins.includes(origin) || config.corsOrigins.includes("*"))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") return res.sendStatus(204);
  }
  next();
});

app.use(express.json({ limit: "1mb" }));
if (config.frontendDir && fs.existsSync(config.frontendDir)) app.use(express.static(config.frontendDir));
else app.get("/", (_req, res) => res.json({ ok: true, service: "doc-qa-chatbot API", endpoints: ["/api/health", "/api/documents", "/api/chat"] }));

app.get("/api/health", (_req, res) =>
  res.json({ ok: true, model: activeModel, vectorStore: config.vectorStore, supported: SUPPORTED_EXTENSIONS }),
);

app.get("/api/documents", (_req, res) => res.json(listDocuments()));

app.post("/api/documents", upload.array("files", 20), async (req, res) => {
  if (!req.files?.length) return res.status(400).json({ error: "No files uploaded (field name: files)" });
  const results = [];
  for (const file of req.files) {
    // multer decodes filenames as latin1
    const name = Buffer.from(file.originalname, "latin1").toString("utf8");
    try {
      results.push({ ok: true, ...(await ingestDocument(file.buffer, name)) });
    } catch (err) {
      results.push({ ok: false, name, error: err.message });
    }
  }
  res.status(results.some((r) => r.ok) ? 200 : 400).json(results);
});

app.delete("/api/documents/:id", async (req, res) => {
  const removed = await deleteDocument(req.params.id);
  res.json({ ok: true, removedChunks: removed });
});

/**
 * Chat endpoint. Body: { question: string, history?: [{role, content}] }
 * Responds with Server-Sent Events: "sources" (once), "token" (many), "done" or "error".
 */
app.post("/api/chat", async (req, res) => {
  const { question, history = [] } = req.body ?? {};
  if (!question?.trim()) return res.status(400).json({ error: "question is required" });

  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  try {
    await answer(question.trim(), Array.isArray(history) ? history : [], {
      onSources: (sources) => send("sources", sources),
      onText: (text) => send("token", text),
    });
    send("done", {});
  } catch (err) {
    console.error(err);
    let message = "Something went wrong while generating the answer.";
    if (err instanceof LLMError) message = err.message;
    else if (err instanceof Anthropic.CredentialsError) message = "No Claude credentials found — set ANTHROPIC_API_KEY in .env (or run `ant auth login`).";
    else if (err instanceof Anthropic.AuthenticationError) message = "Claude API authentication failed — check ANTHROPIC_API_KEY.";
    else if (err instanceof Anthropic.RateLimitError) message = "Rate limited by the Claude API — try again shortly.";
    else if (err instanceof Anthropic.APIError) message = `Claude API error ${err.status}: ${err.message}`;
    send("error", { message });
  } finally {
    res.end();
  }
});

// Warm up the vector store before accepting traffic.
await getVectorStore();
app.listen(config.port, () => {
  console.log(`Doc Q&A chatbot running at http://localhost:${config.port}  (vector store: ${config.vectorStore}, model: ${activeModel})`);
  // After listening, so health checks pass while the embedding model downloads on a fresh host.
  seedSamplesIfEmpty()
    .then((docs) => docs.length && console.log(`Loaded ${docs.length} sample document(s): ${docs.map((d) => d.name).join(", ")}`))
    .catch((err) => console.warn("Sample seeding failed:", err.message));
});
