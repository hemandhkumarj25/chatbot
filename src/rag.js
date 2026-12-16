import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { embedOne } from "./embeddings.js";
import { getVectorStore } from "./vectorstore/index.js";

const client = new Anthropic(); // reads ANTHROPIC_API_KEY (or an `ant auth login` profile)

const SYSTEM_PROMPT = `You are a document Q&A assistant. Answer the user's question using only the numbered sources provided in their message.

- Cite the sources you rely on inline with their numbers in square brackets, e.g. [1] or [2][3].
- If the sources don't contain the answer, say so plainly instead of guessing; you may say what related information the sources do contain.
- Be concise and direct. Use short lists or tables when they make the answer clearer.`;

/** Find the chunks most relevant to the question. */
export async function retrieve(question, history = []) {
  // Include the previous user turn so follow-ups like "what about the second one?" still retrieve well.
  const lastUser = [...history].reverse().find((m) => m.role === "user");
  const searchText = lastUser ? `${lastUser.content}\n${question}` : question;

  const store = await getVectorStore();
  const results = await store.query(await embedOne(searchText), config.topK);
  const relevant = results.filter((r) => r.score >= config.minScore);
  // Broad questions ("summarize the document") match no passage strongly; send the best matches anyway
  // and let the model say if they don't answer the question.
  return relevant.length ? relevant : results;
}

function formatSources(chunks) {
  return chunks
    .map((c, i) => {
      const where = c.metadata.page ? `${c.metadata.source}, page ${c.metadata.page}` : c.metadata.source;
      return `<source id="${i + 1}" from="${where}">\n${c.text}\n</source>`;
    })
    .join("\n\n");
}

/**
 * Answer a question with retrieval-augmented generation.
 * Calls onSources(sources) once, then onText(delta) for each streamed piece of the answer.
 */
export async function answer(question, history, { onSources, onText }) {
  const chunks = await retrieve(question, history);
  onSources?.(
    chunks.map((c, i) => ({
      id: i + 1,
      source: c.metadata.source,
      page: c.metadata.page ?? null,
      score: Number(c.score.toFixed(3)),
      excerpt: c.text.slice(0, 300),
    })),
  );

  if (chunks.length === 0) {
    const msg = "I couldn't find anything relevant in the uploaded documents. Try rephrasing, or upload a document that covers this topic.";
    onText?.(msg);
    return msg;
  }

  const messages = [
    ...history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
    {
      role: "user",
      content: `<sources>\n${formatSources(chunks)}\n</sources>\n\nQuestion: ${question}`,
    },
  ];

  if (config.provider === "gemini") return streamGemini(messages, onText);
  if (config.provider === "openai") return streamOpenAI(messages, onText);

  const stream = client.beta.messages.stream({
    model: config.model,
    max_tokens: 16000,
    output_config: { effort: config.effort },
    // If the model declines on a safety classifier, the API retries on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM_PROMPT,
    messages,
  });

  stream.on("text", (delta) => onText?.(delta));
  const final = await stream.finalMessage();

  if (final.stop_reason === "refusal") {
    const msg = "\n\nI can't help with that request.";
    onText?.(msg);
  }
  return final.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
}

/** An error from the Gemini or OpenAI API, with a message fit to show the user. */
export class LLMError extends Error {}

const RETRYABLE = new Set([429, 500, 502, 503]);

/**
 * POST a streaming request, retrying busy/rate-limited responses (429/5xx) with backoff,
 * then moving on to the next model. Returns the first successful Response.
 */
async function postWithRetry(label, models, makeRequest) {
  let lastError;
  for (const m of [...new Set(models)]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
      const { url, init } = makeRequest(m);
      const res = await fetch(url, init);
      if (res.ok) return res;
      const text = await res.text();
      let detail = text;
      try { detail = JSON.parse(text).error?.message ?? text; } catch {}
      lastError = new LLMError(`${label} API error ${res.status} (${m}): ${detail}`);
      console.warn(lastError.message);
      if (res.status === 404) break; // model retired or unavailable to this key: try the next one
      if (!RETRYABLE.has(res.status)) throw lastError;
      // A 429 for exhausted quota won't clear by retrying.
      if (res.status === 429 && /quota/i.test(detail)) break; // try the next model
    }
  }
  throw lastError;
}

/** Read a Server-Sent Events body, calling onData(parsedJson) for each `data:` line. */
async function readSSE(res, onData) {
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      onData(JSON.parse(payload));
    }
  }
}

const REFUSAL_MSG = "\n\nI can't help with that request.";

/** Stream an answer from the Gemini API (REST + SSE, no extra dependency). */
async function streamGemini(messages, onText) {
  const { apiKey, model, fallbackModels } = config.gemini;
  if (!apiKey) throw new LLMError("No Gemini API key found — set GEMINI_API_KEY in .env.");

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
  });
  const res = await postWithRetry("Gemini", [model, ...fallbackModels], (m) => ({
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:streamGenerateContent?alt=sse`,
    init: { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }, body },
  }));

  let full = "";
  await readSSE(res, (data) => {
    const candidate = data.candidates?.[0];
    const text = (candidate?.content?.parts ?? []).map((p) => (p.thought ? "" : p.text ?? "")).join("");
    if (text) {
      full += text;
      onText?.(text);
    }
    if (candidate?.finishReason === "SAFETY" || data.promptFeedback?.blockReason) onText?.(REFUSAL_MSG);
  });
  return full;
}

/** Stream an answer from the OpenAI (ChatGPT) Chat Completions API. */
async function streamOpenAI(messages, onText) {
  const { apiKey, model, fallbackModels } = config.openai;
  if (!apiKey) throw new LLMError("No OpenAI API key found — set OPENAI_API_KEY in .env.");

  const res = await postWithRetry("OpenAI", [model, ...fallbackModels], (m) => ({
    url: "https://api.openai.com/v1/chat/completions",
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: m,
        stream: true,
        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages],
      }),
    },
  }));

  let full = "";
  await readSSE(res, (data) => {
    if (data.error) throw new LLMError(`OpenAI API error: ${data.error.message}`);
    const choice = data.choices?.[0];
    const text = choice?.delta?.content;
    if (text) {
      full += text;
      onText?.(text);
    }
    if (choice?.delta?.refusal || choice?.finish_reason === "content_filter") onText?.(REFUSAL_MSG);
  });
  return full;
}
