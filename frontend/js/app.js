// Backend URL: empty when the backend serves this page; set in js/config.js when hosted separately.
const API = (window.APP_CONFIG?.apiBaseUrl || "").replace(/\/+$/, "");
const $ = (id) => document.getElementById(id);
const icon = (name) => `<svg class="i"><use href="#i-${name}"/></svg>`;
let history = [];
let controller = null;
let docCount = 0;

const SUGGESTIONS = [
  ["Summarize the documents", "Key points in a few bullets"],
  ["What are the main rules or requirements?", "Who, what and when"],
  ["List every number, amount and deadline", "Figures at a glance"],
  ["What should I know first?", "The essentials for a newcomer"],
];

/* ---------- Helpers ---------- */
function toast(msg, bad = false) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "show" + (bad ? " bad" : "");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = bad ? "bad" : ""), 3200);
}
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtSize = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const nearBottom = () => { const l = $("log"); return l.scrollHeight - l.scrollTop - l.clientHeight < 120; };
const scrollDown = (force) => { const l = $("log"); if (force || nearBottom()) l.scrollTop = l.scrollHeight; };

/** Small, safe Markdown renderer: escapes everything first, then adds formatting. */
function inline(s) {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/\[(\d{1,2})\]/g, '<button class="cite" data-cite="$1" aria-label="Source $1">$1</button>');
}
function markdown(src) {
  const lines = esc(src).split("\n");
  let html = "", i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; html += `<pre><code>${buf.join("\n")}</code></pre>`; continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const isSep = (r) => /^\s*\|?\s*:?-{2,}/.test(r);
      const head = cells(rows[0]);
      const body = rows.slice(isSep(rows[1] || "") ? 2 : 1).map(cells);
      html += `<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { html += `<h${h[1].length > 2 ? 4 : 3}>${inline(h[2])}</h${h[1].length > 2 ? 4 : 3}>`; i++; continue; }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items = [];
      while (i < lines.length && (/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        const l = lines[i];
        const nested = /^\s{2,}/.test(l) && items.length;
        if (!nested && items.length && /^\s*\d+[.)]/.test(l) !== ordered) break; // list type changed
        i++;
        if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
          const text = inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ""));
          if (nested) items[items.length - 1] += `<br>• ${text}`; else items.push(text);
        } else items[items.length - 1] += " " + inline(l.trim());
      }
      html += `<${ordered ? "ol" : "ul"}>${items.map((x) => `<li>${x}</li>`).join("")}</${ordered ? "ol" : "ul"}>`;
      continue;
    }
    if (!line.trim()) { i++; continue; }
    // Always consume the current line, so partial table rows or headings mid-stream can't stall the loop.
    const para = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*([-*•]|\d+[.)])\s|\s*\|.*\|\s*$)/.test(lines[i])) para.push(lines[i++]);
    html += `<p>${inline(para.join("<br>"))}</p>`;
  }
  return html;
}

/* ---------- Health ---------- */
fetch(API + "/api/health").then((r) => r.json()).then((h) => {
  const text = `${h.model} · ${h.vectorStore}`;
  $("meta").textContent = text; $("metaMobile").textContent = text;
  $("dot").classList.add("live");
}).catch(() => { $("meta").textContent = "Server unreachable"; });

/* ---------- Documents ---------- */
async function refreshDocs() {
  const docs = await (await fetch(API + "/api/documents")).json();
  docCount = docs.length;
  const list = $("docs");
  list.innerHTML = "";
  $("docCount").textContent = docs.length || "";
  $("menuBtn").toggleAttribute("data-n", docs.length > 0);
  if (docs.length) $("menuBtn").dataset.n = docs.length;
  if (!docs.length) list.innerHTML = '<li class="docs-empty">No documents yet. Upload one to get started.</li>';
  for (const d of docs) {
    // Build with textContent: filenames are user input and must not be parsed as HTML.
    const li = document.createElement("li"); li.className = "doc";
    const ext = document.createElement("span"); ext.className = "ext";
    ext.textContent = (d.name.split(".").pop() || "doc").slice(0, 4);
    const info = document.createElement("div"); info.className = "doc-info";
    const name = document.createElement("div"); name.className = "doc-name"; name.textContent = d.name; name.title = d.name;
    const meta = document.createElement("div"); meta.className = "doc-meta";
    meta.textContent = `${d.chunks} chunk${d.chunks === 1 ? "" : "s"} · ${fmtSize(d.size)}`;
    info.append(name, meta);
    const del = document.createElement("button"); del.className = "icon-btn"; del.innerHTML = icon("trash");
    del.setAttribute("aria-label", `Remove ${d.name}`);
    del.onclick = async () => {
      if (!confirm(`Remove “${d.name}” from the library?`)) return;
      await fetch(`${API}/api/documents/${d.id}`, { method: "DELETE" });
      toast(`Removed ${d.name}`);
      refreshDocs();
    };
    li.append(ext, info, del);
    list.append(li);
  }
  if (!history.length) renderHero();
}

async function uploadFiles(files) {
  if (!files.length) return;
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  const drop = $("drop");
  drop.classList.add("busy");
  $("dropTitle").textContent = `Indexing ${files.length} file${files.length > 1 ? "s" : ""}…`;
  $("dropSub").textContent = "Reading, chunking and embedding";
  try {
    const results = await (await fetch(API + "/api/documents", { method: "POST", body: fd })).json();
    const failed = results.filter((r) => !r.ok);
    if (failed.length) toast(failed.map((f) => `${f.name}: ${f.error}`).join(" · "), true);
    else toast(`Added ${results.length} document${results.length > 1 ? "s" : ""} to your library`);
  } catch (e) {
    toast("Upload failed: " + e.message, true);
  } finally {
    drop.classList.remove("busy");
    $("dropTitle").textContent = "Upload documents";
    $("dropSub").innerHTML = "Drop files here or browse<br />PDF · DOCX · TXT · MD · CSV · HTML";
    $("file").value = "";
    refreshDocs();
  }
}

$("file").onchange = (e) => uploadFiles([...e.target.files]);
$("attach").onclick = () => $("file").click();
$("drop").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file").click(); } };
const drop = $("drop");
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");

// Drop files anywhere in the window
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => { if (hasFiles(e)) { dragDepth++; $("overlay").classList.add("on"); } });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("overlay").classList.remove("on"); } });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0;
  $("overlay").classList.remove("on"); drop.classList.remove("over");
  uploadFiles([...e.dataTransfer.files]);
});

/* ---------- Drawer (mobile) ---------- */
const openDrawer = (on) => document.body.classList.toggle("drawer", on);
$("menuBtn").onclick = () => openDrawer(true);
$("scrim").onclick = () => openDrawer(false);
addEventListener("keydown", (e) => { if (e.key === "Escape") openDrawer(false); });

/* ---------- Chat ---------- */
function renderHero() {
  const log = $("log");
  log.innerHTML = "";
  const hero = document.createElement("section");
  hero.className = "hero";
  hero.innerHTML = `
    <div class="logo">${icon("spark")}</div>
    <h2>Ask your documents<br><span>anything.</span></h2>
    <p>${docCount
      ? `Answers are grounded in your ${docCount} document${docCount > 1 ? "s" : ""}, with citations you can check.`
      : "Upload a PDF, Word file or text document, then ask questions about it."}</p>
    <div class="chips"></div>`;
  const chips = hero.querySelector(".chips");
  if (docCount) {
    for (const [q, sub] of SUGGESTIONS) {
      const b = document.createElement("button");
      b.className = "chip";
      b.innerHTML = `${esc(q)}<small>${esc(sub)}</small>`;
      b.onclick = () => ask(q);
      chips.append(b);
    }
  } else {
    const b = document.createElement("button");
    b.className = "chip"; b.style.gridColumn = "1 / -1"; b.style.textAlign = "center";
    b.innerHTML = `<strong>Upload your first document</strong><small>PDF · DOCX · TXT · MD · CSV · HTML</small>`;
    b.onclick = () => $("file").click();
    chips.append(b);
  }
  log.append(hero);
}

function thread() {
  let t = $("log").querySelector(".thread");
  if (!t) { $("log").innerHTML = ""; t = document.createElement("div"); t.className = "thread"; $("log").append(t); }
  return t;
}

function newChat() {
  controller?.abort();
  history = [];
  renderHero();
  openDrawer(false);
  $("q").focus();
}
$("newChat").onclick = newChat;
$("newChatMobile").onclick = newChat;

function renderSources(container, sources) {
  if (!sources.length) return null;
  const wrap = document.createElement("div");
  wrap.className = "sources"; wrap.hidden = true;
  for (const s of sources) {
    const card = document.createElement("div");
    card.className = "src"; card.dataset.id = s.id;
    const head = document.createElement("div"); head.className = "src-head";
    const num = document.createElement("span"); num.className = "num"; num.textContent = s.id;
    const name = document.createElement("span"); name.className = "name";
    name.textContent = s.source + (s.page ? ` · p. ${s.page}` : "");
    const meter = document.createElement("span"); meter.className = "meter";
    meter.innerHTML = `<b style="width:${Math.max(6, Math.min(100, Math.round(s.score * 100)))}%"></b>`;
    const score = document.createElement("span"); score.className = "score"; score.textContent = `${Math.round(s.score * 100)}%`;
    head.append(num, name, meter, score);
    const p = document.createElement("p"); p.textContent = s.excerpt + "…";
    card.append(head, p);
    wrap.append(card);
  }
  container.append(wrap);
  return wrap;
}

async function ask(question) {
  if (controller) return;
  openDrawer(false);
  const t = thread();

  const u = document.createElement("div");
  u.className = "msg user"; u.textContent = question;
  t.append(u);

  const bot = document.createElement("div");
  bot.className = "msg bot";
  bot.innerHTML = `<div class="avatar">${icon("spark")}</div><div class="bubble"><div class="md"><span class="typing"><i></i><i></i><i></i></span></div></div>`;
  t.append(bot);
  const bubble = bot.querySelector(".bubble");
  const md = bot.querySelector(".md");
  scrollDown(true);

  let sources = [], answer = "", failed = false, aborted = false;
  controller = new AbortController();
  setBusy(true);

  try {
    const res = await fetch(API + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error((await res.json()).error);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const raw = buf.slice(0, i); buf = buf.slice(i + 2);
        const event = raw.match(/^event: (.*)$/m)?.[1];
        const data = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] ?? "null");
        if (event === "sources") sources = data;
        else if (event === "token") {
          const stick = nearBottom();
          answer += data;
          md.innerHTML = markdown(answer);
          md.classList.add("caret");
          if (stick) scrollDown(true);
        } else if (event === "error") { failed = true; showError(md, data.message, question); }
      }
    }
  } catch (e) {
    if (e.name === "AbortError") aborted = true;
    else { failed = true; showError(md, e.message, question); }
  } finally {
    md.classList.remove("caret");
    controller = null;
    setBusy(false);
  }

  if (aborted && !answer) md.innerHTML = '<p style="color:var(--muted)">Stopped.</p>';
  if (!failed && answer) {
    history.push({ role: "user", content: question }, { role: "assistant", content: answer });
    addActions(bubble, answer, sources);
  }
  scrollDown();
}

function showError(md, message, question) {
  md.innerHTML = `<div class="error">${icon("alert")}<span>${esc(message || "Something went wrong.")}</span></div>`;
  const actions = document.createElement("div"); actions.className = "actions";
  const retry = document.createElement("button"); retry.className = "ghost"; retry.innerHTML = `${icon("retry")}Try again`;
  retry.onclick = () => { md.closest(".msg").previousElementSibling?.remove(); md.closest(".msg").remove(); ask(question); };
  actions.append(retry);
  md.append(actions);
}

function addActions(bubble, answer, sources) {
  const actions = document.createElement("div"); actions.className = "actions";
  let panel = null;
  if (sources.length) {
    const toggle = document.createElement("button"); toggle.className = "ghost";
    toggle.setAttribute("aria-expanded", "false");
    toggle.innerHTML = `${icon("book")}${sources.length} source${sources.length > 1 ? "s" : ""}`;
    toggle.onclick = () => {
      const open = panel.hidden;
      panel.hidden = !open; toggle.setAttribute("aria-expanded", String(open));
    };
    actions.append(toggle);
    bubble.citeOpen = (id) => {
      panel.hidden = false; toggle.setAttribute("aria-expanded", "true");
      const card = panel.querySelector(`.src[data-id="${id}"]`);
      if (!card) return;
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      card.classList.add("flash"); setTimeout(() => card.classList.remove("flash"), 1200);
    };
  }
  const copy = document.createElement("button"); copy.className = "ghost"; copy.innerHTML = `${icon("copy")}Copy`;
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(answer); copy.innerHTML = `${icon("check")}Copied`; setTimeout(() => (copy.innerHTML = `${icon("copy")}Copy`), 1500); }
    catch { toast("Couldn't copy to the clipboard", true); }
  };
  actions.append(copy);
  bubble.append(actions);
  panel = renderSources(bubble, sources);
}

// Citation pills open the matching source card
$("log").addEventListener("click", (e) => {
  const c = e.target.closest(".cite");
  if (!c) return;
  c.closest(".bubble")?.citeOpen?.(c.dataset.cite);
});

/* ---------- Composer ---------- */
const q = $("q"), send = $("send");
function autosize() { q.style.height = "auto"; q.style.height = Math.min(q.scrollHeight, 200) + "px"; }
function setBusy(on) {
  send.classList.toggle("busy", on);
  send.setAttribute("aria-label", on ? "Stop" : "Send");
  send.disabled = !on && !q.value.trim();
}
q.addEventListener("input", () => { autosize(); if (!controller) send.disabled = !q.value.trim(); });
q.addEventListener("keydown", (e) => {
  const touch = matchMedia("(pointer: coarse)").matches;
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !touch) { e.preventDefault(); $("form").requestSubmit(); }
});
$("form").onsubmit = (e) => {
  e.preventDefault();
  if (controller) { controller.abort(); return; }
  const text = q.value.trim();
  if (!text) return;
  q.value = ""; autosize(); send.disabled = true;
  ask(text);
};

const narrow = matchMedia("(max-width: 480px)");
const setPlaceholder = () => (q.placeholder = narrow.matches ? "Ask a question…" : "Ask anything about your documents…");
narrow.addEventListener("change", setPlaceholder);
setPlaceholder();

renderHero();
refreshDocs();
