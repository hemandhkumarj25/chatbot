#!/usr/bin/env node
// Command-line tools:
//   node src/cli.js ingest <file-or-folder> [...]
//   node src/cli.js ask "your question"
//   node src/cli.js list
//   node src/cli.js chat            (interactive)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { ingestDocument, listDocuments } from "./ingest.js";
import { SUPPORTED_EXTENSIONS } from "./loaders.js";
import { answer } from "./rag.js";

const [cmd, ...args] = process.argv.slice(2);

function collectFiles(p) {
  const stat = fs.statSync(p);
  if (stat.isFile()) return [p];
  return fs.readdirSync(p).flatMap((f) => collectFiles(path.join(p, f)));
}

async function ask(question, history = []) {
  let text = "";
  await answer(question, history, {
    onSources: (s) =>
      s.length && console.log(`\nSources: ${s.map((x) => `[${x.id}] ${x.source}${x.page ? ` p.${x.page}` : ""}`).join("  ")}\n`),
    onText: (t) => {
      text += t;
      process.stdout.write(t);
    },
  });
  console.log("\n");
  return text;
}

switch (cmd) {
  case "ingest": {
    const files = args
      .flatMap(collectFiles)
      .filter((f) => SUPPORTED_EXTENSIONS.includes(path.extname(f).toLowerCase()));
    if (!files.length) {
      console.error("No supported files found.");
      process.exit(1);
    }
    for (const f of files) {
      try {
        const doc = await ingestDocument(fs.readFileSync(f), path.basename(f));
        console.log(`✔ ${doc.name}: ${doc.chunks} chunks`);
      } catch (e) {
        console.error(`✘ ${f}: ${e.message}`);
      }
    }
    break;
  }
  case "list":
    console.table(listDocuments().map(({ id, name, chunks, addedAt }) => ({ id, name, chunks, addedAt })));
    break;
  case "ask":
    await ask(args.join(" "));
    break;
  case "chat": {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const history = [];
    console.log('Ask about your documents. Type "exit" to quit.');
    for (;;) {
      const q = (await rl.question("> ")).trim();
      if (!q || q === "exit") break;
      const a = await ask(q, history);
      history.push({ role: "user", content: q }, { role: "assistant", content: a });
    }
    rl.close();
    break;
  }
  default:
    console.log('Usage: node src/cli.js <ingest <paths...> | list | ask "question" | chat>');
}
