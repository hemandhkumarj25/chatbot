/**
 * Recursive character splitter: tries to break on paragraphs, then lines,
 * then sentences, then words, so chunks keep natural boundaries.
 */
const SEPARATORS = ["\n\n", "\n", ". ", " ", ""];

function split(text, size, separators) {
  if (text.length <= size) return [text];
  const [sep, ...rest] = separators;
  if (sep === "") {
    const out = [];
    for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
    return out;
  }
  const parts = text.split(sep);
  const pieces = [];
  for (let i = 0; i < parts.length; i++) {
    const piece = i < parts.length - 1 ? parts[i] + sep : parts[i];
    if (piece.length > size) pieces.push(...split(piece, size, rest));
    else if (piece) pieces.push(piece);
  }
  return pieces;
}

function merge(pieces, size, overlap) {
  const chunks = [];
  let current = "";
  for (const piece of pieces) {
    if (current.length + piece.length > size && current) {
      chunks.push(current.trim());
      // Carry the tail of the previous chunk forward as overlap.
      current = current.slice(Math.max(0, current.length - overlap));
    }
    current += piece;
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

export function chunkText(text, { chunkSize = 1000, chunkOverlap = 200 } = {}) {
  const normalized = text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!normalized) return [];
  return merge(split(normalized, chunkSize, SEPARATORS), chunkSize, chunkOverlap).filter((c) => c.length > 20);
}

/** Chunk each section (e.g. PDF page) separately so every chunk keeps its page number. */
export function chunkSections(sections, opts) {
  const out = [];
  for (const { text, page } of sections) {
    for (const chunk of chunkText(text, opts)) out.push({ text: chunk, page });
  }
  return out;
}
