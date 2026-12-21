"use strict";
const $ = (id) => document.getElementById(id);
const els = {
  drawer: $("drawer"), scrim: $("scrim"), threadList: $("threadList"),
  threadSearch: $("threadSearch"), threadTitle: $("threadTitle"),
  cwdLabel: $("cwdLabel"), statusDot: $("statusDot"), banner: $("banner"),
  transcript: $("transcript"), approvals: $("approvals"), composer: $("composer"),
  prompt: $("promptInput"), sendBtn: $("sendBtn"), stopBtn: $("stopBtn"),
  hint: $("composerHint"), settings: $("settingsPanel"), cwdInput: $("cwdInput"),
  cwdHint: $("cwdHint"), model: $("modelSelect"), effort: $("effortSelect"),
  approval: $("approvalSelect"), sandbox: $("sandboxSelect"),
  account: $("accountInfo"), attachBtn: $("attachBtn"),
  fileInput: $("fileInput"), attachments: $("attachments"),
  mentionMenu: $("mentionMenu"), micBtn: $("micBtn"), notifyToggle: $("notifyToggle"),
  usageChip: $("usageChip"), usagePanel: $("usagePanel"), gitBtn: $("gitBtn"),
  gitPanel: $("gitPanel"), queueBar: $("queueBar"), queueBtn: $("queueBtn"),
  recentProjects: $("recentProjects"), skillsList: $("skillsList"), mcpList: $("mcpList"),
  themeSelect: $("themeSelect"), promptHighlight: $("promptHighlight"),
  snippetBtn: $("snippetBtn"), snippetBar: $("snippetBar"),
  snippetsInput: $("snippetsInput"), wakeLockToggle: $("wakeLockToggle"),
};

// Token: vem na URL impressa no Termux, fica salvo no navegador e sai da barra.
const urlParams = new URLSearchParams(location.search);
if (urlParams.get("token")) {
  localStorage.setItem("codexUiToken", urlParams.get("token"));
  history.replaceState(null, "", location.pathname);
}
const TOKEN = localStorage.getItem("codexUiToken") || "";
if (urlParams.get("token")) {
  urlParams.delete("token");
  history.replaceState(null, "", location.pathname + (urlParams.toString() ? "?" + urlParams : ""));
}

const settings = Object.assign(
  { cwd: "", model: "", effort: "", approval: "", sandbox: "", notify: false, recentProjects: [], theme: "auto", wakeLock: false,
  snippets: "Revisar diff | Revise o diff atual e aponte problemas reais, sem reescrever nada ainda.\nRodar testes | Rode os testes do projeto e corrija o que falhar.\nExplicar erro | Explique a causa raiz desse erro antes de propor correção.\nResumo | Resuma o que foi feito até aqui e o próximo passo." },
  (() => { try { return JSON.parse(localStorage.getItem("codexUiSettings") || "{}"); } catch { return {}; } })(),
);
function saveSettings() { localStorage.setItem("codexUiSettings", JSON.stringify(settings)); }

let currentThreadId = null;
let currentTurnId = null;
let running = false;
const activeTurns = new Map(); // threadId -> turnId (turno em segundo plano)
let openThreadSeq = 0;
const threadCache = new Map(); // threadId -> thread (abertura instantânea ao voltar)
let threadsCursor = null;
let threads = [];
let showArchived = false; // aba ativa da lista: conversas ou arquivadas
const items = new Map(); // itemId -> {data, el}
let tempUserEl = null;
let pendingAttachments = []; // {file, url}
let thinkingEl = null;
let usageSeq = 0;

function banner(message, info = false) {
  if (!message) { els.banner.hidden = true; return; }
  els.banner.hidden = false;
  els.banner.className = info ? "info" : "";
  els.banner.textContent = tr(message);
}
function setStatus(kind, label) {
  els.statusDot.className = `dot ${kind}`;
  els.statusDot.title = label || kind;
  els.hint.textContent = running
    ? tr("Codex trabalhando… enviar agora direciona o turno atual (steer).")
    : tr(label || "");
  els.stopBtn.hidden = !running;
  els.queueBtn.hidden = !running;
  els.sendBtn.textContent = running ? tr("Direcionar") : tr("Enviar");
}
function scrollBottom(force = false) {
  const el = els.transcript;
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 180;
  if (!force && !nearBottom) return;
  requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
async function rpc(method, params = {}) {
  const { result } = await api("/api/rpc", { method: "POST", body: JSON.stringify({ method, params }) });
  return result;
}

// ---------------------------------------------------------------------------
// Renderização de itens
// ---------------------------------------------------------------------------
function userText(item) {
  return (item.content || []).map((c) => {
    if (c.type === "text") return c.text;
    if (c.type === "localImage") return `[imagem: ${c.path}]`;
    if (c.type === "image") return "[imagem]";
    if (c.type === "skill") return `$${c.name}`;
    if (c.type === "mention") return `@${c.name}`;
    return "";
  }).filter(Boolean).join("\n");
}
function diffHtml(diff) {
  return `<div class="diff">${String(diff || "").split("\n").map((line) => {
    const cls = line.startsWith("+") && !line.startsWith("+++") ? "add"
      : line.startsWith("-") && !line.startsWith("---") ? "del" : "ctx";
    return `<div class="${cls}">${esc(line) || " "}</div>`;
  }).join("")}</div>`;
}
function statusLabel(item) {
  const bits = [item.status || ""];
  if (item.exitCode !== null && item.exitCode !== undefined) bits.push(`exit ${item.exitCode}`);
  if (item.durationMs) bits.push(`${(item.durationMs / 1000).toFixed(1)}s`);
  return bits.filter(Boolean).join(" · ");
}

function generatedImageSrc(item) {
  const result = typeof item.result === "string" ? item.result.trim() : "";
  if (result.startsWith("data:image/")) return result;
  if (/^[A-Za-z0-9+/=\s]+$/.test(result) && result.length > 100) {
    return `data:image/png;base64,${result.replace(/\s+/g, "")}`;
  }
  if (item.savedPath) return `/api/file?path=${encodeURIComponent(item.savedPath)}&token=${encodeURIComponent(TOKEN)}`;
  return "";
}

const commandToggles = new Map();
function commandOpenState(item) {
  if (commandToggles.has(item.id)) return commandToggles.get(item.id);
  return item.status === "inProgress";
}
document.addEventListener("toggle", (event) => {
  const details = event.target.closest?.(".cmd-details");
  if (details?.dataset?.itemId) commandToggles.set(details.dataset.itemId, details.open);
}, true);

function itemHtml(item) {
  switch (item.type) {
    case "userMessage": {
      const imgs = (item.content || []).filter((c) => c.type === "localImage").map((c) =>
        `<img class="bubble-img" alt="imagem anexada" src="/api/file?path=${encodeURIComponent(c.path)}&token=${encodeURIComponent(TOKEN)}">`).join("");
      const text = userText(item);
      return `<div class="msg user"><div class="bubble">${imgs}${text ? `<div>${esc(text)}</div>` : ""}</div></div>`;
    }
    case "agentMessage":
      return `<div class="msg agent"><div class="bubble">${md(item.text)}</div></div>`;
    case "plan":
      return `<div class="card"><div class="card-head"><span class="kind">Plano</span></div><div class="bubble">${md(item.text)}</div></div>`;
    case "reasoning": {
      const text = [...(item.summary || []), ...(item.content || [])].join("\n\n");
      if (!text.trim()) return "";
      return `<div class="card"><details><summary>Raciocínio (resumo)</summary><div class="bubble">${md(text)}</div></details></div>`;
    }
    case "commandExecution": {
      const out = item.aggregatedOutput || item._streamedOutput || "";
      const firstLine = String(item.command || "").split("\n")[0];
      const open = commandOpenState(item);
      return `<div class="card">
        <details class="cmd-details" data-item-id="${esc(item.id || "")}" ${open ? "open" : ""}>
          <summary><span class="kind">Comando</span> <span class="cmd-summary">$ ${esc(firstLine)}</span> <span class="status">${esc(statusLabel(item))}</span></summary>
          <div class="cmd">$ ${esc(item.command)}</div>
          <div class="muted small">${esc(item.cwd || "")}</div>
          ${out ? `<pre>${esc(out)}</pre>` : ""}
        </details>
      </div>`;
    }
    case "fileChange":
      return `<div class="card">
        <div class="card-head"><span class="kind">Alterações em arquivos</span><span class="status">${esc(statusLabel(item))}</span></div>
        ${(item.changes || []).map((c) => `
          <details open><summary>${esc(c.path)} <span class="muted">(${esc(c.kind?.type || c.kind || "")})</span></summary>
          ${diffHtml(c.diff)}</details>`).join("")}
      </div>`;
    case "turnDiff":
      return `<div class="card"><details><summary>Diff do turno</summary>${diffHtml(item.diff)}</details></div>`;
    case "turnPlan":
      return `<div class="card"><div class="card-head"><span class="kind">Plano do turno</span></div>
        ${item.explanation ? `<p>${esc(item.explanation)}</p>` : ""}
        <ol>${(item.plan || []).map((s) => `<li>${s.status === "completed" ? "✓ " : s.status === "inProgress" ? "▶ " : ""}${esc(s.step)}</li>`).join("")}</ol></div>`;
    case "contextCompaction":
      return `<div class="card muted small">Contexto compactado.</div>`;
    case "enteredReviewMode":
      return `<div class="card muted small">Revisão iniciada: ${esc(item.review || "")}</div>`;
    case "exitedReviewMode":
      return `<div class="card"><div class="card-head"><span class="kind">Revisão</span></div><div class="bubble">${md(item.review || "")}</div></div>`;
    case "webSearch":
      return `<div class="card"><div class="card-head"><span class="kind">Busca web</span></div><div>${esc(item.query || item.action?.query || "")}</div></div>`;
    case "mcpToolCall":
    case "dynamicToolCall": {
      const name = item.type === "mcpToolCall" ? `${item.server}/${item.tool}` : item.tool;
      const detail = item.error ? JSON.stringify(item.error, null, 2)
        : item.result ? JSON.stringify(item.result, null, 2)
        : (item.contentItems || []).map((c) => c.text || "").join("\n");
      return `<div class="card">
        <div class="card-head"><span class="kind">Ferramenta ${esc(name)}</span><span class="status">${esc(statusLabel(item))}</span></div>
        <details><summary>Detalhes</summary><pre>${esc(JSON.stringify(item.arguments ?? {}, null, 2))}${detail ? "\n\n" + esc(detail) : ""}</pre></details>
      </div>`;
    }
    case "imageGeneration": {
      const src = generatedImageSrc(item);
      const failed = item.failure || item.status === "failed";
      return `<div class="card">
        <div class="card-head"><span class="kind">Imagem gerada</span><span class="status">${esc(statusLabel(item))}</span></div>
        ${src ? `<img class="gen-img" alt="imagem gerada pelo Codex" title="Clique para ampliar e baixar" data-name="${esc((item.savedPath || "imagem-gerada.png").split("/").pop())}" src="${esc(src)}">`
          : failed ? `<div class="muted small">A geração da imagem falhou${item.failure?.message ? `: ${esc(item.failure.message)}` : "."}</div>`
          : `<div class="muted small">${item.status === "inProgress" ? "Gerando imagem…" : "Imagem gerada (sem prévia disponível)."}</div>`}
        ${item.revisedPrompt ? `<details><summary>Prompt revisado</summary><div class="bubble">${esc(item.revisedPrompt)}</div></details>` : ""}
        ${item.savedPath ? `<div class="muted small">${esc(item.savedPath)}</div>` : ""}
      </div>`;
    }
    case "imageView":
      return item.path ? `<div class="card">
        <div class="card-head"><span class="kind">Imagem</span></div>
        <img class="gen-img" alt="imagem" title="Clique para ampliar e baixar" data-name="${esc(item.path.split("/").pop())}" src="/api/file?path=${encodeURIComponent(item.path)}&token=${encodeURIComponent(TOKEN)}">
        <div class="muted small">${esc(item.path)}</div>
      </div>` : "";
    default:
      return `<div class="card"><details><summary>${esc(item.type || "item")}</summary><pre>${esc(JSON.stringify(item, null, 2))}</pre></details></div>`;
  }
}

function upsertItem(item) {
  if (!item || !item.id) return;
  if (item.type === "userMessage" && tempUserEl) { tempUserEl.remove(); tempUserEl = null; }
  if (item.type === "agentMessage" && thinkingEl) { thinkingEl.remove(); thinkingEl = null; }
  const prev = items.get(item.id);
  const data = prev ? { ...prev.data, ...item } : item;
  if (prev?.data._streamedOutput && !data.aggregatedOutput) data._streamedOutput = prev.data._streamedOutput;
  const html = itemHtml(data);
  let el = prev?.el;
  if (!el) {
    el = document.createElement("div");
    el.className = "msg-new";
    els.transcript.appendChild(el);
    setTimeout(() => el.classList.remove("msg-new"), 300);
  }
  el.innerHTML = html;
  el.style.display = html ? "" : "none";
  items.set(item.id, { data, el });
  scrollBottom();
}

const pendingDeltaRender = new Set();
function appendDelta(itemId, makeItem, apply) {
  let entry = items.get(itemId);
  if (!entry) { upsertItem(makeItem()); entry = items.get(itemId); }
  apply(entry.data);
  if (pendingDeltaRender.has(itemId)) return;
  pendingDeltaRender.add(itemId);
  requestAnimationFrame(() => {
    pendingDeltaRender.delete(itemId);
    const current = items.get(itemId);
    if (!current) return;
    current.el.innerHTML = itemHtml(current.data);
    current.el.style.display = "";
    scrollBottom();
  });
}

function clearTranscript(emptyText) {
  els.transcript.innerHTML = "";
  items.clear();
  tempUserEl = null; thinkingEl = null;
  if (emptyText) {
    const div = document.createElement("div");
    div.className = "empty";
    div.textContent = emptyText;
    els.transcript.appendChild(div);
  }
}
function removeEmpty() { els.transcript.querySelector(".empty")?.remove(); }

function showThinking() {
  if (thinkingEl) return;
  thinkingEl = document.createElement("div");
  thinkingEl.className = "thinking";
  thinkingEl.innerHTML = `<span class="thinking-dot"></span><span class="thinking-dot"></span><span class="thinking-dot"></span><span class="muted small">Codex trabalhando</span>`;
  els.transcript.appendChild(thinkingEl);
  scrollBottom();
}

// ---------------------------------------------------------------------------
// Conversas
// ---------------------------------------------------------------------------
function threadTitle(t) { return t.name || t.preview || t.id.slice(0, 8); }
function pinnedIds() { return Array.isArray(settings.pinnedThreads) ? settings.pinnedThreads : []; }
function isPinned(id) { return pinnedIds().includes(id); }
function mainIds() { return Array.isArray(settings.mainThreads) ? settings.mainThreads : []; }
function isMain(id) { return mainIds().includes(id); }
function toggleMain(id) {
  const mains = mainIds();
  settings.mainThreads = mains.includes(id) ? mains.filter((m) => m !== id) : [id, ...mains];
  saveSettings();
  renderThreadList();
}
function togglePin(id) {
  const pins = pinnedIds();
  settings.pinnedThreads = pins.includes(id) ? pins.filter((p) => p !== id) : [id, ...pins];
  saveSettings();
  renderThreadList();
}
function sortThreads(list) {
  const pins = pinnedIds();
  const mains = mainIds();
  return [...list].sort((a, b) => {
    const ma = mains.includes(a.id) ? 0 : 1, mb = mains.includes(b.id) ? 0 : 1;
    if (ma !== mb) return ma - mb;
    const pa = pins.indexOf(a.id), pb = pins.indexOf(b.id);
    if (pa >= 0 && pb >= 0) return pa - pb;
    if (pa >= 0) return -1;
    if (pb >= 0) return 1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}
function renderThreadList() {
  const q = els.threadSearch.value.trim().toLowerCase();
  const list = sortThreads(threads.filter((t) => !q || threadTitle(t).toLowerCase().includes(q) || (t.cwd || "").toLowerCase().includes(q)));
  els.threadList.innerHTML = list.length ? "" : `<div class="muted small" style="padding:8px">${showArchived ? "Nenhuma conversa arquivada." : "Nenhuma conversa encontrada."}</div>`;
  let lastSection = null;
  for (const t of list) {
    const section = showArchived ? null : (isMain(t.id) ? tr("Principais") : tr("Específicas"));
    if (section && section !== lastSection && list.some((x) => isMain(x.id))) {
      const head = document.createElement("div");
      head.className = "thread-section";
      head.textContent = section;
      els.threadList.appendChild(head);
      lastSection = section;
    }
    const row = document.createElement("div");
    row.className = "thread-row";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "thread-item" + (t.id === currentThreadId ? " active" : "");
    const when = t.updatedAt ? new Date(t.updatedAt * 1000).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    btn.innerHTML = `<div class="t">${isPinned(t.id) && !showArchived ? "📌 " : ""}${esc(threadTitle(t))}</div><div class="m">${esc((t.cwd || "").split("/").pop())} · ${esc(when)} · ${esc(t.source || "")}</div>`;
    btn.onclick = () => openThread(t.id).catch(showError);
    btn.oncontextmenu = (event) => { event.preventDefault(); openThreadMenu(t, event.clientX, event.clientY); };
    const menuBtn = document.createElement("button");
    menuBtn.type = "button";
    menuBtn.className = "thread-menu-btn";
    menuBtn.textContent = "⋮";
    menuBtn.title = "Opções da conversa";
    menuBtn.setAttribute("aria-label", `Opções de ${threadTitle(t)}`);
    menuBtn.onclick = (event) => {
      event.stopPropagation();
      const r = menuBtn.getBoundingClientRect();
      openThreadMenu(t, r.right, r.bottom);
    };
    row.appendChild(btn);
    row.appendChild(menuBtn);
    els.threadList.appendChild(row);
  }
}

function threadMenuActions(archived = showArchived, pinned = false, main = false) {
  return [
    { id: "open", label: "Abrir" },
    ...(archived ? [] : [{ id: "pin", label: pinned ? "Desafixar" : "📌 Fixar no topo" }]),
    ...(archived ? [] : [{ id: "main", label: main ? "Mover para Específicas" : "⭐ Mover para Principais" }]),
    { id: "rename", label: "Renomear…" },
    { id: "fork", label: "Duplicar (fork)" },
    { id: "copyId", label: "Copiar ID" },
    archived
      ? { id: "unarchive", label: "Desarquivar" }
      : { id: "archive", label: "Arquivar", danger: true },
  ];
}

let threadMenuTarget = null;
function openThreadMenu(thread, x, y) {
  threadMenuTarget = thread;
  const menu = document.getElementById("threadMenu");
  if (!menu) return;
  menu.innerHTML = threadMenuActions(showArchived, isPinned(thread.id), isMain(thread.id)).map((a) =>
    `<button type="button" class="thread-menu-item${a.danger ? " danger" : ""}" data-action="${a.id}">${esc(a.label)}</button>`).join("");
  menu.hidden = false;
  const w = 200, h = menu.offsetHeight || 190;
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - h - 8))}px`;
  menu.querySelector(".thread-menu-item")?.focus();
}
function closeThreadMenu() {
  const menu = document.getElementById("threadMenu");
  if (menu) menu.hidden = true;
  threadMenuTarget = null;
}
async function renameThreadById(id, currentName) {
  const name = prompt("Nome da conversa:", currentName || "");
  if (!name?.trim()) return;
  await rpc("thread/name/set", { threadId: id, name: name.trim() });
  if (id === currentThreadId) els.threadTitle.textContent = name.trim();
  refreshThreads().catch(() => {});
}
async function forkThreadById(id) {
  const result = await rpc("thread/fork", { threadId: id, ...overridesForThread() });
  await openThread(result.thread.id);
  banner("Fork criado: você está na cópia, o histórico original ficou intacto.", true);
}
async function archiveThreadById(id) {
  if (!confirm("Arquivar esta conversa? Ela sai desta lista e fica na aba Arquivadas, onde dá para desarquivar.")) return;
  await rpc("thread/archive", { threadId: id });
  if (id === currentThreadId) newThread();
  refreshThreads().catch(() => {});
}
async function unarchiveThreadById(id) {
  await rpc("thread/unarchive", { threadId: id });
  banner("Conversa desarquivada: ela voltou para a lista de conversas.", true);
  refreshThreads().catch(() => {});
}
document.addEventListener("click", (event) => {
  const item = event.target.closest?.(".thread-menu-item");
  if (item && threadMenuTarget) {
    const thread = threadMenuTarget;
    closeThreadMenu();
    const action = item.dataset.action;
    (async () => {
      if (action === "open") await openThread(thread.id);
      else if (action === "rename") await renameThreadById(thread.id, threadTitle(thread));
      else if (action === "fork") await forkThreadById(thread.id);
      else if (action === "copyId") { await navigator.clipboard.writeText(thread.id); banner("ID da conversa copiado.", true); }
      else if (action === "pin") togglePin(thread.id);
      else if (action === "main") toggleMain(thread.id);
      else if (action === "archive") await archiveThreadById(thread.id);
      else if (action === "unarchive") await unarchiveThreadById(thread.id);
    })().catch(showError);
    return;
  }
  if (!event.target.closest?.("#threadMenu")) closeThreadMenu();
});
addEventListener("resize", closeThreadMenu);
els.threadList.addEventListener("scroll", closeThreadMenu, { passive: true });

async function refreshThreads() {
  const result = await rpc("thread/list", {
    limit: 60, sortKey: "updated_at", archived: showArchived,
    sourceKinds: ["cli", "vscode", "appServer", "exec"],
  });
  threads = result.data || [];
  threadsCursor = result.nextCursor || null;
  $("moreThreadsBtn").hidden = !threadsCursor;
  renderThreadList();
}
$("moreThreadsBtn").onclick = async () => {
  if (!threadsCursor) return;
  try {
    const result = await rpc("thread/list", {
      limit: 60, sortKey: "updated_at", cursor: threadsCursor, archived: showArchived,
      sourceKinds: ["cli", "vscode", "appServer", "exec"],
    });
    const known = new Set(threads.map((t) => t.id));
    threads = [...threads, ...(result.data || []).filter((t) => !known.has(t.id))];
    threadsCursor = result.nextCursor || null;
    $("moreThreadsBtn").hidden = !threadsCursor;
    renderThreadList();
  } catch (err) { showError(err); }
};
function setShowArchived(value) {
  if (showArchived === value) return;
  showArchived = value;
  $("threadsTabActive")?.classList.toggle("active", !value);
  $("threadsTabArchived")?.classList.toggle("active", value);
  threadsCursor = null;
  refreshThreads().catch(showError);
}
$("threadsTabActive")?.addEventListener("click", () => setShowArchived(false));
$("threadsTabArchived")?.addEventListener("click", () => setShowArchived(true));
function overridesForThread() {
  const o = {};
  if (settings.model) o.model = settings.model;
  if (settings.approval) o.approvalPolicy = settings.approval;
  if (settings.sandbox) o.sandbox = settings.sandbox;
  return o;
}
async function openThread(threadId) {
  closeDrawer();
  banner(tr("Carregando conversa…"), true);
  const seq = ++openThreadSeq;
  const cached = threadCache.get(threadId);
  const result = cached ? { thread: cached } : await rpc("thread/resume", { threadId, ...overridesForThread() });
  if (!cached) threadCache.set(threadId, result.thread);
  if (seq !== openThreadSeq) return; // outra abertura venceu a corrida
  banner("");
  const thread = result.thread;
  lastTokenUsage = null;
  currentThreadId = thread.id;
  currentTurnId = null;
  running = thread.status?.type === "active";
  els.threadTitle.textContent = threadTitle(thread);
  if (thread.cwd) {
    settings.cwd = thread.cwd;
    els.cwdInput.value = thread.cwd;
    saveSettings();
    updateCwdLabel();
  }
  clearTranscript();
  const allTurns = thread.turns || [];
  const PAGE = 30;
  let shownFrom = Math.max(0, allTurns.length - PAGE);
  const renderTurns = (from, to) => {
    for (const turn of allTurns.slice(from, to)) {
      for (const item of turn.items || []) upsertItem(item);
      if (turn.status === "inProgress") { currentTurnId = turn.id; running = true; }
    }
  };
  renderTurns(shownFrom, allTurns.length);
  if (shownFrom > 0) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn ghost small";
    btn.textContent = tr("Carregar turnos anteriores");
    btn.onclick = () => {
      shownFrom = Math.max(0, shownFrom - PAGE);
      clearTranscript();
      renderTurns(shownFrom, allTurns.length);
      if (shownFrom > 0) els.transcript.prepend(btn);
    };
    els.transcript.prepend(btn);
  }
  if (!els.transcript.children.length) clearTranscript("Conversa sem itens visíveis. Envie uma mensagem para continuar.");
  if (running && currentTurnId) activeTurns.set(thread.id, currentTurnId);
  setStatus(running ? "running" : "ready", running ? "" : tr("Conectado ao codex app-server local."));
  renderThreadList();
  renderUsagePanel();
  scrollBottom(true);
  processQueue();
}

const WELCOME_SUGGESTIONS = [
  ["🔍 Revisar o diff", "Revise o diff atual e aponte problemas reais, sem reescrever nada ainda."],
  ["🧪 Rodar os testes", "Rode os testes do projeto e corrija o que falhar."],
  ["🧭 Explicar o projeto", "Explique a estrutura deste projeto e onde fica cada parte."],
  ["🐛 Caçar bugs", "Faça uma análise geral do código para encontrar bugs."],
  ["📝 Resumir o estado", "Resuma o estado atual do projeto e o próximo passo."],
  ["🚀 Próxima melhoria", "Qual a próxima melhoria de maior impacto aqui? Implemente."],
];
function renderWelcome() {
  const hour = new Date().getHours();
  const greeting = hour < 6 ? "Boa madrugada" : hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const project = (settings.cwd || "").split("/").filter(Boolean).pop() || "seu projeto";
  const div = document.createElement("div");
  div.className = "welcome";
  div.innerHTML = `<div class="welcome-logo">&gt;_</div>
    <h1>${esc(tr(greeting))}. ${esc(tr("Vamos codar?"))}</h1>
    <p class="muted">${esc(tr("Nova conversa em"))} <strong>${esc(project)}</strong>. ${esc(tr("A sessão só é criada no primeiro envio, igual a abrir o codex nesse projeto."))}</p>
    <div class="welcome-grid">${WELCOME_SUGGESTIONS.map(([label, prompt], i) =>
      `<button type="button" class="welcome-card" data-suggestion="${i}">${esc(tr(label))}</button>`).join("")}</div>`;
  div.querySelectorAll("[data-suggestion]").forEach((btn) => {
    btn.onclick = () => {
      els.prompt.value = WELCOME_SUGGESTIONS[Number(btn.dataset.suggestion)][1];
      els.prompt.dispatchEvent(new Event("input"));
      els.prompt.focus();
    };
  });
  els.transcript.appendChild(div);
}

function newThread() {
  openThreadSeq++;
  currentThreadId = null;
  currentTurnId = null;
  running = false;
  lastTokenUsage = null;
  els.threadTitle.textContent = tr("Nova conversa");
  clearTranscript();
  renderWelcome();
  setStatus("ready", tr("Conectado ao codex app-server local."));
  renderThreadList();
  closeDrawer();
  els.prompt.focus();
}

// ---------------------------------------------------------------------------
// Envio / comandos locais
// ---------------------------------------------------------------------------
async function ensureThread() {
  if (currentThreadId) return currentThreadId;
  const result = await rpc("thread/start", { cwd: settings.cwd || undefined, ...overridesForThread() });
  currentThreadId = result.thread.id;
  els.threadTitle.textContent = tr("Conversa em andamento");
  removeEmpty();
  refreshThreads().catch(() => {});
  return currentThreadId;
}
function turnOverrides() {
  const o = {};
  if (settings.model) o.model = settings.model;
  if (settings.effort) o.effort = settings.effort;
  if (settings.approval) o.approvalPolicy = settings.approval;
  return o;
}
const IMAGE_ATTACHMENT_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const IMAGE_ATTACHMENT_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif"];
const IMAGE_ATTACHMENT_LIMIT = 12_000_000;
const FILE_ATTACHMENT_LIMIT = 25_000_000;
const MAX_ATTACHMENTS = 4;

function attachmentKind(file) {
  const type = String(file?.type || "").toLowerCase();
  const name = String(file?.name || "").toLowerCase();
  if (IMAGE_ATTACHMENT_TYPES.includes(type)) return "image";
  if (!type && IMAGE_ATTACHMENT_EXTS.some((ext) => name.endsWith(ext))) return "image";
  return "file";
}
function attachmentLimit(file) {
  return attachmentKind(file) === "image" ? IMAGE_ATTACHMENT_LIMIT : FILE_ATTACHMENT_LIMIT;
}
function formatFileSize(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1000) return `${size} B`;
  if (size < 1_000_000) return `${(size / 1000).toFixed(size < 10_000 ? 1 : 0)} KB`;
  return `${(size / 1_000_000).toFixed(size < 10_000_000 ? 1 : 0)} MB`;
}
function buildFileReferencePrompt(text, savedFiles) {
  if (!savedFiles?.length) return text || "";
  const lines = savedFiles.map((saved) =>
    `- ${saved.relativePath} (${tr("caminho completo")}: ${saved.path})`);
  const reference = `${tr("Arquivos anexados — leia estes arquivos locais:")}\n${lines.join("\n")}`;
  return text ? `${text}\n\n${reference}` : reference;
}

async function uploadAttachment(file) {
  const res = await fetch(`/api/upload?name=${encodeURIComponent(file.name || "imagem")}`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": file.type },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload falhou (HTTP ${res.status})`);
  return data.path;
}
async function uploadProjectFile(file) {
  const query = new URLSearchParams({
    name: file.name || "arquivo",
    cwd: settings.cwd || "",
  });
  const res = await fetch(`/api/upload-file?${query}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": file.type || "application/octet-stream",
    },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload falhou (HTTP ${res.status})`);
  return data;
}
async function sendPrompt(text, attachments = []) {
  removeEmpty();
  const hasImages = attachments.some((a) => attachmentKind(a.file) === "image");
  const hasFiles = attachments.some((a) => attachmentKind(a.file) === "file");
  const shownText = text || (hasImages && hasFiles
    ? tr("Analise os anexos.")
    : hasFiles
      ? tr("Analise os arquivos anexados.")
      : tr("Analise a imagem anexada."));
  els.transcript.querySelector(".welcome")?.remove();
  tempUserEl = document.createElement("div");
  tempUserEl.innerHTML = `<div class="msg user"><div class="bubble">${
    attachments.map((a) => attachmentKind(a.file) === "image"
      ? `<img class="bubble-img" alt="${esc(tr("imagem anexada"))}" src="${a.url}">`
      : `<div class="bubble-file"><span aria-hidden="true">📄</span><span>${esc(a.file.name || tr("arquivo"))}</span><small>${esc(formatFileSize(a.file.size))}</small></div>`).join("")
  }<div>${esc(shownText)}</div></div></div>`;
  els.transcript.appendChild(tempUserEl);
  scrollBottom();
  const input = [];
  const savedFiles = [];
  for (const a of attachments) {
    if (attachmentKind(a.file) === "image") {
      input.push({ type: "localImage", path: await uploadAttachment(a.file) });
    } else {
      savedFiles.push(await uploadProjectFile(a.file));
    }
  }
  const promptText = buildFileReferencePrompt(text || shownText, savedFiles);
  input.unshift({ type: "text", text: promptText });
  const threadId = await ensureThread();
  if (running && currentTurnId) {
    await rpc("turn/steer", { threadId, expectedTurnId: currentTurnId, input });
    return;
  }
  running = true;
  setStatus("running");
  showThinking();
  const result = await rpc("turn/start", { threadId, input, ...turnOverrides() });
  currentTurnId = result.turn?.id || currentTurnId;
}
async function handleSlash(text) {
  const [cmd, ...rest] = text.split(/\s+/);
  const arg = rest.join(" ");
  switch (cmd) {
    case "/help":
      banner("Comandos locais: /new (nova conversa) · /resume (lista) · /compact · /review [instruções] · /status · /clear. Qualquer outro texto vai para o Codex como prompt — inclusive $skills.", true);
      return true;
    case "/new": case "/clear": newThread(); return true;
    case "/resume": openDrawer(); return true;
    case "/status": {
      const state = await api("/api/state");
      await refreshUsage().catch(() => {});
      const primary = usageState.rateLimits?.rateLimits?.primary;
      banner(`app-server: ${state.running ? "rodando" : "parado"} · cwd: ${settings.cwd} · thread: ${currentThreadId || "(nova)"} · turno: ${running ? "em andamento" : "ocioso"}${primary ? ` · uso da janela principal: ${Math.round(primary.usedPercent)}%` : ""}`, true);
      return true;
    }
    case "/compact": {
      const threadId = await ensureThread();
      await rpc("thread/compact/start", { threadId });
      banner("Compactação solicitada.", true);
      return true;
    }
    case "/review": {
      const threadId = await ensureThread();
      running = true; setStatus("running"); showThinking();
      const target = arg ? { type: "custom", instructions: arg } : { type: "uncommittedChanges" };
      const result = await rpc("review/start", { threadId, target, delivery: "inline" });
      currentTurnId = result.turn?.id || currentTurnId;
      return true;
    }
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Aprovações e pedidos do servidor
// ---------------------------------------------------------------------------
async function respond(id, result, error) {
  try {
    await api("/api/respond", { method: "POST", body: JSON.stringify({ id, result, error }) });
  } catch (err) {
    // 409 = já resolvido (clique duplo, outra aba): o cartão só precisa sumir.
    if (!/já resolvido/.test(err.message)) throw err;
  } finally {
    document.getElementById(`approval-${id}`)?.remove();
  }
}
function approvalCard(id, title, bodyHtml, actions) {
  document.getElementById(`approval-${id}`)?.remove();
  const card = document.createElement("div");
  card.className = "approval";
  card.id = `approval-${id}`;
  card.innerHTML = `<h3>${esc(title)}</h3>${bodyHtml}<div class="actions"></div>`;
  const actionsEl = card.querySelector(".actions");
  for (const [label, cls, fn] of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn ${cls}`;
    btn.textContent = label;
    btn.onclick = () => {
      for (const b of actionsEl.querySelectorAll("button")) b.disabled = true;
      fn().catch((err) => {
        for (const b of actionsEl.querySelectorAll("button")) b.disabled = false;
        showError(err);
      });
    };
    actionsEl.appendChild(btn);
  }
  if (pendingApprovalNote) {
    const note = document.createElement("div");
    note.className = "muted small";
    note.textContent = pendingApprovalNote;
    card.insertBefore(note, card.children[1] || null);
    pendingApprovalNote = "";
  }
  els.approvals.appendChild(card);
  els.approvals.scrollTop = els.approvals.scrollHeight;
  card.tabIndex = -1;
  card.focus({ preventScroll: true });
}
let pendingApprovalNote = "";
function renderServerRequest(msg) {
  const { id, method, params = {} } = msg;
  pendingApprovalNote = params.threadId && currentThreadId && params.threadId !== currentThreadId
    ? "⚠ Pedido de outra conversa (turno em segundo plano)."
    : "";
  notifyUser("Codex precisa de você",
    method.includes("requestApproval") ? "Aprovação aguardando na UI."
    : method.includes("requestUserInput") ? "O Codex fez uma pergunta."
    : `Pedido aguardando: ${method}`);
  if (method === "item/commandExecution/requestApproval") {
    approvalCard(id, "Aprovar comando?",
      `${params.reason ? `<p>${esc(params.reason)}</p>` : ""}
       <pre style="background:var(--code-bg);color:#e6edf3;border-radius:10px;padding:11px;overflow-x:auto">${esc(params.command || "(comando no item acima)")}</pre>
       <div class="muted small">${esc(params.cwd || "")}</div>`,
      [
        ["Aprovar", "primary", () => respond(id, { decision: "accept" })],
        ["Aprovar na sessão", "", () => respond(id, { decision: "acceptForSession" })],
        ["Recusar", "danger", () => respond(id, { decision: "decline" })],
        ["Cancelar turno", "ghost", () => respond(id, { decision: "cancel" })],
      ]);
  } else if (method === "item/fileChange/requestApproval") {
    const item = items.get(params.itemId)?.data;
    approvalCard(id, "Aprovar alterações em arquivos?",
      `${params.reason ? `<p>${esc(params.reason)}</p>` : ""}
       ${params.grantRoot ? `<p class="muted small">Raiz pedida: ${esc(params.grantRoot)}</p>` : ""}
       ${(item?.changes || []).map((c) => `<details open><summary>${esc(c.path)}</summary>${diffHtml(c.diff)}</details>`).join("")}`,
      [
        ["Aprovar", "primary", () => respond(id, { decision: "accept" })],
        ["Aprovar na sessão", "", () => respond(id, { decision: "acceptForSession" })],
        ["Recusar", "danger", () => respond(id, { decision: "decline" })],
        ["Cancelar turno", "ghost", () => respond(id, { decision: "cancel" })],
      ]);
  } else if (method === "item/permissions/requestApproval") {
    const granted = {};
    if (params.permissions?.network) granted.network = params.permissions.network;
    if (params.permissions?.fileSystem) granted.fileSystem = params.permissions.fileSystem;
    approvalCard(id, "Conceder permissões extras?",
      `${params.reason ? `<p>${esc(params.reason)}</p>` : ""}
       <pre style="background:var(--code-bg);color:#e6edf3;border-radius:10px;padding:11px;overflow-x:auto">${esc(JSON.stringify(params.permissions, null, 2))}</pre>
       <div class="muted small">${esc(params.cwd || "")}</div>`,
      [
        ["Permitir neste turno", "primary", () => respond(id, { permissions: granted, scope: "turn" })],
        ["Permitir na sessão", "", () => respond(id, { permissions: granted, scope: "session" })],
        ["Recusar", "danger", () => respond(id, { permissions: {}, scope: "turn" })],
      ]);
  } else if (method === "item/tool/requestUserInput") {
    const questions = params.questions || [];
    const body = questions.map((q, qi) => `
      <div class="q" data-qid="${esc(q.id)}">
        <strong>${esc(q.header || "Pergunta")}</strong>
        <p>${esc(q.question)}</p>
        ${(q.options || []).map((o) => `
          <label><input type="radio" name="q-${id}-${qi}" value="${esc(o.label)}">
          <span><strong>${esc(o.label)}</strong>${o.description ? ` — ${esc(o.description)}` : ""}</span></label>`).join("")}
        ${q.isOther || !(q.options || []).length ? `<input type="text" class="other" placeholder="Outra resposta…" autocomplete="off">` : ""}
      </div>`).join("");
    approvalCard(id, "O Codex está perguntando", body, [
      ["Responder", "primary", async () => {
        const card = document.getElementById(`approval-${id}`);
        const answers = {};
        questions.forEach((q, qi) => {
          const chosen = card.querySelector(`input[name="q-${id}-${qi}"]:checked`)?.value;
          const other = card.querySelectorAll(".q")[qi]?.querySelector(".other")?.value.trim();
          answers[q.id] = { answers: [other || chosen || ""] };
        });
        await respond(id, { answers });
      }],
    ]);
  } else if (method === "mcpServer/elicitation/request") {
    const schema = params.requestedSchema || {};
    const props = schema.properties || {};
    const required = new Set(schema.required || []);
    const fields = Object.entries(props).map(([name, def]) => {
      const label = `${esc(def.title || name)}${required.has(name) ? " *" : ""}`;
      const desc = def.description ? `<div class="muted small">${esc(def.description)}</div>` : "";
      let input;
      if (Array.isArray(def.enum)) {
        input = `<select data-elicit="${esc(name)}">${def.enum.map((v) =>
          `<option value="${esc(v)}"${v === def.default ? " selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
      } else if (def.type === "boolean") {
        input = `<select data-elicit="${esc(name)}" data-type="boolean">
          <option value="true"${def.default === true ? " selected" : ""}>Sim</option>
          <option value="false"${def.default === false ? " selected" : ""}>Não</option></select>`;
      } else {
        const type = def.type === "number" || def.type === "integer" ? "number" : "text";
        input = `<input type="${type}" data-elicit="${esc(name)}" data-type="${esc(def.type || "string")}"
          value="${esc(def.default ?? "")}" autocomplete="off">`;
      }
      return `<label class="elicit-field"><span>${label}</span>${desc}${input}</label>`;
    }).join("");
    const urlPart = params.mode === "url" && params.url
      ? `<p><a href="${esc(params.url)}" target="_blank" rel="noopener">Abrir link solicitado pelo servidor MCP</a></p>` : "";
    approvalCard(id, `Servidor MCP “${params.serverName || "?"}” pede informações`,
      `${params.message ? `<p>${esc(params.message)}</p>` : ""}${urlPart}${fields}`,
      [
        ["Enviar", "primary", async () => {
          const card = document.getElementById(`approval-${id}`);
          const content = {};
          card.querySelectorAll("[data-elicit]").forEach((el) => {
            const name = el.dataset.elicit;
            if (el.dataset.type === "boolean") content[name] = el.value === "true";
            else if (el.dataset.type === "number" || el.dataset.type === "integer") {
              if (el.value !== "") content[name] = Number(el.value);
            } else if (el.value !== "") content[name] = el.value;
          });
          await respond(id, { action: "accept", content });
        }],
        ["Recusar", "danger", () => respond(id, { action: "decline", content: null })],
        ["Cancelar", "ghost", () => respond(id, { action: "cancel", content: null })],
      ]);
  } else {
    approvalCard(id, `Pedido do servidor: ${method}`,
      `<pre style="background:var(--code-bg);color:#e6edf3;border-radius:10px;padding:11px;overflow-x:auto">${esc(JSON.stringify(params, null, 2))}</pre>
       <p class="muted small">Esta UI ainda não trata esse pedido; recusar devolve um erro ao Codex.</p>`,
      [["Recusar", "danger", () => respond(id, null, { code: -32000, message: "Recusado na Codex Termux UI." })]]);
  }
}

// ---------------------------------------------------------------------------
// Eventos (SSE)
// ---------------------------------------------------------------------------
function onNotification(msg) {
  const { method, params = {} } = msg;
  const forCurrent = !params.threadId || params.threadId === currentThreadId;
  switch (method) {
    case "turn/started":
      if (params.threadId) activeTurns.set(params.threadId, params.turn?.id || null);
      if (forCurrent) { running = true; currentTurnId = params.turn?.id || currentTurnId; setStatus("running"); showThinking(); }
      break;
    case "turn/completed":
      if (params.threadId) activeTurns.delete(params.threadId);
      if (forCurrent) {
        running = false; currentTurnId = null;
        if (thinkingEl) { thinkingEl.remove(); thinkingEl = null; }
        for (const item of params.turn?.items || []) upsertItem(item);
        if (params.turn?.status === "failed") banner(params.turn.error?.message || "O turno falhou.");
        setStatus("ready", tr("Conectado ao codex app-server local."));
        notifyUser(
          params.turn?.status === "failed" ? "Codex: turno falhou" : "Codex concluiu",
          els.threadTitle.textContent || "Turno finalizado.");
        refreshThreads().catch(() => {});
        refreshUsage().catch(() => {});
        processQueue();
      }
      break;
    case "item/started": case "item/completed":
      if (forCurrent) upsertItem(params.item);
      break;
    case "item/agentMessage/delta":
      if (forCurrent) appendDelta(params.itemId,
        () => ({ type: "agentMessage", id: params.itemId, text: "" }),
        (d) => { d.text = (d.text || "") + params.delta; });
      break;
    case "item/plan/delta":
      if (forCurrent) appendDelta(params.itemId,
        () => ({ type: "plan", id: params.itemId, text: "" }),
        (d) => { d.text = (d.text || "") + params.delta; });
      break;
    case "item/reasoning/summaryTextDelta":
      if (forCurrent) appendDelta(params.itemId,
        () => ({ type: "reasoning", id: params.itemId, summary: [""], content: [] }),
        (d) => { d.summary = d.summary?.length ? d.summary : [""]; d.summary[d.summary.length - 1] += params.delta; });
      break;
    case "item/commandExecution/outputDelta":
      if (forCurrent) appendDelta(params.itemId,
        () => ({ type: "commandExecution", id: params.itemId, command: "", status: "inProgress" }),
        (d) => { d._streamedOutput = (d._streamedOutput || "") + params.delta; });
      break;
    case "turn/diff/updated":
      if (forCurrent && params.diff) upsertItem({ type: "turnDiff", id: `diff-${params.turnId}`, diff: params.diff });
      break;
    case "turn/plan/updated":
      if (forCurrent) upsertItem({ type: "turnPlan", id: `plan-${params.turnId}`, explanation: params.explanation, plan: params.plan });
      break;
    case "thread/tokenUsage/updated":
      if (forCurrent) { lastTokenUsage = params.tokenUsage; renderUsagePanel(); }
      break;
    case "account/rateLimits/updated":
      refreshUsage().catch(() => {});
      break;
    case "thread/started": case "thread/name/updated": case "thread/archived": case "thread/unarchived":
      refreshThreads().catch(() => {});
      break;
    case "serverRequest/resolved":
      document.getElementById(`approval-${params.requestId}`)?.remove();
      break;
    case "error":
      if (forCurrent) {
        banner(params.error?.message || "Erro do Codex.");
        notifyUser("Codex: erro", params.error?.message || "Erro durante o turno.");
      }
      break;
    case "warning": case "guardianWarning": case "configWarning":
      banner(params.message || JSON.stringify(params), true);
      break;
    default:
      break;
  }
}
let eventsSeen = false;
function connectEvents() {
  const source = new EventSource(`/api/events?token=${encodeURIComponent(TOKEN)}`);
  source.onmessage = (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data.kind === "notification") onNotification(data.message);
    else if (data.kind === "serverRequest") renderServerRequest(data.message);
    else if (data.kind === "serverRequestResolved") document.getElementById(`approval-${data.id}`)?.remove();
    else if (data.kind === "bridge") {
      if (data.status === "ready") setStatus(running ? "running" : "ready", tr("Conectado ao codex app-server local."));
      else { setStatus("error", "app-server parado"); banner(data.message || "codex app-server encerrou."); }
    } else if (data.kind === "terminal") appendTerminal(data.data, data.id || "main");
    else if (data.kind === "terminalExit") markTermDead(data.id);
    else if (data.kind === "state") {
      for (const msg of data.state.pendingServerRequests || []) renderServerRequest(msg);
      if (eventsSeen) {
        // Reconexão (aba suspensa etc.): ressincroniza lista e conversa atual.
        refreshThreads().catch(() => {});
        if (currentThreadId) openThread(currentThreadId).catch(() => {});
      }
      eventsSeen = true;
    }
  };
  source.onopen = () => setStatus(running ? "running" : "ready",
    running ? "" : tr("Conectado ao codex app-server local."));
  source.onerror = () => setStatus("error", "Reconectando à UI local…");
}

// ---------------------------------------------------------------------------
// UI: drawer, settings, composer
// ---------------------------------------------------------------------------
const narrowScreen = () => window.matchMedia("(max-width: 820px)").matches;
function openDrawer() {
  if (narrowScreen()) { els.drawer.classList.add("open"); els.scrim.hidden = false; }
  else document.body.classList.remove("drawer-collapsed");
}
function closeDrawer() { els.drawer.classList.remove("open"); els.scrim.hidden = true; }
$("menuBtn").onclick = () => {
  if (narrowScreen()) {
    if (els.drawer.classList.contains("open")) closeDrawer(); else openDrawer();
  } else {
    document.body.classList.toggle("drawer-collapsed");
    closeDrawer();
  }
};
els.scrim.onclick = closeDrawer;
$("newThreadBtn").onclick = newThread;
els.threadSearch.oninput = renderThreadList;
function togglePanel(panel) {
  const willOpen = panel.hidden;
  for (const p of [els.settings, els.usagePanel, els.gitPanel]) p.hidden = true;
  panel.hidden = !willOpen;
  return willOpen;
}
$("settingsBtn").onclick = () => {
  if (togglePanel(els.settings)) { renderRecentProjects(); loadSkillsAndMcp(); }
};
els.usageChip.onclick = () => {
  if (togglePanel(els.usagePanel)) refreshUsage().catch(showError);
};
els.gitBtn.onclick = () => {
  if (togglePanel(els.gitPanel)) refreshGit().catch(showError);
};
$("restartBtn").onclick = async () => {
  try {
    banner("Reiniciando o codex app-server…", true);
    await api("/api/restart", { method: "POST", body: "{}" });
    activeTurns.clear();
    running = false;
    currentTurnId = null;
    els.approvals.innerHTML = "";
    if (thinkingEl) { thinkingEl.remove(); thinkingEl = null; }
    setStatus("ready", tr("Conectado ao codex app-server local."));
    banner("app-server reiniciado.", true);
    await refreshThreads();
    if (currentThreadId) await openThread(currentThreadId);
  } catch (err) { showError(err); }
};


$("restartUiBtn").onclick = async () => {
  if (!confirm("Reiniciar a UI com o código instalado mais recente? A página recarrega sozinha; conversas e token continuam os mesmos.")) return;
  try {
    banner("Reiniciando a UI…", true);
    await api("/api/restart-ui", { method: "POST", body: "{}" });
  } catch { /* o servidor cai durante a resposta; segue para a espera */ }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const res = await fetch("/api/state", { headers: { authorization: `Bearer ${TOKEN}` } });
      if (res.ok) { location.reload(); return; }
    } catch { /* ainda subindo */ }
  }
  banner("A UI não voltou em 20s. Confira a sessão do Termux.", true);
};


let updateDismissed = false;
async function checkForUpdate() {
  if (updateDismissed) return;
  try {
    const data = await api("/api/update-check");
    if (data.updateAvailable) document.getElementById("updateBar").hidden = false;
  } catch { /* servidor antigo sem o endpoint: ignora */ }
}
setInterval(checkForUpdate, 60_000);
setTimeout(checkForUpdate, 3000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkForUpdate();
  checkReleaseNotice(); });
$("updateDismissBtn").onclick = () => {
  updateDismissed = true;
  document.getElementById("updateBar").hidden = true;
};
$("updateRestartBtn").onclick = () => $("restartUiBtn").click();


function stripAnsi(text) {
  return String(text || "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07]*\x07/g, "")
    .replace(/\r(?!\n)/g, "\n");
}
// Abas de terminal: várias sessões de shell ao mesmo tempo.
const termTabs = [];
let activeTermId = null;
let termSeq = 0;
let term = null;
let termFit = null;
function activeTab() { return termTabs.find((x) => x.id === activeTermId) || null; }
function appendTerminal(data, id = "main") {
  const bytes = Uint8Array.from(atob(data || ""), (c) => c.charCodeAt(0));
  const tab = termTabs.find((x) => x.id === id);
  if (tab?.term) {
    document.getElementById("termOutput").hidden = true;
    tab.term.write(bytes);
    return;
  }
  const out = document.getElementById("termOutput");
  if (!out) return;
  out.hidden = false;
  out.textContent = (out.textContent + stripAnsi(new TextDecoder().decode(bytes))).slice(-60_000);
  out.scrollTop = out.scrollHeight;
}
function markTermDead(id) {
  const tab = termTabs.find((x) => x.id === id);
  if (!tab) return;
  tab.dead = true;
  renderTermTabs();
}
function renderTermTabs() {
  const bar = document.getElementById("termTabs");
  if (!bar) return;
  bar.innerHTML = termTabs.map((tab) =>
    `<span class="term-tab${tab.id === activeTermId ? " active" : ""}" data-tab="${esc(tab.id)}">
       <button type="button" class="term-tab-label" data-activate="${esc(tab.id)}">${tab.dead ? "⚠ " : ""}${esc(tab.label)}${tab.dead ? " (encerrado)" : ""}</button>
       ${tab.dead ? `<button type="button" class="term-tab-close" data-restart="${esc(tab.id)}" title="Reiniciar shell nesta aba">↻</button>` : ""}
       <button type="button" class="term-tab-close" data-close="${esc(tab.id)}" aria-label="Fechar terminal">×</button>
     </span>`).join("") +
    `<button type="button" id="termNewTab" class="btn ghost small" title="Novo terminal">＋</button>`;
  bar.querySelectorAll("[data-activate]").forEach((b) => { b.onclick = () => activateTermTab(b.dataset.activate); });
  bar.querySelectorAll("[data-close]").forEach((b) => { b.onclick = () => closeTermTab(b.dataset.close); });
  bar.querySelectorAll("[data-restart]").forEach((b) => { b.onclick = () => restartTermTab(b.dataset.restart).catch(showError); });
  document.getElementById("termNewTab").onclick = () => createTermTab().catch(showError);
}
function activateTermTab(id) {
  activeTermId = id;
  for (const tab of termTabs) tab.container.hidden = tab.id !== id;
  const tab = activeTab();
  term = tab?.term || null;
  termFit = tab?.fit || null;
  if (tab) document.getElementById("termCwd").textContent = tab.cwd || "";
  renderTermTabs();
  setTimeout(() => { try { termFit?.fit(); } catch { /* noop */ } term?.focus(); }, 30);
}
async function createTermTab() {
  const id = `t${++termSeq}`;
  const container = document.createElement("div");
  container.className = "term-instance";
  document.getElementById("termContainer").appendChild(container);
  const tab = { id, label: `Terminal ${termSeq}`, container, term: null, fit: null, cwd: "" };
  termTabs.push(tab);
  if (typeof Terminal !== "undefined") {
    tab.term = new Terminal({
      cursorBlink: true, fontSize: 13, scrollback: 5000,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      theme: { background: "#0a0e14", foreground: "#c9d1d9" },
    });
    if (typeof FitAddon !== "undefined") {
      tab.fit = new FitAddon.FitAddon();
      tab.term.loadAddon(tab.fit);
    }
    tab.term.open(container);
    let pending = "";
    let timer = null;
    tab.term.onData((data) => {
      pending += data;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const chunk = pending; pending = "";
        api("/api/terminal/input", { method: "POST", body: JSON.stringify({ id, data: chunk }) }).catch(showError);
      }, 10);
    });
    tab.term.onResize(({ cols, rows }) => {
      api("/api/terminal/resize", { method: "POST", body: JSON.stringify({ id, cols, rows }) }).catch(() => {});
    });
  }
  activateTermTab(id);
  try { tab.fit?.fit(); } catch { /* noop */ }
  const data = await api("/api/terminal/start", { method: "POST",
    body: JSON.stringify({ id, cwd: settings.cwd, cols: tab.term?.cols || 100, rows: tab.term?.rows || 28 }) });
  tab.cwd = data.cwd;
  if (activeTermId === id) document.getElementById("termCwd").textContent = data.cwd;
  return tab;
}
async function restartTermTab(id) {
  const tab = termTabs.find((x) => x.id === id);
  if (!tab) return;
  tab.dead = false;
  tab.term?.reset();
  activateTermTab(id);
  const data = await api("/api/terminal/start", { method: "POST",
    body: JSON.stringify({ id, cwd: settings.cwd, cols: tab.term?.cols || 100, rows: tab.term?.rows || 28 }) });
  tab.cwd = data.cwd;
  document.getElementById("termCwd").textContent = data.cwd;
  renderTermTabs();
}
async function closeTermTab(id) {
  const idx = termTabs.findIndex((x) => x.id === id);
  if (idx < 0) return;
  const [tab] = termTabs.splice(idx, 1);
  tab.term?.dispose();
  tab.container.remove();
  await api("/api/terminal/stop", { method: "POST", body: JSON.stringify({ id }) }).catch(() => {});
  if (activeTermId === id) {
    if (termTabs.length) activateTermTab(termTabs[Math.max(0, idx - 1)].id);
    else {
      // Fechou a última aba: fecha o painel inteiro, sem resíduo na tela.
      activeTermId = null; term = null; termFit = null;
      document.getElementById("termContainer").innerHTML = "";
      const out = document.getElementById("termOutput");
      out.textContent = ""; out.hidden = true;
      document.getElementById("termPanel").hidden = true;
      renderTermTabs();
    }
  } else renderTermTabs();
}
async function startTerminal() {
  if (!termTabs.length) await createTermTab();
}
$("termBtn").onclick = async () => {
  const panel = document.getElementById("termPanel");
  panel.hidden = !panel.hidden;
  if (!panel.hidden) {
    if (!termTabs.length) { try { await createTermTab(); } catch (err) { showError(err); } }
    else activateTermTab(activeTermId || termTabs[0].id);
  }
};
const termHistory = [];
let termHistoryIdx = -1;
$("termForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.getElementById("termInput");
  const cmd = input.value;
  input.value = "";
  if (cmd.trim()) { termHistory.push(cmd); termHistoryIdx = termHistory.length; }
  try { await api("/api/terminal/input", { method: "POST", body: JSON.stringify({ id: activeTermId, data: cmd + "\n" }) }); }
  catch (err) { showError(err); }
});
$("termInput").addEventListener("keydown", (event) => {
  if (event.key === "ArrowUp" && termHistoryIdx > 0) {
    event.preventDefault();
    event.target.value = termHistory[--termHistoryIdx] || "";
  } else if (event.key === "ArrowDown" && termHistoryIdx < termHistory.length) {
    event.preventDefault();
    termHistoryIdx++;
    event.target.value = termHistory[termHistoryIdx] || "";
  } else if (event.ctrlKey && event.key.toLowerCase() === "c") {
    event.preventDefault();
    api("/api/terminal/input", { method: "POST", body: JSON.stringify({ id: activeTermId, data: "\x03" }) }).catch(showError);
  }
});
$("termInterruptBtn").onclick = () =>
  api("/api/terminal/input", { method: "POST", body: JSON.stringify({ id: activeTermId, data: "\x03" }) }).catch(showError);
$("termClearBtn").onclick = () => { term?.clear(); document.getElementById("termOutput").textContent = ""; };
$("termRestartBtn").onclick = async () => {
  const tab = activeTab();
  if (!tab) { try { await createTermTab(); } catch (err) { showError(err); } return; }
  tab.term?.reset();
  try {
    const data = await api("/api/terminal/start", { method: "POST",
      body: JSON.stringify({ id: tab.id, cwd: settings.cwd, cols: tab.term?.cols || 100, rows: tab.term?.rows || 28 }) });
    tab.cwd = data.cwd;
    document.getElementById("termCwd").textContent = data.cwd;
  } catch (err) { showError(err); }
};


// Redimensionar o terminal arrastando a alça (altura persistida).
(function initTermResize() {
  const handle = document.getElementById("termResize");
  const container = document.getElementById("termContainer");
  if (!handle || !container) return;
  if (settings.termHeight) container.style.height = `${settings.termHeight}px`;
  let startY = 0, startH = 0, dragging = false;
  handle.addEventListener("pointerdown", (event) => {
    dragging = true;
    startY = event.clientY;
    startH = container.getBoundingClientRect().height;
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  handle.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const h = Math.min(innerHeight * 0.85, Math.max(120, startH + (event.clientY - startY)));
    container.style.height = `${h}px`;
    try { termFit?.fit(); } catch { /* noop */ }
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    settings.termHeight = Math.round(container.getBoundingClientRect().height);
    saveSettings();
    try { termFit?.fit(); } catch { /* noop */ }
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("dblclick", () => {
    container.style.height = "";
    delete settings.termHeight;
    saveSettings();
    try { termFit?.fit(); } catch { /* noop */ }
  });
})();

const CHANGELOG = [
  {
    "version": "3.2.0",
    "date": "2026-12-21",
    "items": [
      "Anexo de qualquer arquivo (PDF, texto, código, dados… até 25 MB): salvo em .codex-uploads/ no projeto e referenciado no prompt para o Codex ler; imagens seguem como anexo nativo (até 12 MB)"
    ]
  },
  {
    "version": "3.1.2",
    "date": "2026-12-18",
    "items": [
      "Texto em streaming sem piscar: animação só na primeira exibição"
    ]
  },
  {
    "version": "3.1.1",
    "date": "2026-12-18",
    "items": [
      "Cache de conversas abertas: voltar a uma conversa é instantâneo"
    ]
  },
  {
    "version": "3.1.0",
    "date": "2026-12-18",
    "items": [
      "Abertura rápida: últimos 30 turnos primeiro, anteriores sob demanda"
    ]
  },
  {
    "version": "3.0.2",
    "date": "2026-12-18",
    "items": [
      "Menu lateral acima da barra superior e aviso ao carregar conversa"
    ]
  },
  {
    "version": "3.0.1",
    "date": "2026-12-18",
    "items": [
      "Barra superior fixa ao rolar a conversa"
    ]
  },
  {
    "version": "3.0.0",
    "date": "2026-12-18",
    "items": [
      "Conversas em grupos na lateral: Principais e Específicas (menu ⋮ move entre elas)"
    ]
  },
  {
    "version": "2.9.5",
    "date": "2026-12-17",
    "items": [
      "Aviso de nova versão instalada traduzido"
    ]
  },
  {
    "version": "2.9.4",
    "date": "2026-12-17",
    "items": [
      "Opções de aprovação traduzidas (always ask / when requested / never ask)"
    ]
  },
  {
    "version": "2.9.3",
    "date": "2026-12-17",
    "items": [
      "Configurações traduzidas: tela acesa, atalhos, notificações e nota do modelo"
    ]
  },
  {
    "version": "2.9.2",
    "date": "2026-12-17",
    "items": [
      "Chip de uso traduzido já na abertura e ao trocar o idioma"
    ]
  },
  {
    "version": "2.9.1",
    "date": "2026-12-17",
    "items": [
      "Restos do painel de uso traduzidos: plano, limite, sem créditos, tokens por dia"
    ]
  },
  {
    "version": "2.9.0",
    "date": "2026-12-17",
    "items": [
      "Auditoria completa de tradução: mensagens, status e avisos em inglês"
    ]
  },
  {
    "version": "2.8.7",
    "date": "2026-12-17",
    "items": [
      "Painel de uso e créditos inteiro em inglês ao trocar o idioma"
    ]
  },
  {
    "version": "2.8.6",
    "date": "2026-12-17",
    "items": [
      "Chip de uso traduzido (usage) ao trocar o idioma"
    ]
  },
  {
    "version": "2.8.5",
    "date": "2026-12-17",
    "items": [
      "Dicionário inglês completado: Fixadas/Recentes, busca, + Nova, plano e status conectado"
    ]
  },
  {
    "version": "2.8.4",
    "date": "2026-12-17",
    "items": [
      "Tradução persiste no refresh: título, Fixadas e Recentes reaplicados após o boot"
    ]
  },
  {
    "version": "2.8.3",
    "date": "2026-12-17",
    "items": [
      "Correção do erro 't is not a function' na lista de conversas"
    ]
  },
  {
    "version": "2.8.2",
    "date": "2026-12-17",
    "items": [
      "Home (boas-vindas e sugestões) e seções Fixadas/Recentes também em inglês"
    ]
  },
  {
    "version": "2.8.1",
    "date": "2026-12-17",
    "items": [
      "Correção da tradução: trocar idioma não destrói os seletores e o idioma persiste no refresh"
    ]
  },
  {
    "version": "2.8.0",
    "date": "2026-12-17",
    "items": [
      "Inglês também nas mensagens dinâmicas principais (status, aprovações, boas-vindas)",
      "Screenshot demo atualizado com o visual atual"
    ]
  },
  {
    "version": "2.7.1",
    "date": "2026-12-17",
    "items": [
      "Inglês completo nos rótulos da interface ao trocar o idioma"
    ]
  },
  {
    "version": "2.7.0",
    "date": "2026-12-17",
    "items": [
      "Rodada estrutural: utilitários puros em public/utils.js",
      "Inglês opcional nas configurações (rótulos principais)",
      "Teste e2e contra o servidor real: HTML, assets, commit Git e buffer do terminal"
    ]
  },
  {
    "version": "2.6.0",
    "date": "2026-12-17",
    "items": [
      "Tabelas markdown renderizadas e botão Copiar nos blocos de código",
      "Token removido da URL após salvar; fila com botão de tentar de novo",
      "Buffer do terminal reenviado ao reconectar; busca na conversa (Ctrl+F)",
      "Tamanho de fonte ajustável, aviso de release nova e commit pelo painel Git"
    ]
  },
  {
    "version": "2.5.5",
    "date": "2026-12-17",
    "items": [
      "Fim do deslocamento horizontal: conteúdo longo quebra dentro da tela"
    ]
  },
  {
    "version": "2.5.4",
    "date": "2026-12-17",
    "items": [
      "Fechar a última aba do terminal fecha o painel inteiro, sem caixa vazia residual"
    ]
  },
  {
    "version": "2.5.3",
    "date": "2026-12-17",
    "items": [
      "Aba de terminal encerrada ganha aviso e botão de reiniciar; some a caixa vazia acima do terminal"
    ]
  },
  {
    "version": "2.5.2",
    "date": "2026-12-17",
    "items": [
      "Tela inicial compacta no celular, sem barra de rolagem na home"
    ]
  },
  {
    "version": "2.5.1",
    "date": "2026-12-17",
    "items": [
      "Correção do erro 'usageSeq before initialization' que impedia carregar as conversas"
    ]
  },
  {
    "version": "2.5.0",
    "date": "2026-12-17",
    "items": [
      "Abas de terminal: vários shells ao mesmo tempo",
      "Explorador de arquivos do projeto com visualização e menção @",
      "Paleta de comandos (Ctrl+Shift+P): ações, conversas e arquivos"
    ]
  },
  {
    "version": "2.4.0",
    "date": "2026-12-17",
    "items": [
      "Redesign visual estilo Muse web: tela inicial com saudação e sugestões, composer em pílula, respostas mais limpas e indicador de pensamento animado"
    ]
  },
  {
    "version": "2.3.0",
    "date": "2026-12-16",
    "items": [
      "Formulário para pedidos de servidores MCP (elicitation), com Enviar/Recusar/Cancelar",
      "Correção do vazamento horizontal dos cartões de aprovação no celular"
    ]
  },
  {
    "version": "2.2.1",
    "date": "2026-12-16",
    "items": [
      "Ajustes responsivos para celular: topo compacto, painéis e terminal adaptados"
    ]
  },
  {
    "version": "2.2.0",
    "date": "2026-12-16",
    "items": [
      "Versão e changelog dentro da ferramenta (botão no menu lateral)"
    ]
  },
  {
    "version": "2.1.0",
    "date": "2026-12-16",
    "items": [
      "Conversas fixadas no topo (📌 Fixadas / Recentes)",
      "Terminal redimensionável arrastando a alça, altura salva"
    ]
  },
  {
    "version": "2.0.0",
    "date": "2026-12-16",
    "items": [
      "Terminal estilo VS Code: xterm.js com PTY real, resize e programas interativos"
    ]
  },
  {
    "version": "1.9.1",
    "date": "2026-12-16",
    "items": [
      "Correção do erro ao abrir o terminal e da detecção de atualização"
    ]
  },
  {
    "version": "1.9.0",
    "date": "2026-12-16",
    "items": [
      "Terminal integrado (primeira versão)"
    ]
  },
  {
    "version": "1.8.0",
    "date": "2026-12-16",
    "items": [
      "Detecção de nova versão instalada com reinício em um clique, sem matar o processo"
    ]
  },
  {
    "version": "1.7.0",
    "date": "2026-12-16",
    "items": [
      "Cards de comando colapsáveis"
    ]
  },
  {
    "version": "1.6.0",
    "date": "2026-12-16",
    "items": [
      "Aba Arquivadas com desarquivar"
    ]
  },
  {
    "version": "1.5.0",
    "date": "2026-12-16",
    "items": [
      "Menu de contexto nas conversas (⋮ / clique direito)"
    ]
  },
  {
    "version": "1.4.0",
    "date": "2026-12-16",
    "items": [
      "Visualizador de imagem em tela cheia com download nativo"
    ]
  },
  {
    "version": "1.3.1",
    "date": "2026-12-16",
    "items": [
      "Imagens geradas pelo Codex exibidas no chat"
    ]
  },
  {
    "version": "1.3.0",
    "date": "2026-12-16",
    "items": [
      "Auditoria geral de bugs + suíte de testes unitários antes de cada entrega"
    ]
  },
  {
    "version": "1.2.1",
    "date": "2026-12-16",
    "items": [
      "Aprovações sempre visíveis, com botões fixos"
    ]
  },
  {
    "version": "1.2.0",
    "date": "2026-12-16",
    "items": [
      "Atalhos de teclado, snippets ⚡, exportar conversa, manter tela acesa"
    ]
  },
  {
    "version": "1.1.1",
    "date": "2026-12-16",
    "items": [
      "Correção do texto invisível no prompt em temas escuros"
    ]
  },
  {
    "version": "1.1.0",
    "date": "2026-12-16",
    "items": [
      "7 temas e syntax highlight no prompt"
    ]
  },
  {
    "version": "1.0.0",
    "date": "2026-12-16",
    "items": [
      "Painel de uso e créditos, painel git, fila de prompts, skills e MCP"
    ]
  },
  {
    "version": "0.5.0",
    "date": "2026-12-16",
    "items": [
      "Ditado por voz em pt-BR e notificações de conclusão/aprovação"
    ]
  },
  {
    "version": "0.3.0",
    "date": "2026-12-16",
    "items": [
      "Menção a arquivos com @ (busca fuzzy)"
    ]
  },
  {
    "version": "0.2.1",
    "date": "2026-12-16",
    "items": [
      "Anexo de imagens funcionando no Samsung DeX"
    ]
  },
  {
    "version": "0.1.0",
    "date": "2026-12-16",
    "items": [
      "Primeira versão: conversas, streaming, aprovações na tela"
    ]
  }
];

let uiVersion = "";
function renderAbout() {
  const panel = document.getElementById("aboutPanel");
  panel.innerHTML = `<div class="kind">Codex Termux UI ${esc(uiVersion ? "v" + uiVersion : "")}</div>
    <p class="muted small">Frontend local para o Muse (via codex app-server).
    <a href="https://github.com/ccesargarcia/codex-termux-ui" target="_blank" rel="noopener">Repositório no GitHub</a> ·
    <a href="https://github.com/ccesargarcia/codex-termux-ui/releases" target="_blank" rel="noopener">Releases</a></p>
    <div class="kind" style="margin-top:10px">Novidades</div>` +
    CHANGELOG.map((rel) => `<div class="changelog-rel">
      <div><strong>v${esc(rel.version)}</strong> <span class="muted small">${esc(rel.date)}</span>${rel.version === uiVersion ? ' <span class="badge">instalada</span>' : ""}</div>
      <ul>${rel.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("");
}
$("aboutBtn").onclick = () => {
  const panel = document.getElementById("aboutPanel");
  panel.hidden = !panel.hidden;
  if (!panel.hidden) renderAbout();
};


// Explorador de arquivos do projeto
let filesPath = "";
async function renderFiles(path = filesPath) {
  filesPath = path;
  const panel = document.getElementById("filesPanel");
  const data = await api(`/api/tree?cwd=${encodeURIComponent(settings.cwd || "")}&path=${encodeURIComponent(path)}`);
  const crumbs = path ? path.split("/") : [];
  panel.innerHTML = `<div class="kind">📁 Arquivos</div>
    <div class="files-crumbs"><button type="button" class="chip-btn" data-crumb="">raiz</button>${
      crumbs.map((c, i) => ` / <button type="button" class="chip-btn" data-crumb="${esc(crumbs.slice(0, i + 1).join("/"))}">${esc(c)}</button>`).join("")}</div>
    <div class="files-list">${data.entries.map((e) =>
      `<button type="button" class="file-row" data-path="${esc(e.path)}" data-dir="${e.dir ? "1" : ""}">
         <span>${e.dir ? "📁" : "📄"}</span><span class="file-name">${esc(e.name)}</span></button>`).join("")
      || '<div class="muted small">Pasta vazia.</div>'}</div>
    <div id="fileView"></div>`;
  panel.querySelectorAll("[data-crumb]").forEach((b) => { b.onclick = () => renderFiles(b.dataset.crumb).catch(showError); });
  panel.querySelectorAll(".file-row").forEach((b) => {
    b.onclick = () => (b.dataset.dir ? renderFiles(b.dataset.path) : viewFile(b.dataset.path)).catch(showError);
  });
}
async function viewFile(path) {
  const view = document.getElementById("fileView");
  const data = await api(`/api/read-file?cwd=${encodeURIComponent(settings.cwd || "")}&path=${encodeURIComponent(path)}`);
  view.innerHTML = `<div class="files-crumbs"><strong>${esc(path)}</strong>
      <button type="button" class="chip-btn" id="mentionFileBtn">Mencionar @ no prompt</button>
      <button type="button" class="chip-btn" id="copyPathBtn">Copiar caminho</button></div>
    <pre class="file-content">${esc(data.content)}</pre>`;
  document.getElementById("mentionFileBtn").onclick = () => {
    els.prompt.value = `${els.prompt.value} @${path} `.trimStart();
    els.prompt.dispatchEvent(new Event("input"));
    els.prompt.focus();
  };
  document.getElementById("copyPathBtn").onclick = async () => {
    await navigator.clipboard.writeText(path);
    banner(tr("Caminho copiado."), true);
  };
}
document.getElementById("filesBtn") && ($("filesBtn").onclick = async () => {
  const panel = document.getElementById("filesPanel");
  panel.hidden = !panel.hidden;
  if (!panel.hidden) { try { await renderFiles(""); } catch (err) { showError(err); } }
});

// Paleta de comandos (Ctrl+Shift+P)
let paletteItems = [];
let paletteIdx = 0;
function paletteActions() {
  return [
    { label: "Nova conversa", run: () => newThread() },
    { label: "Abrir terminal", run: () => $("termBtn").click() },
    { label: "Novo terminal (aba)", run: async () => { document.getElementById("termPanel").hidden = false; await createTermTab(); } },
    { label: "Arquivos do projeto", run: () => $("filesBtn").click() },
    { label: "Painel git", run: () => $("gitBtn").click() },
    { label: "Uso e créditos", run: () => $("usageChip").click() },
    { label: "Configurações", run: () => $("settingsBtn").click() },
    { label: "Sobre / changelog", run: () => $("aboutBtn").click() },
    { label: "Compactar conversa (/compact)", run: () => { els.prompt.value = "/compact"; } },
    { label: "Revisar mudanças (/review)", run: () => { els.prompt.value = "/review"; } },
  ];
}
async function renderPalette(query) {
  const q = query.trim().toLowerCase();
  let items = paletteActions().filter((a) => !q || a.label.toLowerCase().includes(q));
  if (q) {
    for (const th of threads.filter((x) => threadTitle(x).toLowerCase().includes(q)).slice(0, 5)) {
      items.push({ label: `Conversa: ${threadTitle(th)}`, run: () => openThread(th.id) });
    }
    try {
      const data = await api(`/api/files?cwd=${encodeURIComponent(settings.cwd || "")}&q=${encodeURIComponent(query)}`);
      for (const f of (data.files || data.entries || []).slice(0, 6)) {
        const path = typeof f === "string" ? f : f.path;
        if (path) items.push({ label: `Arquivo: ${path}`, run: async () => {
          document.getElementById("filesPanel").hidden = false;
          await renderFiles(path.split("/").slice(0, -1).join("/"));
          await viewFile(path);
        } });
      }
    } catch { /* busca de arquivos é opcional */ }
  }
  paletteItems = items.slice(0, 14);
  paletteIdx = 0;
  const list = document.getElementById("paletteList");
  list.innerHTML = paletteItems.map((item, i) =>
    `<button type="button" class="palette-item${i === paletteIdx ? " active" : ""}" data-palette="${i}">${esc(item.label)}</button>`).join("")
    || '<div class="muted small" style="padding:10px">Nada encontrado.</div>';
  list.querySelectorAll("[data-palette]").forEach((b) => {
    b.onclick = () => runPalette(Number(b.dataset.palette));
  });
}
function runPalette(idx) {
  const item = paletteItems[idx];
  closePalette();
  if (item) Promise.resolve(item.run()).catch(showError);
}
function openPalette() {
  const palette = document.getElementById("palette");
  palette.hidden = false;
  const input = document.getElementById("paletteInput");
  input.value = "";
  renderPalette("").catch(() => {});
  input.focus();
}
function closePalette() { document.getElementById("palette").hidden = true; }
document.getElementById("paletteInput")?.addEventListener("input", (e) => renderPalette(e.target.value).catch(() => {}));
document.getElementById("paletteInput")?.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); paletteIdx = Math.min(paletteItems.length - 1, paletteIdx + 1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); paletteIdx = Math.max(0, paletteIdx - 1); }
  else if (e.key === "Enter") { e.preventDefault(); runPalette(paletteIdx); return; }
  else if (e.key === "Escape") { closePalette(); return; }
  else return;
  document.querySelectorAll(".palette-item").forEach((el, i) => el.classList.toggle("active", i === paletteIdx));
});
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
    e.preventDefault();
    document.getElementById("palette").hidden ? openPalette() : closePalette();
  }
});

async function updateCwdLabel() {
  els.cwdLabel.textContent = settings.cwd || "";
  if (!settings.cwd) { els.cwdHint.textContent = ""; return; }
  try {
    const info = await api(`/api/cwd?path=${encodeURIComponent(settings.cwd)}`);
    els.cwdHint.textContent = info.ok
      ? `OK${info.branch ? ` · branch ${info.branch}` : ""}`
      : "Pasta não encontrada no Termux — confira o caminho.";
    els.cwdLabel.textContent = info.path + (info.branch ? ` · ${info.branch}` : "");
  } catch { /* mantém o texto */ }
}
els.cwdInput.onchange = () => {
  settings.cwd = els.cwdInput.value.trim();
  rememberProject(settings.cwd);
  saveSettings();
  updateCwdLabel();
  if (!currentThreadId) newThread();
};
for (const [el, key] of [[els.model, "model"], [els.effort, "effort"], [els.approval, "approval"], [els.sandbox, "sandbox"]]) {
  el.onchange = () => { settings[key] = el.value; saveSettings(); };
}

els.composer.onsubmit = async (event) => {
  event.preventDefault();
  stopDictation();
  const text = els.prompt.value.trim();
  const attachments = pendingAttachments;
  if (!text && !attachments.length) return;
  els.prompt.value = "";
  pendingAttachments = [];
  renderAttachments();
  autoGrow();
  banner("");
  try {
    if (text.startsWith("/") && !attachments.length && await handleSlash(text)) return;
    await sendPrompt(text, attachments);
  } catch (err) {
    if (thinkingEl) { thinkingEl.remove(); thinkingEl = null; }
    if (tempUserEl) { tempUserEl.remove(); tempUserEl = null; }
    if (!els.prompt.value) {
      els.prompt.value = text;
      pendingAttachments = attachments;
      renderAttachments();
      autoGrow();
    }
    setStatus(running ? "running" : "error", running ? "" : "Erro — veja o aviso acima.");
    showError(err);
  }
};
els.prompt.addEventListener("keydown", (event) => {
  if (mention && !els.mentionMenu.hidden) {
    if (!mention.items.length && ["ArrowDown", "ArrowUp", "Enter", "Tab"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Enter" || event.key === "Tab") closeMention();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      mention.index = (mention.index + delta + mention.items.length) % mention.items.length;
      renderMentionMenu();
      return;
    }
    if ((event.key === "Enter" || event.key === "Tab") && mention.items.length) {
      event.preventDefault();
      selectMention(mention.items[mention.index]);
      return;
    }
    if (event.key === "Escape") { closeMention(); return; }
  }
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    els.composer.requestSubmit();
  }
});
function autoGrow() {
  els.prompt.style.height = "auto";
  els.prompt.style.height = Math.min(els.prompt.scrollHeight, 180) + "px";
  renderPromptHighlight();
}
els.prompt.addEventListener("input", autoGrow);
els.stopBtn.onclick = async () => {
  if (!currentThreadId || !currentTurnId) return;
  try { await rpc("turn/interrupt", { threadId: currentThreadId, turnId: currentTurnId }); }
  catch (err) { showError(err); }
};

function renderAttachments() {
  els.attachments.hidden = !pendingAttachments.length;
  els.attachments.innerHTML = "";
  pendingAttachments.forEach((a, i) => {
    const chip = document.createElement("div");
    chip.className = "attach-chip";
    const kind = attachmentKind(a.file);
    chip.innerHTML = kind === "image"
      ? `<img alt=""><span>${esc(a.file.name || tr("imagem"))}</span><small>${esc(formatFileSize(a.file.size))}</small>`
      : `<span class="attach-file-icon" aria-hidden="true">📄</span><span>${esc(a.file.name || tr("arquivo"))}</span><small>${esc(formatFileSize(a.file.size))}</small>`;
    if (kind === "image") chip.querySelector("img").src = a.url;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "✕";
    remove.setAttribute("aria-label", tr("Remover anexo"));
    remove.onclick = () => {
      if (a.url) URL.revokeObjectURL(a.url);
      pendingAttachments.splice(i, 1);
      renderAttachments();
    };
    chip.appendChild(remove);
    els.attachments.appendChild(chip);
  });
}
function addFiles(files) {
  for (const file of files) {
    if (!file.size) { banner(tr("Arquivo vazio:") + ` ${file.name || tr("arquivo")}`); continue; }
    const limit = attachmentLimit(file);
    if (file.size > limit) {
      banner(`"${file.name || tr("arquivo")}" ${tr("passa do limite de")} ${formatFileSize(limit)}.`);
      continue;
    }
    if (pendingAttachments.length >= MAX_ATTACHMENTS) {
      banner(tr("Máximo de 4 anexos por mensagem."));
      break;
    }
    const kind = attachmentKind(file);
    pendingAttachments.push({
      file,
      kind,
      url: kind === "image" ? URL.createObjectURL(file) : null,
    });
  }
  renderAttachments();
  els.prompt.focus();
}
els.fileInput.onchange = () => { addFiles([...els.fileInput.files]); els.fileInput.value = ""; };
els.prompt.addEventListener("paste", (event) => {
  const files = [...(event.clipboardData?.files || [])];
  if (files.length) { event.preventDefault(); addFiles(files); }
});
els.composer.addEventListener("dragover", (event) => event.preventDefault());
els.composer.addEventListener("drop", (event) => {
  event.preventDefault();
  addFiles([...(event.dataTransfer?.files || [])]);
});

// Menção a arquivos com @, igual ao CLI: digitar @ abre a busca no projeto.
let mention = null; // {items, index, start}
let mentionTimer = null;
let mentionSeq = 0;
function closeMention() {
  mention = null;
  els.mentionMenu.hidden = true;
  els.mentionMenu.innerHTML = "";
}
function renderMentionMenu() {
  if (!mention || !mention.items.length) {
    els.mentionMenu.innerHTML = `<div class="mention-empty muted small">Nenhum arquivo encontrado neste projeto.</div>`;
    els.mentionMenu.hidden = false;
    return;
  }
  els.mentionMenu.innerHTML = "";
  mention.items.forEach((item, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mention-item" + (i === mention.index ? " active" : "");
    btn.innerHTML = `<span>${item.dir ? "📁" : "📄"}</span><span class="mention-path">${esc(item.path)}${item.dir ? "/" : ""}</span>`;
    btn.addEventListener("mousedown", (event) => { event.preventDefault(); selectMention(item); });
    els.mentionMenu.appendChild(btn);
  });
  els.mentionMenu.hidden = false;
  els.mentionMenu.querySelector(".mention-item.active")?.scrollIntoView({ block: "nearest" });
}
function selectMention(item) {
  const cursor = els.prompt.selectionStart;
  const before = els.prompt.value.slice(0, mention.start);
  const after = els.prompt.value.slice(cursor);
  const inserted = `@${item.path}${item.dir ? "/" : " "}`;
  els.prompt.value = before + inserted + after;
  const pos = before.length + inserted.length;
  els.prompt.setSelectionRange(pos, pos);
  els.prompt.focus();
  autoGrow();
  if (item.dir) updateMention(); else closeMention();
}
async function updateMention() {
  const cursor = els.prompt.selectionStart;
  const upto = els.prompt.value.slice(0, cursor);
  const match = upto.match(/(?:^|\s)@([^\s@]*)$/);
  if (!match) { closeMention(); return; }
  const query = match[1];
  const start = cursor - query.length - 1;
  const seq = ++mentionSeq;
  try {
    const data = await api(`/api/files?cwd=${encodeURIComponent(settings.cwd)}&q=${encodeURIComponent(query)}`);
    if (seq !== mentionSeq) return;
    mention = { items: data.files || [], index: 0, start };
    renderMentionMenu();
  } catch { closeMention(); }
}
els.prompt.addEventListener("input", () => {
  clearTimeout(mentionTimer);
  mentionTimer = setTimeout(updateMention, 120);
});
els.prompt.addEventListener("blur", () => setTimeout(closeMention, 150));

// Ditado por voz (Web Speech API, pt-BR). No Chrome Android/DeX funciona
// direto; onde não houver suporte, o botão explica e o microfone do
// teclado (Gboard/Samsung) continua sendo o caminho.
const SpeechRecognitionImpl = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let wantDictation = false;
let dictationBase = "";
let dictationFinal = "";
function setMicUi(active) {
  els.micBtn.classList.toggle("recording", active);
  els.micBtn.setAttribute("aria-pressed", String(active));
  els.micBtn.textContent = active ? "⏹" : "🎤";
  if (active) els.hint.textContent = "Ouvindo… fale o prompt e toque em ⏹ para parar.";
  else if (!running) els.hint.textContent = tr("Conectado ao codex app-server local.");
}
function stopDictation() {
  wantDictation = false;
  try { recognition?.stop(); } catch { /* já parado */ }
  setMicUi(false);
}
function startDictation() {
  if (!SpeechRecognitionImpl) {
    banner("Este navegador não expõe reconhecimento de voz para a página. Abre a UI no Chrome, ou usa o microfone do teclado (Gboard/Samsung) no campo de mensagem.", true);
    return;
  }
  banner("");
  dictationBase = els.prompt.value ? els.prompt.value.replace(/\s*$/, "") + " " : "";
  dictationFinal = "";
  recognition = new SpeechRecognitionImpl();
  recognition.lang = "pt-BR";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) dictationFinal += result[0].transcript;
      else interim += result[0].transcript;
    }
    els.prompt.value = dictationBase + dictationFinal + interim;
    autoGrow();
  };
  recognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      wantDictation = false;
      setMicUi(false);
      banner("Microfone bloqueado para esta página. Libera a permissão de microfone do navegador para 127.0.0.1 e tenta de novo.");
    } else if (event.error === "network") {
      wantDictation = false;
      setMicUi(false);
      banner("O reconhecimento de voz do navegador precisa de rede e falhou agora. Tenta de novo ou usa o microfone do teclado.");
    }
    // "no-speech"/"aborted": o onend decide se reinicia.
  };
  recognition.onend = () => {
    if (wantDictation) {
      // Chrome encerra após silêncio mesmo com continuous: reinicia
      // preservando o que já foi transcrito.
      dictationBase = (dictationBase + dictationFinal).replace(/\s*$/, "") + " ";
      dictationFinal = "";
      els.prompt.value = dictationBase;
      autoGrow();
      try { recognition.start(); return; } catch { /* cai para parar */ }
    }
    setMicUi(false);
  };
  wantDictation = true;
  try {
    recognition.start();
    setMicUi(true);
    els.prompt.focus();
  } catch (err) {
    wantDictation = false;
    setMicUi(false);
    showError(err);
  }
}
els.micBtn.onclick = () => (wantDictation ? stopDictation() : startDictation());

// Notificações: só com a aba em segundo plano/sem foco, para não virar ruído.
const BASE_TITLE = document.title;
async function notifyUser(title, body) {
  if (!settings.notify) return;
  if (!document.hidden && document.hasFocus()) return;
  document.title = `● ${BASE_TITLE}`;
  try { navigator.vibrate?.(200); } catch { /* noop */ }
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.showNotification) {
      await reg.showNotification(title, { body, icon: "/icon.svg", tag: "codex-termux-ui" });
    } else {
      new Notification(title, { body, icon: "/icon.svg", tag: "codex-termux-ui" });
    }
  } catch { /* título + vibração já avisaram */ }
}
for (const eventName of ["visibilitychange", "focus"]) {
  document.addEventListener(eventName, () => {
    if (!document.hidden) document.title = BASE_TITLE;
  });
}
els.notifyToggle.onchange = async () => {
  if (!els.notifyToggle.checked) {
    settings.notify = false;
    saveSettings();
    return;
  }
  if (!("Notification" in window)) {
    els.notifyToggle.checked = false;
    banner("Este navegador não suporta notificações para a página. O aviso no título da aba e a vibração continuam valendo se você ativar de novo em outro navegador.", true);
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission === "granted") {
    settings.notify = true;
    saveSettings();
    banner("Notificações ativadas: aviso ao concluir turno e ao pedir aprovação, com a aba em segundo plano.", true);
  } else {
    els.notifyToggle.checked = false;
    settings.notify = false;
    saveSettings();
    banner("Permissão de notificação negada. Libera nas configurações do navegador para 127.0.0.1 se quiser ativar.");
  }
};


// ---------------------------------------------------------------------------
// Uso, créditos e limites
// ---------------------------------------------------------------------------
let usageState = { account: null, rateLimits: null, usage: null };
let lastTokenUsage = null;
function fmtNum(n) {
  if (n === null || n === undefined) return "—";
  return Number(n).toLocaleString("pt-BR");
}
function fmtWindow(mins) {
  if (!mins) return "janela";
  if (mins % 10080 === 0) return mins === 10080 ? tr("semanal") : `${mins / 10080} ${tr("semanas")}`;
  if (mins % 1440 === 0) return `${mins / 1440}d`;
  if (mins % 60 === 0) return `${mins / 60}h`;
  return `${mins}min`;
}
function fmtReset(ts) {
  if (!ts) return "";
  const date = new Date(ts * 1000);
  const diffMs = date - Date.now();
  const when = date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  if (diffMs <= 0) return `${tr("renova em")} ${when}`;
  const totalMins = Math.round(diffMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const inText = hours >= 48 ? `${tr("em")} ${Math.round(hours / 24)}d` : hours > 0 ? `${tr("em")} ${hours}h${mins ? ` ${mins}min` : ""}` : `${tr("em")} ${mins}min`;
  return `${tr("renova")} ${inText} (${when})`;
}
function usageBar(label, win) {
  if (!win) return "";
  const pct = Math.max(0, Math.min(100, win.usedPercent || 0));
  const cls = pct >= 90 ? "danger" : pct >= 75 ? "warn" : "";
  return `<div class="usage-row">
    <div class="usage-head"><span>${esc(label)} · ${esc(fmtWindow(win.windowDurationMins))}</span>
    <strong>${Math.round(pct)}% ${tr("usado")}</strong></div>
    <div class="usage-track"><div class="usage-fill ${cls}" style="width:${pct}%"></div></div>
    <div class="muted small">${esc(fmtReset(win.resetsAt))}</div>
  </div>`;
}
function renderUsagePanel() {
  const { account, rateLimits, usage } = usageState;
  const snap = rateLimits?.rateLimits || {};
  const credits = snap.credits;
  const resetCredits = rateLimits?.rateLimitResetCredits;
  const summary = usage?.summary || {};
  const buckets = (usage?.dailyUsageBuckets || []).slice(-14);
  const maxBucket = Math.max(1, ...buckets.map((b) => Number(b.tokens) || 0));
  const tu = lastTokenUsage;
  const ctxPct = tu?.modelContextWindow
    ? Math.round(100 * (tu.last?.totalTokens || 0) / tu.modelContextWindow) : null;
  els.usagePanel.innerHTML = `
    <div class="panel-head"><strong>${tr("Uso e créditos")}</strong>
      <button class="btn ghost small" type="button" id="usageRefreshBtn">${tr("Atualizar")}</button></div>
    <div class="muted small">${account
      ? esc(account.type === "chatgpt" ? `${account.email || "ChatGPT"} · ${tr("plano")} ${account.planType}` : `Conta: ${account.type}`)
      : "Sem login detectado — rode codex login no Termux."}
      ${snap.planType ? ` · ${tr("limite do plano")} ${esc(snap.planType)}` : ""}
      ${rateLimits?.ordinaryUsageAllowed === false ? " · ⚠ uso incluído bloqueado no momento" : ""}
    </div>
    ${usageBar(tr("Janela principal"), snap.primary)}
    ${usageBar(tr("Janela secundária"), snap.secondary)}
    ${snap.individualLimit ? `<div class="usage-row"><div class="usage-head"><span>${tr("Limite individual")}</span>
      <strong>${esc(snap.individualLimit.used)} / ${esc(snap.individualLimit.limit)}</strong></div>
      <div class="muted small">${Math.round(snap.individualLimit.remainingPercent)}% restante · ${esc(fmtReset(snap.individualLimit.resetsAt))}</div></div>` : ""}
    <div class="usage-grid">
      <div><span class="muted small">${tr("Créditos")}</span><strong>${credits
        ? (credits.unlimited ? tr("ilimitados") : credits.hasCredits ? esc(credits.balance ?? tr("disponíveis")) : tr("sem créditos"))
        : "—"}</strong></div>
      <div><span class="muted small">${tr("Resets disponíveis")}</span><strong>${resetCredits ? fmtNum(resetCredits.availableCount) : "—"}</strong></div>
      <div><span class="muted small">Tokens (total)</span><strong>${fmtNum(summary.lifetimeTokens)}</strong></div>
      <div><span class="muted small">${tr("Pico diário")}</span><strong>${fmtNum(summary.peakDailyTokens)}</strong></div>
      <div><span class="muted small">${tr("Sequência atual")}</span><strong>${summary.currentStreakDays != null ? `${fmtNum(summary.currentStreakDays)}d` : "—"}</strong></div>
      <div><span class="muted small">${tr("Turno mais longo")}</span><strong>${summary.longestRunningTurnSec != null ? `${Math.round(Number(summary.longestRunningTurnSec) / 60)}min` : "—"}</strong></div>
    </div>
    ${(resetCredits?.credits || []).length ? `<div class="muted small">${resetCredits.credits.map((c) =>
      `Reset: ${esc(c.title || c.resetType || "crédito")}${c.expiresAt ? ` · expira ${esc(fmtReset(c.expiresAt).replace("renova ", ""))}` : ""}`).join("<br>")}</div>` : ""}
    ${buckets.length ? `<div><div class="muted small">${tr("Tokens por dia")} (${tr("últimos")} ${buckets.length})</div>
      <div class="usage-days">${buckets.map((b) =>
        `<div class="usage-day" title="${esc(b.startDate)}: ${fmtNum(b.tokens)} tokens">
           <div class="usage-day-bar" style="height:${Math.max(4, Math.round(100 * Number(b.tokens) / maxBucket))}%"></div>
         </div>`).join("")}</div></div>` : ""}
    ${tu ? `<div class="usage-row"><div class="usage-head"><span>${tr("Esta conversa")}</span>
      <strong>${fmtNum(tu.total?.totalTokens)} tokens${ctxPct !== null ? ` · contexto ${ctxPct}%` : ""}</strong></div>
      <div class="muted small">entrada ${fmtNum(tu.total?.inputTokens)} (cache ${fmtNum(tu.total?.cachedInputTokens)}) ·
      saída ${fmtNum(tu.total?.outputTokens)} (raciocínio ${fmtNum(tu.total?.reasoningOutputTokens)})</div></div>` : ""}
  `;
  $("usageRefreshBtn").onclick = () => refreshUsage().catch(showError);
  const primary = snap.primary;
  els.usageChip.textContent = primary ? `📊 ${Math.round(primary.usedPercent)}%` : `📊 ${tr("uso")}`;
  els.usageChip.title = primary
    ? `Janela principal: ${Math.round(primary.usedPercent)}% usado · ${fmtReset(primary.resetsAt)}`
    : "Uso e créditos";
}
async function refreshUsage() {
  const seq = ++usageSeq;
  const [account, rateLimits, usage] = await Promise.all([
    rpc("account/read", {}).catch(() => null),
    rpc("account/rateLimits/read", {}).catch(() => null),
    rpc("account/usage/read", {}).catch(() => null),
  ]);
  if (seq !== usageSeq) return;
  usageState = {
    account: account?.account || usageState.account,
    rateLimits: rateLimits || usageState.rateLimits,
    usage: usage || usageState.usage,
  };
  const a = usageState.account;
  els.account.textContent = !a ? "Sem login no Codex — rode `codex login` no Termux."
    : a.type === "chatgpt" ? `${a.email || "ChatGPT"} · ${tr("plano")} ${a.planType}`
    : `Conta: ${a.type}`;
  renderUsagePanel();
}

// ---------------------------------------------------------------------------
// Git / diff
// ---------------------------------------------------------------------------
async function refreshGit() {
  els.gitPanel.innerHTML = `<div class="muted small">Lendo git de ${esc(settings.cwd)}…</div>`;
  const info = await api(`/api/git?cwd=${encodeURIComponent(settings.cwd)}`);
  if (!info.repo) {
    els.gitPanel.innerHTML = `<div class="panel-head"><strong>Git</strong></div>
      <div class="muted small">${esc(settings.cwd)} não é um repositório git (ou git não está instalado no Termux: pkg install git).</div>`;
    return;
  }
  els.gitPanel.innerHTML = `
    <div class="panel-head"><strong>Git · ${esc(info.branch || "")}</strong>
      <button class="btn ghost small" type="button" id="gitRefreshBtn">Atualizar</button></div>
    <div class="muted small">${esc(info.upstream || "")} · ${info.files.length} arquivo(s) alterado(s)</div>
    ${info.files.length ? `<div class="git-files">${info.files.map((f) =>
      `<div><span class="git-status">${esc(f.status)}</span> <span class="mention-path">${esc(f.path)}</span></div>`).join("")}</div>`
      : `<div class="muted small">Árvore limpa.</div>`}
    ${info.stat ? `<pre class="git-stat">${esc(info.stat)}</pre>` : ""}
    ${info.diff ? `<details><summary>Diff completo${info.diffTruncated ? " (truncado)" : ""}</summary>${diffHtml(info.diff)}</details>` : ""}
    ${info.files.length ? `<div class="git-commit"><input id="gitCommitMsg" type="text" placeholder="Mensagem do commit" autocomplete="off">
      <button class="btn small" type="button" id="gitCommitBtn">Commit (add -A)</button></div>` : ""}
  `;
  $("gitRefreshBtn").onclick = () => refreshGit().catch(showError);
  const commitBtn = $("gitCommitBtn");
  if (commitBtn) commitBtn.onclick = async () => {
    const message = $("gitCommitMsg").value.trim();
    if (!message) { banner("Escreva a mensagem do commit.", true); return; }
    if (!confirm(`Commitar ${info.files.length} arquivo(s) em ${settings.cwd}? (sem push)`)) return;
    try {
      const r = await api("/api/git-commit", { method: "POST", body: JSON.stringify({ cwd: settings.cwd, message }) });
      banner(`Commit criado: ${r.summary || message}`, true);
      await refreshGit();
    } catch (err) { showError(err); }
  };
}

// ---------------------------------------------------------------------------
// Fila de prompts
// ---------------------------------------------------------------------------
const promptQueue = [];
function renderQueue() {
  els.queueBar.hidden = !promptQueue.length;
  els.queueBar.innerHTML = promptQueue.length
    ? `<span class="muted small">Na fila (${promptQueue.length}):</span>` : "";
  promptQueue.forEach((item, i) => {
    const chip = document.createElement("span");
    chip.className = "queue-chip";
    chip.innerHTML = `<span>${item.failed ? "⚠ " : ""}${esc(item.text.slice(0, 60) || "(imagem)")}${item.attachments.length ? ` 📎${item.attachments.length}` : ""}${item.threadId && item.threadId !== currentThreadId ? " (outra conversa)" : ""}</span>`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "✕";
    remove.setAttribute("aria-label", "Remover da fila");
    remove.onclick = () => { promptQueue.splice(i, 1); renderQueue(); };
    if (item.failed) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "↻";
      retry.title = "Tentar de novo";
      retry.onclick = () => { item.failed = false; renderQueue(); processQueue(); };
      chip.appendChild(retry);
    }
    chip.appendChild(remove);
    els.queueBar.appendChild(chip);
  });
}
async function processQueue() {
  if (running) return;
  const index = promptQueue.findIndex((item) =>
    !item.failed && (!item.threadId || item.threadId === currentThreadId));
  if (index === -1) return;
  const [item] = promptQueue.splice(index, 1);
  renderQueue();
  try { await sendPrompt(item.text, item.attachments); }
  catch (err) {
    if (tempUserEl) { tempUserEl.remove(); tempUserEl = null; }
    item.failed = true;
    promptQueue.unshift(item);
    renderQueue();
    setStatus(running ? "running" : "error", running ? "" : "Erro na fila — item marcado; remova com ✕ ou reenvie manualmente.");
    showError(err);
  }
}
els.queueBtn.onclick = () => {
  const text = els.prompt.value.trim();
  if (!text && !pendingAttachments.length) return;
  promptQueue.push({ text, attachments: pendingAttachments, threadId: currentThreadId });
  pendingAttachments = [];
  renderAttachments();
  els.prompt.value = "";
  autoGrow();
  renderQueue();
  banner("Prompt enfileirado: envia sozinho quando o turno atual concluir.", true);
};

// ---------------------------------------------------------------------------
// Projetos recentes, skills, MCP e ações da conversa
// ---------------------------------------------------------------------------
function rememberProject(cwd) {
  if (!cwd) return;
  settings.recentProjects = [cwd, ...(settings.recentProjects || []).filter((p) => p !== cwd)].slice(0, 8);
  saveSettings();
}
function renderRecentProjects() {
  const list = settings.recentProjects || [];
  els.recentProjects.innerHTML = list.length
    ? `<div class="muted small">Projetos recentes</div><div class="chip-row">${list.map((p) =>
        `<button type="button" class="chip-btn" data-cwd="${esc(p)}">${esc(p.split("/").pop() || p)}</button>`).join("")}</div>`
    : "";
  els.recentProjects.querySelectorAll("[data-cwd]").forEach((btn) => {
    btn.onclick = () => {
      settings.cwd = btn.dataset.cwd;
      els.cwdInput.value = settings.cwd;
      rememberProject(settings.cwd);
      saveSettings();
      updateCwdLabel();
      if (!currentThreadId) newThread();
    };
  });
}
let skillsMcpLoadedFor = null;
async function loadSkillsAndMcp() {
  if (skillsMcpLoadedFor === settings.cwd) return;
  let ok = true;
  try {
    const result = await rpc("skills/list", { cwds: [settings.cwd] });
    const skills = (result.data || []).flatMap((entry) => entry.skills || []).filter((s) => s.enabled !== false);
    els.skillsList.innerHTML = skills.length ? "" : `<span class="muted small">Nenhuma skill encontrada.</span>`;
    for (const skill of skills.slice(0, 40)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip-btn";
      btn.textContent = `$${skill.name}`;
      btn.title = skill.description || "";
      btn.onclick = () => {
        els.prompt.value = (els.prompt.value ? els.prompt.value.replace(/\s*$/, "") + " " : "") + `$${skill.name} `;
        togglePanel(els.settings);
        els.prompt.focus();
        autoGrow();
      };
      els.skillsList.appendChild(btn);
    }
  } catch (err) {
    ok = false;
    els.skillsList.innerHTML = `<span class="muted small">Skills indisponíveis: ${esc(err.message)} (feche e reabra o ⚙ para tentar de novo)</span>`;
  }
  try {
    const result = await rpc("mcpServerStatus/list", { limit: 50 });
    const servers = result.data || [];
    els.mcpList.innerHTML = servers.length
      ? servers.map((s) => `<span class="chip-btn static">${esc(s.name)} · ${esc(s.authStatus || "")} · ${Object.keys(s.tools || {}).length} tools</span>`).join("")
      : `<span class="muted small">Nenhum servidor MCP configurado.</span>`;
  } catch (err) {
    ok = false;
    els.mcpList.innerHTML = `<span class="muted small">MCP indisponível: ${esc(err.message)}</span>`;
  }
  if (ok) skillsMcpLoadedFor = settings.cwd;
}
$("renameThreadBtn").onclick = () => {
  if (!currentThreadId) return banner("Abra ou crie uma conversa primeiro.", true);
  renameThreadById(currentThreadId, els.threadTitle.textContent).catch(showError);
};
$("forkThreadBtn").onclick = () => {
  if (!currentThreadId) return banner("Abra ou crie uma conversa primeiro.", true);
  forkThreadById(currentThreadId).catch(showError);
};
$("archiveThreadBtn").onclick = () => {
  if (!currentThreadId) return banner("Abra ou crie uma conversa primeiro.", true);
  archiveThreadById(currentThreadId).catch(showError);
};


// ---------------------------------------------------------------------------
// Temas e syntax highlight
// ---------------------------------------------------------------------------
function applyTheme() {
  const theme = settings.theme || "auto";
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}
document.getElementById("languageSelect")?.addEventListener("change", (e) => {
  settings.language = e.target.value;
  saveSettings();
  applyLanguage();
  const welcome = els.transcript.querySelector(".welcome");
  if (welcome) { welcome.remove(); renderWelcome(); }
});
document.getElementById("fontSizeSelect")?.addEventListener("change", (e) => {
  settings.fontSize = Number(e.target.value) || 15;
  saveSettings();
  applyFontSize();
  applyLanguage();
});
els.themeSelect.onchange = () => {
  settings.theme = els.themeSelect.value;
  saveSettings();
  applyTheme();
};
function highlightPromptText(text) {
  const re = /(`[^`\n]+`)|(@[\w./-]+)|(\$[\w-]+)|(^\/[\w-]+)|(\*\*[^*\n]+\*\*)|(https?:\/\/[^\s)]+)/gm;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(re)) {
    out += esc(text.slice(last, m.index));
    const cls = m[1] ? "syn-code" : (m[2] || m[3] || m[4]) ? "syn-mention" : m[5] ? "syn-bold" : "syn-string";
    out += `<span class="${cls}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}
function renderPromptHighlight() {
  const text = els.prompt.value;
  const parts = text.split(/(```[^\n]*\n[\s\S]*?(?:```|$))/g);
  els.promptHighlight.querySelector("code").innerHTML = parts.map((part) => {
    if (part.startsWith("```")) {
      const nl = part.indexOf("\n");
      const fence = nl === -1 ? part : part.slice(0, nl + 1);
      let body = nl === -1 ? "" : part.slice(nl + 1);
      let closing = "";
      if (body.endsWith("```")) { closing = "```"; body = body.slice(0, -3); }
      return `<span class="syn-fence">${esc(fence)}</span>${highlightCode(body)}`
        + (closing ? `<span class="syn-fence">${closing}</span>` : "");
    }
    return highlightPromptText(part);
  }).join("") + "\n";
  els.promptHighlight.scrollTop = els.prompt.scrollTop;
  els.promptHighlight.scrollLeft = els.prompt.scrollLeft;
}
els.prompt.addEventListener("scroll", () => {
  els.promptHighlight.scrollTop = els.prompt.scrollTop;
  els.promptHighlight.scrollLeft = els.prompt.scrollLeft;
});


// ---------------------------------------------------------------------------
// Ideias v1.2: atalhos, snippets, exportar/copiar, tela acesa
// ---------------------------------------------------------------------------
function parseSnippets() {
  return (settings.snippets || "").split("\n").map((line) => {
    const i = line.indexOf("|");
    if (i === -1) return null;
    return { name: line.slice(0, i).trim(), text: line.slice(i + 1).trim() };
  }).filter((s) => s && s.name && s.text);
}
function renderSnippets() {
  const list = parseSnippets();
  els.snippetBar.innerHTML = "";
  for (const s of list) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip-btn";
    btn.textContent = `⚡ ${s.name}`;
    btn.title = s.text;
    btn.onclick = () => {
      els.prompt.value = (els.prompt.value ? els.prompt.value.replace(/\s*$/, "") + "\n" : "") + s.text;
      els.snippetBar.hidden = true;
      autoGrow();
      els.prompt.focus();
    };
    els.snippetBar.appendChild(btn);
  }
  if (!list.length) {
    els.snippetBar.innerHTML = `<span class="muted small">Nenhum snippet. Cadastre no ⚙, um por linha: nome | texto</span>`;
  }
}
els.snippetBtn.onclick = () => {
  renderSnippets();
  els.snippetBar.hidden = !els.snippetBar.hidden;
};
els.snippetsInput.onchange = () => {
  settings.snippets = els.snippetsInput.value;
  saveSettings();
  renderSnippets();
};
function lastAgentText() {
  let text = "";
  for (const { data } of items.values()) {
    if (data.type === "agentMessage" && data.text) text = data.text;
  }
  return text;
}
async function copyLastAnswer() {
  const text = lastAgentText();
  if (!text) return banner("Ainda não há resposta do Codex nesta conversa.", true);
  try {
    await navigator.clipboard.writeText(text);
    banner("Última resposta copiada.", true);
  } catch {
    banner("O navegador bloqueou a cópia automática. Selecione o texto manualmente.");
  }
}
$("copyLastBtn").onclick = copyLastAnswer;
$("exportThreadBtn").onclick = async () => {
  if (!currentThreadId) return banner("Abra ou crie uma conversa primeiro.", true);
  try {
    const result = await rpc("thread/read", { threadId: currentThreadId, includeTurns: true });
    const thread = result.thread;
    const lines = [`# ${threadTitle(thread)}`, "", `- cwd: ${thread.cwd || settings.cwd}`,
      `- exportado em ${new Date().toLocaleString("pt-BR")}`, ""];
    for (const turn of thread.turns || []) {
      for (const item of turn.items || []) {
        if (item.type === "userMessage") {
          const text = (item.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
          if (text) lines.push("## Você", "", text, "");
        } else if (item.type === "agentMessage" && item.text) {
          lines.push("## Codex", "", item.text, "");
        } else if (item.type === "commandExecution" && item.command) {
          lines.push("```bash", item.command, "```", "");
        } else if (item.type === "fileChange") {
          lines.push(`_Alterações em: ${(item.changes || []).map((c) => c.path).join(", ")}_`, "");
        }
      }
    }
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `codex-${threadTitle(thread).replace(/[^\w-]+/g, "-").slice(0, 60) || "conversa"}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    banner("Conversa exportada em Markdown.", true);
  } catch (err) { showError(err); }
};
let wakeLockSentinel = null;
async function requestWakeLock() {
  try {
    wakeLockSentinel = await navigator.wakeLock?.request("screen");
  } catch { /* navegador sem suporte ou aba em segundo plano */ }
}
els.wakeLockToggle.onchange = async () => {
  settings.wakeLock = els.wakeLockToggle.checked;
  saveSettings();
  if (settings.wakeLock) {
    await requestWakeLock();
    banner(wakeLockSentinel ? "Tela vai ficar acesa com a UI aberta." : "Este navegador não suporta manter a tela acesa pela página.", true);
  } else {
    try { await wakeLockSentinel?.release(); } catch { /* noop */ }
    wakeLockSentinel = null;
  }
};
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && settings.wakeLock) requestWakeLock();
});
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" && !event.shiftKey) {
    event.preventDefault();
    searchInConversation();
    return;
  }
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.key.toLowerCase() === "k") {
    event.preventDefault();
    openDrawer();
    els.threadSearch.focus();
    els.threadSearch.select();
  } else if (event.altKey && event.key.toLowerCase() === "n") {
    event.preventDefault();
    newThread();
  } else if (mod && event.key === ".") {
    event.preventDefault();
    if (running) els.stopBtn.click();
  } else if (event.altKey && event.key.toLowerCase() === "c") {
    event.preventDefault();
    copyLastAnswer();
  } else if (mod && event.key === "/") {
    event.preventDefault();
    if (els.settings.hidden) $("settingsBtn").click();
  } else if (event.key === "Escape") {
    if (!document.getElementById("threadMenu")?.hidden) { closeThreadMenu(); return; }
    if (!document.getElementById("imageModal")?.hidden) { closeImageModal(); return; }
    for (const p of [els.settings, els.usagePanel, els.gitPanel]) p.hidden = true;
    els.snippetBar.hidden = true;
    closeDrawer();
  }
});


function imageDownloadName(src, name) {
  if (name) return name;
  const m = /^data:image\/(png|jpeg|webp|gif)/.exec(src || "");
  return `imagem.${m ? (m[1] === "jpeg" ? "jpg" : m[1]) : "png"}`;
}

function openImageModal(src, name) {
  const modal = document.getElementById("imageModal");
  const img = document.getElementById("imageModalImg");
  const link = document.getElementById("imageDownload");
  const label = document.getElementById("imageModalName");
  if (!modal || !img || !link) return;
  const filename = imageDownloadName(src, name);
  img.src = src;
  link.href = src;
  link.setAttribute("download", filename);
  if (label) label.textContent = filename;
  modal.hidden = false;
  document.getElementById("imageModalClose")?.focus();
}

function closeImageModal() {
  const modal = document.getElementById("imageModal");
  if (modal) modal.hidden = true;
}

document.addEventListener("click", (event) => {
  const img = event.target.closest?.("img.gen-img, img.bubble-img");
  if (img) { openImageModal(img.src, img.dataset?.name); return; }
  if (event.target.id === "imageModal" || event.target.id === "imageModalClose") closeImageModal();
});

function showError(err) {
  console.error(err);
  banner(err.message || String(err));
}

// ---------------------------------------------------------------------------
// Busca na conversa, fonte e aviso de release
// ---------------------------------------------------------------------------
function searchInConversation() {
  const q = prompt(tr("Buscar nesta conversa:"));
  if (!q) return;
  const found = window.find ? window.find(q) : false;
  if (!found) banner(`Não achei "${q}" na parte visível da conversa.`, true);
}
const I18N = {
  en: {
    "Nova conversa": "New conversation",
    "Conversas": "Conversations",
    "Arquivadas": "Archived",
    "Carregar conversas mais antigas": "Load older conversations",
    "Atualizar / reiniciar UI": "Update / restart UI",
    "Reiniciar app-server": "Restart app-server",
    "Enviar": "Send",
    "Parar": "Stop",
    "Enfileirar": "Queue",
    "Depois": "Later",
    "Reiniciar agora": "Restart now",
    "Limpar": "Clear",
    "Reiniciar shell": "Restart shell",
    "Renomear": "Rename",
    "Arquivar": "Archive",
    "Exportar .md": "Export .md",
    "Copiar última resposta": "Copy last reply",
    "Conversa atual:": "Current conversation:",
    "Servidores MCP": "MCP servers",
    "Abra as configurações para carregar…": "Open settings to load…",
    "Skills (toque para inserir $nome no prompt)": "Skills (tap to insert $name into the prompt)",
    "Automático (sistema)": "Automatic (system)",
    "Claro": "Light",
    "Escuro": "Dark",
    "Meia-noite (azul)": "Midnight (blue)",
    "Papel (quente)": "Paper (warm)",
    "Floresta (verde)": "Forest (green)",
    "Uva (roxo)": "Grape (purple)",
    "Pequena": "Small",
    "Normal": "Normal",
    "Grande": "Large",
    "Extra grande": "Extra large",
    "Padrão": "Default",
    "Padrão do config": "Config default",
    "Terminal": "Terminal",
    "Projeto (cwd)": "Project (cwd)",
    "Modelo": "Model",
    "Esforço": "Effort",
    "Aprovações": "Approvals",
    "Tema": "Theme",
    "Tamanho da fonte das mensagens": "Message font size",
    "Snippets rápidos (um por linha: nome | texto)": "Quick snippets (one per line: name | text)",
    "Direcionar": "Steer", "Configurações": "Settings",
    "Arquivos do projeto": "Project files", "Terminal integrado": "Integrated terminal",
    "Uso e créditos": "Usage and credits",
    "Peça algo ao Codex…  (@ arquivo · /help)": "Ask Codex something…  (@ file · /help)",
    "Vamos codar?": "Let's code?", "Bom dia.": "Good morning.", "Boa tarde.": "Good afternoon.", "Boa noite.": "Good evening.",
    "Boa madrugada": "Good night", "Bom dia": "Good morning", "Boa tarde": "Good afternoon", "Boa noite": "Good evening",
    "Nova conversa em": "New conversation in",
    "A sessão só é criada no primeiro envio, igual a abrir o codex nesse projeto.": "The session is only created on the first send, just like opening codex in this project.",
    "🔍 Revisar o diff": "🔍 Review the diff", "🧪 Rodar os testes": "🧪 Run the tests",
    "🧭 Explicar o projeto": "🧭 Explain the project", "🐛 Caçar bugs": "🐛 Hunt bugs",
    "📝 Resumir o estado": "📝 Summarize the state", "🚀 Próxima melhoria": "🚀 Next improvement",
    "📌 Fixadas": "📌 Pinned", "Recentes": "Recent",
    "uso": "usage",
    "Anexar arquivo": "Attach file",
    "Analise os anexos.": "Analyze the attachments.",
    "Analise os arquivos anexados.": "Analyze the attached files.",
    "Analise a imagem anexada.": "Analyze the attached image.",
    "imagem anexada": "attached image", "imagem": "image", "arquivo": "file",
    "Arquivos anexados — leia estes arquivos locais:": "Attached files — read these local files:",
    "caminho completo": "full path",
    "Arquivo vazio:": "Empty file:",
    "passa do limite de": "exceeds the limit of",
    "Máximo de 4 anexos por mensagem.": "Maximum of 4 attachments per message.",
    "Remover anexo": "Remove attachment",
    "Carregar turnos anteriores": "Load earlier turns",
    "Carregando conversa…": "Loading conversation…",
    "Principais": "Main", "Específicas": "Specific",
    "⭐ Mover para Principais": "⭐ Move to Main", "Mover para Específicas": "Move to Specific",
    "🔄 Nova versão da UI instalada.": "🔄 New UI version installed.",
    "untrusted — perguntar sempre": "untrusted — always ask",
    "on-request — quando pedir": "on-request — when requested",
    "never — nunca perguntar": "never — never ask",
    "☀ Manter a tela acesa com a UI aberta": "☀ Keep the screen awake while the UI is open",
    "Atalhos: Ctrl+K buscar conversa · Alt+N nova conversa · Ctrl+. parar turno · Alt+C copiar última resposta · Ctrl+/ configurações · Esc fechar painéis": "Shortcuts: Ctrl+K search conversation · Alt+N new conversation · Ctrl+. stop turn · Alt+C copy last reply · Ctrl+/ settings · Esc close panels",
    "🔔 Notificar quando concluir ou pedir aprovação (com a aba em segundo plano)": "🔔 Notify when a turn finishes or approval is requested (with the tab in the background)",
    "Modelo/esforço/aprovação valem já no próximo turno; projeto (cwd) e sandbox valem para a próxima conversa. Sem selecionar, vale o seu ~/.codex/config.toml, igual ao CLI.": "Model/effort/approval apply on the next turn; project (cwd) and sandbox apply to the next conversation. If not selected, your ~/.codex/config.toml applies, just like the CLI.",
    "limite do plano": "plan limit", "ilimitados": "unlimited",
    "Tokens por dia": "Tokens per day", "últimos": "last",
    "A UI não voltou em 20s. Confira a sessão do Termux.": "The UI did not come back in 20s. Check the Termux session.",
    "Abra ou crie uma conversa primeiro.": "Open or create a conversation first.",
    "Aguardando a UI local subir…": "Waiting for the local UI to start…",
    "Ainda não há resposta do Codex nesta conversa.": "No Codex reply in this conversation yet.",
    "Aprovação aguardando na UI.": "Approval waiting in the UI.",
    "Arquivar esta conversa? Ela sai desta lista e fica na aba Arquivadas, onde dá para desarquivar.": "Archive this conversation? It leaves this list and stays in the Archived tab, where you can unarchive it.",
    "Codex precisa de você": "Codex needs you",
    "Codex trabalhando… enviar agora direciona o turno atual (steer).": "Codex is working… sending now steers the current turn.",
    "Compactação solicitada.": "Compaction requested.",
    "Conversa sem itens visíveis. Envie uma mensagem para continuar.": "Conversation with no visible items. Send a message to continue.",
    "Erro na fila — item marcado; remova com ✕ ou reenvie manualmente.": "Queue error — item marked; remove with ✕ or resend manually.",
    "Erro — veja o aviso acima.": "Error — see the notice above.",
    "Este navegador não expõe reconhecimento de voz para a página. Abre a UI no Chrome, ou usa o microfone do teclado (Gboard/Samsung) no campo de mensagem.": "This browser does not expose speech recognition to the page. Open the UI in Chrome, or use the keyboard microphone (Gboard/Samsung) in the message field.",
    "Este navegador não suporta manter a tela acesa pela página.": "This browser does not support keeping the screen awake from the page.",
    "Fork criado: você está na cópia, o histórico original ficou intacto.": "Fork created: you are in the copy, the original history is intact.",
    "Gerando imagem…": "Generating image…",
    "Imagem gerada (sem prévia disponível).": "Generated image (no preview available).",
    "Microfone bloqueado para esta página. Libera a permissão de microfone do navegador para 127.0.0.1 e tenta de novo.": "Microphone blocked for this page. Allow the browser microphone permission for 127.0.0.1 and try again.",
    "Máximo de 4 imagens por mensagem.": "Maximum of 4 images per message.",
    "Notificações ativadas: aviso ao concluir turno e ao pedir aprovação, com a aba em segundo plano.": "Notifications on: alert when a turn finishes or approval is requested, with the tab in the background.",
    "Não consegui falar com a UI local. Confira se o codex-ui está rodando no Termux e recarregue.": "Could not reach the local UI. Check that codex-ui is running in Termux and reload.",
    "Não consegui falar com a UI local.": "Could not reach the local UI.",
    "O Codex está perguntando": "Codex is asking",
    "O navegador bloqueou a cópia automática. Selecione o texto manualmente.": "The browser blocked automatic copying. Select the text manually.",
    "Opções da conversa": "Conversation options",
    "Outra resposta…": "Other answer…",
    "Ouvindo… fale o prompt e toque em ⏹ para parar.": "Listening… speak the prompt and tap ⏹ to stop.",
    "Pasta não encontrada no Termux — confira o caminho.": "Folder not found in Termux — check the path.",
    "Permissão de notificação negada. Libera nas configurações do navegador para 127.0.0.1 se quiser ativar.": "Notification permission denied. Allow it in the browser settings for 127.0.0.1 if you want to enable it.",
    "Reconectando à UI local…": "Reconnecting to the local UI…",
    "Reiniciando a UI…": "Restarting the UI…",
    "Reiniciando o codex app-server…": "Restarting the codex app-server…",
    "Reiniciar a UI com o código instalado mais recente? A página recarrega sozinha; conversas e token continuam os mesmos.": "Restart the UI with the latest installed code? The page reloads itself; conversations and token stay the same.",
    "Renomear…": "Rename…",
    "Sem login detectado — rode codex login no Termux.": "No login detected — run codex login in Termux.",
    "Sem login no Codex — rode `codex login` no Termux.": "Not logged in to Codex — run `codex login` in Termux.",
    "Última resposta copiada.": "Last reply copied.",
    "⚠ Pedido de outra conversa (turno em segundo plano).": "⚠ Request from another conversation (background turn).",
    "📌 Fixar no topo": "📌 Pin to top",
    "sem créditos": "no credits",
    "disponíveis": "available",
    "crédito": "credit",
    "Raciocínio (resumo)": "Reasoning (summary)",
    "Alterações em arquivos": "File changes",
    "Revisão": "Review",
    "Comando": "Command",
    "Copiar": "Copy",
    "semanal": "weekly", "semanas": "weeks",
    "Atualizar": "Refresh", "Janela principal": "Primary window", "Janela secundária": "Secondary window",
    "Limite individual": "Individual limit", "Créditos": "Credits", "Resets disponíveis": "Available resets",
    "Pico diário": "Daily peak", "Sequência atual": "Current streak", "Turno mais longo": "Longest turn",
    "Esta conversa": "This conversation", "usado": "used", "renova": "renews", "renova em": "renews at", "em": "in",
    "Buscar conversas…": "Search conversations…",
    "comando… (Enter executa, ↑ histórico)": "command… (Enter runs, ↑ history)",
    "Buscar ação, conversa ou arquivo…": "Search action, conversation or file…",
    "Conectado ao codex app-server local.": "Connected to the local codex app-server.",
    "Conversa em andamento": "Conversation in progress",
    "+ Nova": "+ New", "plano": "plan",
  },
};
function tr(key) {
  const dict = I18N[settings.language || "pt-BR"] || {};
  return dict[key] || key;
}
function applyLanguage() {
  const lang = settings.language || "pt-BR";
  document.documentElement.lang = lang;
  const dict = I18N[lang] || {};
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    el.textContent = dict[key] || key;
  });
  if (typeof renderThreadList === "function" && threads.length) renderThreadList();
  if (!currentThreadId) els.threadTitle.textContent = tr("Nova conversa");
  if (els.usageChip && !/%/.test(els.usageChip.textContent)) els.usageChip.textContent = `📊 ${tr("uso")}`;
  if (els.attachBtn) {
    els.attachBtn.title = tr("Anexar arquivo");
    els.attachBtn.setAttribute("aria-label", tr("Anexar arquivo"));
  }
  for (const [id, key] of [["promptInput", "Peça algo ao Codex…  (@ arquivo · /help)"],
      ["threadSearch", "Buscar conversas…"], ["termInput", "comando… (Enter executa, ↑ histórico)"],
      ["paletteInput", "Buscar ação, conversa ou arquivo…"]]) {
    const el = document.getElementById(id);
    if (el) el.placeholder = dict[key] || key;
  }
}
function applyFontSize() {
  const size = settings.fontSize || 15;
  document.documentElement.style.setProperty("--msg-font-size", size + "px");
}
async function checkReleaseNotice() {
  try {
    const last = Number(localStorage.getItem("codexUiReleaseCheck") || 0);
    if (Date.now() - last < 24 * 3600 * 1000) return;
    localStorage.setItem("codexUiReleaseCheck", String(Date.now()));
    const state = await api("/api/state");
    const res = await fetch("https://api.github.com/repos/ccesargarcia/codex-termux-ui/releases/latest");
    if (!res.ok) return;
    const rel = await res.json();
    const latest = String(rel.tag_name || "").replace(/^v/, "");
    const newer = latest && latest !== state.version &&
      latest.split(".").map(Number).join(".") > state.version.split(".").map(Number).join(".");
    if (newer) banner(`Nova versão da UI disponível: v${latest} — git pull && bash install.sh`, true);
  } catch { /* sem rede, sem aviso */ }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
(async function boot() {
  if (!TOKEN) {
    banner("Sem token: abra a URL completa impressa no Termux (http://127.0.0.1:18924/?token=…).");
    setStatus("error", "Token ausente.");
    return;
  }
  let state = null;
  for (let attempt = 0; attempt < 6 && !state; attempt++) {
    try { state = await api("/api/state"); }
    catch {
      if (attempt === 5) break;
      setStatus("error", "Aguardando a UI local subir…");
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  try {
    if (!state) throw new Error("Não consegui falar com a UI local. Confira se o codex-ui está rodando no Termux e recarregue.");
    uiVersion = state.version || "";
    const versionLabel = document.getElementById("versionLabel");
    if (versionLabel && uiVersion) versionLabel.textContent = `v${uiVersion}`;
    if (!settings.cwd) settings.cwd = state.cwd;
    els.cwdInput.value = settings.cwd;
    els.effort.value = settings.effort;
    els.approval.value = settings.approval;
    els.sandbox.value = settings.sandbox;
    els.notifyToggle.checked = Boolean(settings.notify);
    els.themeSelect.value = settings.theme || "auto";
  const ls = document.getElementById("languageSelect");
  if (ls) ls.value = settings.language || "pt-BR";
  const fs = document.getElementById("fontSizeSelect");
  if (fs) fs.value = String(settings.fontSize || 15);
    els.snippetsInput.value = settings.snippets || "";
    els.wakeLockToggle.checked = Boolean(settings.wakeLock);
    if (settings.wakeLock) requestWakeLock();
    renderSnippets();
    applyTheme();
    applyFontSize();
    applyLanguage();
    renderPromptHighlight();
    saveSettings();
    updateCwdLabel();
    connectEvents();
    newThread();
    await refreshThreads();
    // Modelos disponíveis (não bloqueia o uso se falhar)
    rpc("model/list", { limit: 50 }).then((result) => {
      for (const m of result.data || []) {
        if (m.hidden) continue;
        const opt = document.createElement("option");
        opt.value = m.model || m.id;
        opt.textContent = m.displayName || m.model || m.id;
        els.model.appendChild(opt);
      }
      if (settings.model && ![...els.model.options].some((o) => o.value === settings.model)) {
        const opt = document.createElement("option");
        opt.value = settings.model;
        opt.textContent = `${settings.model} (salvo)`;
        els.model.appendChild(opt);
      }
      els.model.value = settings.model;
    }).catch(() => {
      if (settings.model) {
        const opt = document.createElement("option");
        opt.value = settings.model;
        opt.textContent = `${settings.model} (salvo)`;
        els.model.appendChild(opt);
        els.model.value = settings.model;
      }
    });
    rememberProject(settings.cwd);
    refreshUsage().catch(() => {});
    setInterval(() => refreshUsage().catch(() => {}), 5 * 60 * 1000);
  } catch (err) {
    setStatus("error", "Não consegui falar com a UI local.");
    showError(err);
  }
})();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
