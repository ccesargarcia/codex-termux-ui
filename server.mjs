#!/usr/bin/env node
// Codex Termux UI — ponte local, sem dependências, entre o navegador e
// `codex app-server` (JSON-RPC 2.0 sobre stdio, NDJSON).
//
// Segurança por padrão:
// - escuta só em 127.0.0.1 (use --allow-lan conscientemente para mudar);
// - exige um token local persistente em todas as rotas /api/*;
// - só encaminha métodos RPC de uma allowlist (nada de config/write, fs/* etc.);
// - nenhum túnel público é criado.
import http from "node:http";
import { spawn, execFile } from "node:child_process";
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, timingSafeEqual } from "node:crypto";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(ROOT, "public");
const VERSION = "3.2.0";

function parseArgs(argv) {
  const args = { port: 18924, host: "127.0.0.1", cwd: process.env.CODEX_UI_CWD || process.cwd(), codexBin: process.env.CODEX_BIN || "codex", allowLan: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) { console.error(`Falta o valor de ${a} (use --help)`); process.exit(2); }
      return argv[++i];
    };
    if (a === "--port") args.port = Number(value());
    else if (a === "--host") args.host = value();
    else if (a === "--cwd") args.cwd = value();
    else if (a === "--codex-bin") args.codexBin = value();
    else if (a === "--allow-lan") args.allowLan = true;
    else if (a === "--help" || a === "-h") {
      console.log(`codex-ui ${VERSION}\n\nUso: codex-ui [--port 18924] [--cwd ~/projeto] [--codex-bin codex] [--allow-lan]\n\nAbre uma UI web local para o Codex CLI (via codex app-server).\nPor padrão escuta apenas em 127.0.0.1 e exige o token impresso na URL.`);
      process.exit(0);
    } else {
      console.error(`Argumento desconhecido: ${a} (use --help)`);
      process.exit(2);
    }
  }
  if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535) {
    console.error(`Porta inválida: ${args.port}`); process.exit(2);
  }
  args.cwd = resolve(args.cwd.replace(/^~(?=$|\/)/, homedir()));
  return args;
}

const args = parseArgs(process.argv.slice(2));
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
if (!LOOPBACK.has(args.host) && !args.allowLan) {
  console.error(`Recusando escutar em ${args.host} sem --allow-lan. A UI controla o Codex com acesso aos seus arquivos.`);
  process.exit(2);
}

function loadToken() {
  if (process.env.CODEX_UI_TOKEN) return process.env.CODEX_UI_TOKEN;
  const dir = join(homedir(), ".config", "codex-termux-ui");
  const file = join(dir, "token");
  try {
    const existing = readFileSync(file, "utf8").trim();
    if (existing.length >= 24) return existing;
  } catch { /* cria abaixo */ }
  const token = randomBytes(24).toString("base64url");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, token + "\n", { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* Termux pode ignorar */ }
  return token;
}
const TOKEN = loadToken();

function tokenOk(candidate) {
  if (!candidate) return false;
  const a = Buffer.from(String(candidate));
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Cliente JSON-RPC do app-server
// ---------------------------------------------------------------------------
const ALLOWED_METHODS = new Set([
  "thread/list", "thread/start", "thread/resume", "thread/read", "thread/fork",
  "thread/archive", "thread/unarchive", "thread/name/set", "thread/compact/start",
  "thread/loaded/list", "turn/start", "turn/steer", "turn/interrupt",
  "review/start", "model/list", "skills/list", "account/read",
  "account/rateLimits/read", "account/usage/read", "config/read", "mcpServerStatus/list",
]);

class CodexBridge {
  constructor() {
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();       // id -> {resolve, reject}
    this.serverRequests = new Map(); // id -> mensagem (aprovações etc.)
    this.listeners = new Set();      // SSE
    this.buffer = "";
    this.ready = null;               // Promise do initialize
    this.info = null;
    this.stderrTail = [];
  }

  emit(event) {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of this.listeners) {
      try { res.write(line); } catch { this.listeners.delete(res); }
    }
  }

  ensureStarted() {
    if (this.proc && !this.proc.killed) return this.ready;
    this.buffer = "";
    this.stderrTail = [];
    const proc = spawn(args.codexBin, ["app-server", "--listen", "stdio://"], {
      cwd: existsSync(args.cwd) ? args.cwd : homedir(),
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc = proc;

    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => this.onStdout(chunk));
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => {
      for (const line of chunk.split("\n")) {
        if (line.trim()) this.stderrTail.push(line.trim());
      }
      this.stderrTail = this.stderrTail.slice(-30);
    });
    proc.on("error", (err) => {
      const message = err.code === "ENOENT"
        ? `Comando "${args.codexBin}" não encontrado no PATH do Termux. Instale o Codex CLI ou passe --codex-bin /caminho/do/codex.`
        : `Falha ao iniciar o codex app-server: ${err.message}`;
      this.failAll(new Error(message));
      this.emit({ kind: "bridge", status: "error", message });
      if (this.proc === proc) { this.proc = null; this.ready = null; }
    });
    proc.on("exit", (code, signal) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.ready = null;
      const tail = this.stderrTail.slice(-5).join("\n");
      const message = `codex app-server encerrou (code=${code ?? "-"} signal=${signal ?? "-"}).${tail ? `\n${tail}` : ""}`;
      this.failAll(new Error(message));
      this.emit({ kind: "bridge", status: "exited", message });
    });

    this.ready = (async () => {
      const result = await this.rawRequest("initialize", {
        clientInfo: { name: "codex_termux_ui", title: "Codex Termux UI", version: VERSION },
        capabilities: { experimentalApi: true },
      });
      this.send({ method: "initialized", params: {} });
      this.info = result;
      this.emit({ kind: "bridge", status: "ready", info: result });
      return result;
    })();
    // Evita unhandled rejection se ninguém aguardar; quem chamar request() recebe o erro.
    this.ready.catch(() => {
      // Processo vivo mas initialize falhou: limpa para a próxima chamada tentar de novo.
      if (this.proc === proc) {
        try { proc.kill(); } catch { /* noop */ }
        this.proc = null;
        this.ready = null;
      }
    });
    return this.ready;
  }

  failAll(err) {
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
    this.serverRequests.clear();
  }

  send(obj) {
    if (!this.proc?.stdin.writable) throw new Error("codex app-server não está rodando.");
    this.proc.stdin.write(JSON.stringify(obj) + "\n");
  }

  rawRequest(method, params) {
    const id = this.nextId++;
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(new Error(`Timeout aguardando resposta de ${method}.`));
      }, 120_000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolvePromise(v); },
        reject: (e) => { clearTimeout(timer); rejectPromise(e); },
      });
      try {
        this.send({ method, id, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectPromise(err);
      }
    });
  }

  async request(method, params) {
    if (!ALLOWED_METHODS.has(method)) {
      const err = new Error(`Método não permitido nesta UI: ${method}`);
      err.status = 403;
      throw err;
    }
    await this.ensureStarted();
    return this.rawRequest(method, params ?? {});
  }

  respond(id, result, error) {
    if (!this.serverRequests.has(id)) {
      const err = new Error("Pedido do servidor já resolvido ou desconhecido.");
      err.status = 409;
      throw err;
    }
    if (error) this.send({ id, error });
    else this.send({ id, result });
    this.serverRequests.delete(id);
    this.emit({ kind: "serverRequestResolved", id });
  }

  onStdout(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      this.onMessage(msg);
    }
  }

  onMessage(msg) {
    const hasId = msg.id !== undefined && msg.id !== null;
    if (hasId && msg.method) {
      // Pedido iniciado pelo servidor: aprovação, pergunta, elicitation...
      this.serverRequests.set(msg.id, msg);
      this.emit({ kind: "serverRequest", message: msg });
      return;
    }
    if (hasId && (msg.result !== undefined || msg.error !== undefined)) {
      const pending = this.pending.get(msg.id);
      if (pending) {
        this.pending.delete(msg.id);
        if (msg.error) {
          const err = new Error(msg.error.message || JSON.stringify(msg.error));
          err.rpcError = msg.error;
          pending.reject(err);
        } else pending.resolve(msg.result);
      }
      return;
    }
    if (msg.method) {
      if (msg.method === "serverRequest/resolved" && msg.params?.requestId !== undefined) {
        this.serverRequests.delete(msg.params.requestId);
      }
      this.emit({ kind: "notification", message: msg });
    }
  }

  state() {
    return {
      version: VERSION,
      cwd: args.cwd,
      codexBin: args.codexBin,
      running: Boolean(this.proc),
      info: this.info,
      pendingServerRequests: [...this.serverRequests.values()],
      stderrTail: this.stderrTail.slice(-10),
    };
  }

  shutdown() {
    try { this.proc?.stdin.end(); } catch { /* noop */ }
    try { this.proc?.kill("SIGTERM"); } catch { /* noop */ }
  }
}

const bridge = new CodexBridge();

// A página inicial vai embutida para o pacote continuar simples de copiar
// para o Termux (server.mjs + public/app.js + public/styles.css).
const INDEX_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b0e14">
<title>Codex — Termux UI</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<script>try{var s=JSON.parse(localStorage.getItem("codexUiSettings")||"{}");if(s.theme&&s.theme!=="auto")document.documentElement.dataset.theme=s.theme;}catch(e){}</script>
<link rel="stylesheet" href="/styles.css?v=3.2.0">
<link rel="stylesheet" href="/vendor/xterm.css?v=3.2.0">
</head>
<body>
<div id="app">
  <aside id="drawer" aria-label="Conversas">
    <div class="drawer-head">
      <strong>Codex</strong>
      <button id="newThreadBtn" class="btn primary small" type="button" data-i18n="+ Nova">+ Nova</button>
    </div>
    <input id="threadSearch" type="search" placeholder="Buscar conversas…" autocomplete="off">
    <div class="thread-tabs" role="tablist" aria-label="Lista de conversas">
      <button id="threadsTabActive" class="thread-tab active" type="button" data-i18n="Conversas">Conversas</button>
      <button id="threadsTabArchived" class="thread-tab" type="button" data-i18n="Arquivadas">Arquivadas</button>
    </div>
    <div id="threadList" class="thread-list"></div>
    <button id="moreThreadsBtn" class="btn ghost small" type="button" hidden data-i18n="Carregar conversas mais antigas">Carregar conversas mais antigas</button>
    <div class="drawer-foot">
      <div id="accountInfo" class="muted small"></div>
      <button id="aboutBtn" class="btn ghost small" type="button" title="Versão e novidades">ℹ <span id="versionLabel">versão</span></button>
      <button id="restartBtn" class="btn ghost small" type="button" data-i18n="Reiniciar app-server">Reiniciar app-server</button>
      <button id="restartUiBtn" class="btn ghost small" type="button" title="Recarrega a UI com o código instalado mais recente, sem matar o processo no Termux" data-i18n="Atualizar / reiniciar UI">Atualizar / reiniciar UI</button>
    </div>
  </aside>
  <div id="scrim" hidden></div>
  <main id="main">
    <header id="topbar">
      <button id="menuBtn" class="icon-btn" type="button" aria-label="Abrir conversas">☰</button>
      <div class="title-wrap">
        <div id="threadTitle" data-i18n="Nova conversa">Nova conversa</div>
        <div id="cwdLabel" class="muted small"></div>
      </div>
      <span id="statusDot" class="dot idle" title="Status"></span>
      <button id="usageChip" class="btn ghost small" type="button" title="Uso e créditos">📊 uso</button>
      <button id="gitBtn" class="icon-btn" type="button" aria-label="Git e diff" title="Git e diff">⎇</button>
      <button id="filesBtn" class="icon-btn" type="button" aria-label="Arquivos do projeto" title="Arquivos do projeto">📁</button>
      <button id="termBtn" class="icon-btn" type="button" aria-label="Terminal integrado" title="Terminal integrado">&gt;_</button>
      <button id="settingsBtn" class="icon-btn" type="button" aria-label="Configurações">⚙</button>
    </header>
    <section id="aboutPanel" class="panel" hidden></section>
    <section id="settingsPanel" hidden>
      <label><span data-i18n="Projeto (cwd)">Projeto (cwd)</span>
        <input id="cwdInput" type="text" spellcheck="false" autocomplete="off">
      </label>
      <div id="cwdHint" class="muted small"></div>
      <div class="settings-grid">
        <label><span data-i18n="Modelo">Modelo</span>
          <select id="modelSelect"><option value="" data-i18n="Padrão do config">Padrão do config</option></select>
        </label>
        <label><span data-i18n="Esforço">Esforço</span>
          <select id="effortSelect">
            <option value="" data-i18n="Padrão">Padrão</option>
            <option value="minimal">minimal</option>
            <option value="low">low</option>
            <option value="medium">medium</option>
            <option value="high">high</option>
            <option value="xhigh">xhigh</option>
          </select>
        </label>
        <label><span data-i18n="Aprovações">Aprovações</span>
          <select id="approvalSelect">
            <option value="" data-i18n="Padrão do config">Padrão do config</option>
            <option value="untrusted" data-i18n="untrusted — perguntar sempre">untrusted — perguntar sempre</option>
            <option value="on-request" data-i18n="on-request — quando pedir">on-request — quando pedir</option>
            <option value="never" data-i18n="never — nunca perguntar">never — nunca perguntar</option>
          </select>
        </label>
        <label>Sandbox
          <select id="sandboxSelect">
            <option value="" data-i18n="Padrão do config">Padrão do config</option>
            <option value="read-only">read-only</option>
            <option value="workspace-write">workspace-write</option>
            <option value="danger-full-access">danger-full-access</option>
          </select>
        </label>
      </div>
      <label>Idioma / Language
        <select id="languageSelect">
          <option value="pt-BR">Português (Brasil)</option>
          <option value="en">English</option>
        </select>
      </label>
      <label><span data-i18n="Tamanho da fonte das mensagens">Tamanho da fonte das mensagens</span>
        <select id="fontSizeSelect">
          <option value="13" data-i18n="Pequena">Pequena</option>
          <option value="15" data-i18n="Normal">Normal</option>
          <option value="17" data-i18n="Grande">Grande</option>
          <option value="19" data-i18n="Extra grande">Extra grande</option>
        </select>
      </label>
      <label><span data-i18n="Tema">Tema</span>
        <select id="themeSelect">
          <option value="auto" data-i18n="Automático (sistema)">Automático (sistema)</option>
          <option value="light" data-i18n="Claro">Claro</option>
          <option value="dark" data-i18n="Escuro">Escuro</option>
          <option value="midnight" data-i18n="Meia-noite (azul)">Meia-noite (azul)</option>
          <option value="paper" data-i18n="Papel (quente)">Papel (quente)</option>
          <option value="forest" data-i18n="Floresta (verde)">Floresta (verde)</option>
          <option value="grape" data-i18n="Uva (roxo)">Uva (roxo)</option>
        </select>
      </label>
      <div id="recentProjects"></div>
      <div class="settings-actions">
        <span class="muted small" data-i18n="Conversa atual:">Conversa atual:</span>
        <button id="renameThreadBtn" class="btn ghost small" type="button" data-i18n="Renomear">Renomear</button>
        <button id="forkThreadBtn" class="btn ghost small" type="button">Fork</button>
        <button id="archiveThreadBtn" class="btn ghost small" type="button" data-i18n="Arquivar">Arquivar</button>
        <button id="exportThreadBtn" class="btn ghost small" type="button" data-i18n="Exportar .md">Exportar .md</button>
        <button id="copyLastBtn" class="btn ghost small" type="button" data-i18n="Copiar última resposta">Copiar última resposta</button>
      </div>
      <div>
        <div class="muted small" data-i18n="Skills (toque para inserir $nome no prompt)">Skills (toque para inserir $nome no prompt)</div>
        <div id="skillsList" class="chip-row"><span class="muted small" data-i18n="Abra as configurações para carregar…">Abra as configurações para carregar…</span></div>
      </div>
      <div>
        <div class="muted small" data-i18n="Servidores MCP">Servidores MCP</div>
        <div id="mcpList" class="chip-row"><span class="muted small">—</span></div>
      </div>
      <label><span data-i18n="Snippets rápidos (um por linha: nome | texto)">Snippets rápidos (um por linha: nome | texto)</span>
        <textarea id="snippetsInput" rows="4" spellcheck="false"></textarea>
      </label>
      <label class="notify-label"><input id="wakeLockToggle" type="checkbox"> <span data-i18n="☀ Manter a tela acesa com a UI aberta">☀ Manter a tela acesa com a UI aberta</span></label>
      <div class="muted small" data-i18n="Atalhos: Ctrl+K buscar conversa · Alt+N nova conversa · Ctrl+. parar turno · Alt+C copiar última resposta · Ctrl+/ configurações · Esc fechar painéis">Atalhos: Ctrl+K buscar conversa · Alt+N nova conversa · Ctrl+. parar turno · Alt+C copiar última resposta · Ctrl+/ configurações · Esc fechar painéis</div>
      <label class="notify-label"><input id="notifyToggle" type="checkbox"> <span data-i18n="🔔 Notificar quando concluir ou pedir aprovação (com a aba em segundo plano)">🔔 Notificar quando concluir ou pedir aprovação (com a aba em segundo plano)</span></label>
      <p class="muted small" data-i18n="Modelo/esforço/aprovação valem já no próximo turno; projeto (cwd) e sandbox valem para a próxima conversa. Sem selecionar, vale o seu ~/.codex/config.toml, igual ao CLI.">Modelo/esforço/aprovação valem já no próximo turno; projeto (cwd) e sandbox valem para a próxima conversa. Sem selecionar, vale o seu ~/.codex/config.toml, igual ao CLI.</p>
    </section>
    <section id="usagePanel" class="panel" hidden></section>
    <section id="gitPanel" class="panel" hidden></section>
    <section id="filesPanel" class="panel" hidden></section>
    <section id="termPanel" class="panel" hidden>
      <div class="term-head"><span class="kind" data-i18n="Terminal">Terminal</span><span id="termCwd" class="muted small"></span>
        <button id="termInterruptBtn" class="btn ghost small" type="button" title="Ctrl+C">Ctrl+C</button>
        <button id="termClearBtn" class="btn ghost small" type="button" data-i18n="Limpar">Limpar</button>
        <button id="termRestartBtn" class="btn ghost small" type="button" data-i18n="Reiniciar shell">Reiniciar shell</button></div>
      <div id="termTabs" class="term-tabs"></div>
      <div id="termResize" title="Arraste para redimensionar o terminal (clique duplo restaura)"></div>
      <div id="termContainer"></div>
      <pre id="termOutput" aria-live="polite" hidden></pre>
      <form id="termForm"><span class="term-prompt">$</span><input id="termInput" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="comando… (Enter executa, ↑ histórico)"></form>
    </section>
    <div id="banner" hidden></div>
    <div id="updateBar" hidden><span data-i18n="🔄 Nova versão da UI instalada.">🔄 Nova versão da UI instalada.</span><button id="updateRestartBtn" class="btn primary small" type="button" data-i18n="Reiniciar agora">Reiniciar agora</button><button id="updateDismissBtn" class="btn ghost small" type="button" data-i18n="Depois">Depois</button></div>
    <section id="transcript" aria-live="polite"></section>
    <section id="approvals"></section>
    <div id="snippetBar" hidden></div>
    <div id="queueBar" hidden></div>
    <div id="mentionMenu" hidden></div>
    <div id="attachments" hidden></div>
    <form id="composer">
      <label id="attachBtn" class="icon-btn" for="fileInput" aria-label="Anexar arquivo" title="Anexar arquivo">📎</label>
      <input id="fileInput" class="visually-hidden" type="file" multiple>
      <button id="micBtn" class="icon-btn" type="button" aria-label="Ditar por voz" aria-pressed="false" title="Ditar por voz (pt-BR)">🎤</button>
      <button id="snippetBtn" class="icon-btn" type="button" aria-label="Snippets rápidos" title="Snippets rápidos">⚡</button>
      <div class="composer-wrap">
        <pre id="promptHighlight" aria-hidden="true"><code></code></pre>
        <textarea id="promptInput" rows="1" placeholder="Peça algo ao Codex…  (@ arquivo · /help)" autocomplete="off" spellcheck="false"></textarea>
      </div>
      <button id="queueBtn" class="btn" type="button" hidden title="Enviar depois que o turno atual concluir" data-i18n="Enfileirar">Enfileirar</button>
      <button id="stopBtn" class="btn danger" type="button" hidden data-i18n="Parar">Parar</button>
      <button id="sendBtn" class="btn primary" type="submit" data-i18n="Enviar">Enviar</button>
    </form>
    <div id="composerHint" class="muted small"></div>
  </main>
</div>
<script src="/vendor/xterm.js?v=3.2.0"></script>
<script src="/vendor/addon-fit.js?v=3.2.0"></script>
<script src="/utils.js?v=3.2.0"></script>
<script src="/utils.js?v=3.2.0"></script>
<script src="/app.js?v=3.2.0"></script>
<div id="palette" hidden role="dialog" aria-label="Paleta de comandos">
  <input id="paletteInput" type="text" placeholder="Buscar ação, conversa ou arquivo…" autocomplete="off">
  <div id="paletteList"></div>
</div>
<div id="threadMenu" hidden role="menu" aria-label="Opções da conversa"></div>
<div id="imageModal" hidden role="dialog" aria-modal="true" aria-label="Imagem ampliada">
  <div class="image-modal-bar">
    <span id="imageModalName" class="muted small"></span>
    <a id="imageDownload" class="btn primary" href="#" download>⬇ Baixar</a>
    <button id="imageModalClose" class="btn" type="button" aria-label="Fechar">✕</button>
  </div>
  <img id="imageModalImg" alt="imagem ampliada">
</div>
</body>
</html>`;

// Imagens anexadas: salvas localmente e passadas ao Codex como localImage.
const UPLOAD_DIR = join(homedir(), ".cache", "codex-termux-ui", "uploads");

// Detecção de atualização: mtimes dos arquivos da UI no boot vs. agora.
const UI_FILES = ["server.mjs", "public/app.js", "public/utils.js", "public/styles.css", "public/sw.js"];
function uiMtimes() {
  const out = {};
  for (const rel of UI_FILES) {
    try { out[rel] = statSync(join(ROOT, rel)).mtimeMs; } catch { out[rel] = null; }
  }
  return out;
}
const BOOT_MTIMES = uiMtimes();
const IMAGE_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const FILE_UPLOAD_LIMIT = 25_000_000;
const PROJECT_UPLOAD_DIR = ".codex-uploads";

function sanitizeUploadName(rawName) {
  const base = basename(String(rawName || "arquivo").replace(/\\/g, "/"));
  let name = base
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "_")
    .replace(/^\.+/, "")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!name) name = "arquivo";
  if (name.length <= 120) return name;
  const ext = extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  return stem.slice(0, Math.max(1, 120 - ext.length)) + ext;
}

function saveProjectUpload(cwd, rawName, data) {
  let cwdStat;
  try { cwdStat = statSync(cwd); } catch { /* tratado abaixo */ }
  if (!cwdStat?.isDirectory()) {
    const err = new Error("cwd não é uma pasta válida.");
    err.status = 400;
    throw err;
  }
  const uploadDir = join(cwd, PROJECT_UPLOAD_DIR);
  if (existsSync(uploadDir) && lstatSync(uploadDir).isSymbolicLink()) {
    const err = new Error("A pasta .codex-uploads não pode ser um link simbólico.");
    err.status = 400;
    throw err;
  }
  mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
  const realCwd = realpathSync(cwd);
  const realUploadDir = realpathSync(uploadDir);
  if (realUploadDir !== join(realCwd, PROJECT_UPLOAD_DIR)) {
    const err = new Error("A pasta .codex-uploads fica fora do projeto.");
    err.status = 403;
    throw err;
  }

  const cleanName = sanitizeUploadName(rawName);
  const ext = extname(cleanName);
  const stem = ext ? cleanName.slice(0, -ext.length) : cleanName;
  for (let attempt = 1; attempt < 10000; attempt++) {
    const name = attempt === 1 ? cleanName : `${stem} (${attempt})${ext}`;
    const path = join(realUploadDir, name);
    if (!path.startsWith(realUploadDir + sep)) {
      const err = new Error("Nome de arquivo inválido.");
      err.status = 400;
      throw err;
    }
    try {
      writeFileSync(path, data, { mode: 0o600, flag: "wx" });
      return {
        path,
        name,
        size: data.length,
        relativePath: `${PROJECT_UPLOAD_DIR}/${name}`,
      };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  const err = new Error("Não foi possível escolher um nome livre para o arquivo.");
  err.status = 409;
  throw err;
}

function cleanupUploads() {
  try {
    mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    for (const name of readdirSync(UPLOAD_DIR)) {
      const file = join(UPLOAD_DIR, name);
      try { if (statSync(file).mtimeMs < cutoff) unlinkSync(file); } catch { /* noop */ }
    }
  } catch { /* noop */ }
}

// Busca de arquivos para menção com @ (só dentro do cwd, com token).
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", "coverage",
  ".cache", "__pycache__", ".venv", "vendor", "target", ".gradle"]);
const listFilesCache = new Map();
function listFiles(cwd, query) {
  const cacheKey = `${cwd}\0${query}`;
  const cached = listFilesCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 3000) return cached.files;
  const files = listFilesUncached(cwd, query);
  listFilesCache.set(cacheKey, { at: Date.now(), files });
  if (listFilesCache.size > 50) listFilesCache.clear();
  return files;
}
function listFilesUncached(cwd, query) {
  const q = String(query || "").toLowerCase();
  const found = [];
  const stack = [{ dir: cwd, rel: "", depth: 0 }];
  let scanned = 0;
  while (stack.length && scanned < 4000) {
    const { dir, rel, depth } = stack.pop();
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (++scanned > 4000) break;
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      const isDir = entry.isDirectory();
      if (isDir && depth < 6 && !SKIP_DIRS.has(entry.name)) {
        stack.push({ dir: join(dir, entry.name), rel: relPath, depth: depth + 1 });
      }
      if (!isDir && !entry.isFile() && !entry.isSymbolicLink()) continue;
      const base = entry.name.toLowerCase();
      const relLower = relPath.toLowerCase();
      let score;
      if (!q) score = depth;
      else if (base.startsWith(q)) score = 0;
      else if (base.includes(q)) score = 1;
      else if (relLower.includes(q)) score = 2;
      else {
        // subsequência (fuzzy): "srvjs" casa "server.mjs"
        let i = 0;
        for (const ch of relLower) if (ch === q[i]) i++;
        if (i < q.length) continue;
        score = 3;
      }
      found.push({ path: relPath, dir: isDir, score, depth });
    }
  }
  found.sort((a, b) => a.score - b.score || a.depth - b.depth
    || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return found.slice(0, 30).map(({ path, dir }) => ({ path, dir }));
}

function gitRun(cwd, gitArgs) {
  return new Promise((resolvePromise) => {
    execFile("git", ["-C", cwd, ...gitArgs], { timeout: 10_000, maxBuffer: 16_000_000 },
      (err, stdout) => resolvePromise(err && !stdout ? null : stdout));
  });
}
async function gitInfo(cwd) {
  const status = await gitRun(cwd, ["status", "--porcelain=v1", "-b", "-z"]);
  if (status === null) return { repo: false, cwd };
  const entries = status.split("\0").filter(Boolean);
  const branchLine = entries.find((l) => l.startsWith("## ")) || "";
  const files = [];
  for (let i = 0; i < entries.length; i++) {
    const l = entries[i];
    if (l.startsWith("## ")) continue;
    const code = l.slice(0, 2);
    files.push({ status: code.trim() || "?", path: l.slice(3) });
    if (code.includes("R") || code.includes("C")) i++; // -z: origem vem no próximo campo
  }
  let [stat, diff, branch] = await Promise.all([
    gitRun(cwd, ["diff", "--stat", "HEAD"]),
    gitRun(cwd, ["diff", "HEAD"]),
    gitRun(cwd, ["branch", "--show-current"]),
  ]);
  if (diff === null) { // repositório sem commit ainda
    [stat, diff] = await Promise.all([
      gitRun(cwd, ["diff", "--stat"]),
      gitRun(cwd, ["diff"]),
    ]);
  }
  return {
    repo: true, cwd, branch: (branch || "").trim() || gitBranch(cwd),
    upstream: branchLine.replace(/^## /, ""),
    files, stat: (stat || "").trim(),
    diff: (diff || "").slice(0, 200_000),
    diffTruncated: (diff || "").length > 200_000,
  };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 2_000_000) { rejectPromise(new Error("Corpo grande demais.")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text) return resolvePromise({});
      try { resolvePromise(JSON.parse(text)); } catch { rejectPromise(new Error("JSON inválido.")); }
    });
    req.on("error", rejectPromise);
  });
}

function readRawBody(req, limit) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { const e = new Error(`Arquivo grande demais (máx. ${Math.round(limit / 1_000_000)} MB).`); e.status = 413; rejectPromise(e); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolvePromise(Buffer.concat(chunks)));
    req.on("error", rejectPromise);
  });
}

function authorized(req, url) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ") && tokenOk(header.slice(7))) return true;
  // EventSource não manda header; só a rota de eventos aceita query.
  if ((url.pathname === "/api/events" || url.pathname === "/api/file") && tokenOk(url.searchParams.get("token"))) return true;
  return false;
}

function gitBranch(dir) {
  try {
    let cur = dir;
    for (let i = 0; i < 12; i++) {
      const head = join(cur, ".git", "HEAD");
      if (existsSync(head)) {
        const text = readFileSync(head, "utf8").trim();
        return text.startsWith("ref: refs/heads/") ? text.slice(16) : text.slice(0, 12);
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  } catch { /* noop */ }
  return null;
}


// Terminal integrado: shell do usuário com saída via SSE. Sem dependências:
// usa `script` (util-linux) para alocar um PTY quando disponível; senão, pipes.
const terminal = {
  sessions: new Map(),
  start(id = "main", cwd, cols = 100, rows = 28) {
    this.stop(id);
    const shell = process.env.SHELL || "bash";
    const dir = cwd && existsSync(cwd) ? cwd : args.cwd;
    const session = { proc: null, cwd: dir, buffer: [] };
    this.sessions.set(id, session);
    const emit = (chunk) => {
      const data = Buffer.from(chunk).toString("base64");
      session.buffer.push(data);
      if (session.buffer.join("").length > 400_000) session.buffer.splice(0, session.buffer.length - 50);
      bridge.emit({ kind: "terminal", id, data });
    };
    const wire = (proc) => {
      session.proc = proc;
      proc.stdout.on("data", emit);
      proc.stderr.on("data", emit);
      proc.on("exit", (code) => {
        if (session.proc === proc) {
          emit(Buffer.from(`\r\n[shell encerrado${code === null ? "" : `: ${code}`}]\r\n`));
          bridge.emit({ kind: "terminalExit", id, code });
        }
      });
    };
    const proc = spawn("python3", [join(ROOT, "terminal-pty.py"), String(cols), String(rows), shell],
      { cwd: dir, env: { ...process.env, TERM: "xterm-256color" }, stdio: ["pipe", "pipe", "pipe", "pipe"] });
    wire(proc);
    proc.on("error", () => {
      if (session.proc !== proc) return;
      const fallback = spawn("script", ["-q", "-c", shell, "/dev/null"],
        { cwd: dir, env: { ...process.env, TERM: "xterm-256color" }, stdio: ["pipe", "pipe", "pipe"] });
      wire(fallback);
      fallback.on("error", () => {
        if (session.proc !== fallback) return;
        wire(spawn(shell, [], { cwd: dir, env: process.env, stdio: ["pipe", "pipe", "pipe"] }));
      });
    });
    return { id, cwd: dir, shell };
  },
  input(id = "main", data) {
    const session = this.sessions.get(id);
    if (!session?.proc?.stdin.writable) throw new Error("Terminal não está rodando. Abra o painel para iniciar.");
    session.proc.stdin.write(data);
  },
  resize(id = "main", cols, rows) {
    const fd3 = this.sessions.get(id)?.proc?.stdio?.[3];
    if (fd3?.writable) fd3.write(`${cols} ${rows}\n`);
  },
  stop(id) {
    if (id === undefined) {
      for (const key of [...this.sessions.keys()]) this.stop(key);
      return;
    }
    const session = this.sessions.get(id);
    if (session?.proc) { try { session.proc.kill(); } catch { /* noop */ } }
    this.sessions.delete(id);
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) {
      if (!authorized(req, url)) return sendJson(res, 401, { error: "Token inválido. Abra a URL completa impressa no Termux." });

      if (req.method === "GET" && url.pathname === "/api/state") {
        bridge.ensureStarted();
        return sendJson(res, 200, bridge.state());
      }
      if (req.method === "GET" && url.pathname === "/api/update-check") {
        const now = uiMtimes();
        const changed = UI_FILES.filter((rel) => now[rel] !== BOOT_MTIMES[rel]);
        return sendJson(res, 200, { version: VERSION, updateAvailable: changed.length > 0, changed });
      }
      if (req.method === "GET" && url.pathname === "/api/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write(`data: ${JSON.stringify({ kind: "state", state: bridge.state() })}\n\n`);
        bridge.listeners.add(res);
        for (const [tid, session] of terminal.sessions) {
          for (const data of session.buffer || []) {
            res.write(`data: ${JSON.stringify({ kind: "terminal", id: tid, data })}\n\n`);
          }
        }
        const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch { /* noop */ } }, 25_000);
        req.on("close", () => { clearInterval(ping); bridge.listeners.delete(res); });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/cwd") {
        const raw = url.searchParams.get("path") || args.cwd;
        const path = resolve(raw.replace(/^~(?=$|\/)/, homedir()));
        let ok = false;
        try { ok = statSync(path).isDirectory(); } catch { ok = false; }
        return sendJson(res, 200, { path, ok, branch: ok ? gitBranch(path) : null, home: homedir() });
      }
      if (req.method === "GET" && url.pathname === "/api/git") {
        const raw = url.searchParams.get("cwd") || args.cwd;
        const cwd = resolve(raw.replace(/^~(?=$|\/)/, homedir()));
        let ok = false;
        try { ok = statSync(cwd).isDirectory(); } catch { ok = false; }
        if (!ok) return sendJson(res, 400, { error: "cwd não é uma pasta válida." });
        return sendJson(res, 200, await gitInfo(cwd));
      }
      if (req.method === "POST" && url.pathname === "/api/git-commit") {
        const body = await readBody(req);
        const cwd = resolve(String(body.cwd || args.cwd).replace(/^~(?=$|\/)/, homedir()));
        const message = String(body.message || "").trim();
        if (!message) return sendJson(res, 400, { error: "Mensagem do commit vazia." });
        let ok = false;
        try { ok = statSync(cwd).isDirectory(); } catch { ok = false; }
        if (!ok) return sendJson(res, 400, { error: "cwd não é uma pasta válida." });
        const run = (argv) => new Promise((resolveRun, rejectRun) => {
          execFile("git", argv, { cwd, timeout: 30_000 }, (err, stdout, stderr) =>
            err ? rejectRun(new Error(String(stderr || err.message).trim())) : resolveRun(String(stdout).trim()));
        });
        await run(["add", "-A"]);
        const summary = await run(["commit", "-m", message]);
        return sendJson(res, 200, { summary: summary.split("\n")[0] });
      }
      if (req.method === "GET" && url.pathname === "/api/files") {
        const raw = url.searchParams.get("cwd") || args.cwd;
        const cwd = resolve(raw.replace(/^~(?=$|\/)/, homedir()));
        let ok = false;
        try { ok = statSync(cwd).isDirectory(); } catch { ok = false; }
        if (!ok) return sendJson(res, 400, { error: "cwd não é uma pasta válida." });
        return sendJson(res, 200, { cwd, files: listFiles(cwd, url.searchParams.get("q") || "") });
      }
      if (req.method === "POST" && url.pathname === "/api/upload") {
        const ext = IMAGE_TYPES[(req.headers["content-type"] || "").split(";")[0].trim()];
        if (!ext) return sendJson(res, 415, { error: "Só imagens PNG, JPEG, WebP ou GIF." });
        const data = await readRawBody(req, 12_000_000);
        if (!data.length) return sendJson(res, 400, { error: "Arquivo vazio." });
        cleanupUploads();
        const name = `${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
        const path = join(UPLOAD_DIR, name);
        writeFileSync(path, data, { mode: 0o600 });
        return sendJson(res, 200, { path, name, size: data.length });
      }
      if (req.method === "POST" && url.pathname === "/api/upload-file") {
        const rawCwd = url.searchParams.get("cwd") || args.cwd;
        const cwd = resolve(String(rawCwd).replace(/^~(?=$|\/)/, homedir()));
        const data = await readRawBody(req, FILE_UPLOAD_LIMIT);
        if (!data.length) return sendJson(res, 400, { error: "Arquivo vazio." });
        const saved = saveProjectUpload(cwd, url.searchParams.get("name") || "arquivo", data);
        return sendJson(res, 200, saved);
      }
      if (req.method === "GET" && url.pathname === "/api/file") {
        const path = resolve(url.searchParams.get("path") || "");
        const generatedDir = join(homedir(), ".codex", "generated_images");
        const allowedRoots = [UPLOAD_DIR, generatedDir, resolve(args.cwd)];
        const isImage = [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(extname(path).toLowerCase());
        if (!isImage || !allowedRoots.some((root) => path.startsWith(root + sep)) || !existsSync(path)) {
          return sendJson(res, 404, { error: "Arquivo não encontrado." });
        }
        const type = { ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" }[extname(path)] || "application/octet-stream";
        res.writeHead(200, { "content-type": type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" });
        return createReadStream(path).pipe(res);
      }
      if (req.method === "POST" && url.pathname === "/api/rpc") {
        const { method, params } = await readBody(req);
        if (typeof method !== "string") return sendJson(res, 400, { error: "method é obrigatório." });
        const result = await bridge.request(method, params);
        return sendJson(res, 200, { result });
      }
      if (req.method === "POST" && url.pathname === "/api/respond") {
        const { id, result, error } = await readBody(req);
        bridge.respond(id, result, error);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/restart") {
        const staleApprovals = [...bridge.serverRequests.keys()];
        bridge.failAll(new Error("codex app-server reiniciado pela UI."));
        bridge.shutdown();
        bridge.proc = null;
        bridge.ready = null;
        for (const id of staleApprovals) bridge.emit({ kind: "serverRequestResolved", id });
        await bridge.ensureStarted();
        return sendJson(res, 200, bridge.state());
      }
      if (req.method === "POST" && url.pathname === "/api/restart-ui") {
        // Auto-reinício: sobe um processo novo com os mesmos argumentos (lendo o
        // código instalado mais recente) e encerra este. O token é persistente,
        // então a URL continua a mesma e a página só recarrega.
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
          detached: true, stdio: "inherit", cwd: process.cwd(),
          env: { ...process.env, CODEX_UI_SELF_RESTART: "1" },
        });
        child.unref();
        sendJson(res, 200, { ok: true, restarting: true, version: VERSION });
        setTimeout(() => {
          bridge.shutdown();
          server.close(() => process.exit(0));
          setTimeout(() => process.exit(0), 800).unref();
        }, 150);
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/terminal/start") {
        const { id, cwd, cols, rows } = await readBody(req).catch(() => ({}));
        return sendJson(res, 200, terminal.start(String(id || "main").slice(0, 40),
          cwd ? resolve(String(cwd).replace(/^~(?=$|\/)/, homedir())) : null,
          Math.min(400, Math.max(20, Number(cols) || 100)),
          Math.min(200, Math.max(5, Number(rows) || 28))));
      }
      if (req.method === "POST" && url.pathname === "/api/terminal/input") {
        const { id, data } = await readBody(req);
        terminal.input(String(id || "main"), String(data ?? ""));
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/terminal/resize") {
        const { id, cols, rows } = await readBody(req);
        terminal.resize(String(id || "main"),Math.min(400, Math.max(20, Number(cols) || 100)),
                        Math.min(200, Math.max(5, Number(rows) || 28)));
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/terminal/stop") {
        const { id } = await readBody(req).catch(() => ({}));
        terminal.stop(id ? String(id) : undefined);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "GET" && (url.pathname === "/api/tree" || url.pathname === "/api/read-file")) {
        const rawCwd = url.searchParams.get("cwd") || args.cwd;
        const cwd = resolve(rawCwd.replace(/^~(?=$|\/)/, homedir()));
        const rel = url.searchParams.get("path") || "";
        const target = resolve(join(cwd, rel));
        if (target !== cwd && !target.startsWith(cwd + sep)) {
          return sendJson(res, 403, { error: "Caminho fora do projeto." });
        }
        let st;
        try { st = statSync(target); } catch { return sendJson(res, 404, { error: "Não encontrado." }); }
        if (url.pathname === "/api/tree") {
          if (!st.isDirectory()) return sendJson(res, 400, { error: "Não é uma pasta." });
          const entries = readdirSync(target, { withFileTypes: true })
            .filter((e) => e.name !== ".git")
            .map((e) => ({ name: e.name, dir: e.isDirectory(),
              path: rel ? `${rel}/${e.name}` : e.name }))
            .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
            .slice(0, 500);
          return sendJson(res, 200, { cwd, path: rel, entries });
        }
        if (!st.isFile()) return sendJson(res, 400, { error: "Não é um arquivo." });
        if (st.size > 262_144) return sendJson(res, 413, { error: "Arquivo grande demais para visualizar (limite 256 KB)." });
        const buf = readFileSync(target);
        if (buf.includes(0)) return sendJson(res, 415, { error: "Arquivo binário." });
        return sendJson(res, 200, { path: rel, content: buf.toString("utf8"), size: st.size });
      }
      return sendJson(res, 404, { error: "Rota não encontrada." });
    }

    // Arquivos estáticos da UI
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(INDEX_HTML);
    }
    const rel = url.pathname.slice(1);
    const file = resolve(join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + sep)) {
      res.writeHead(403); return res.end("Forbidden");
    }
    if (!existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      return res.end("Não encontrado");
    }
    res.writeHead(200, {
      "content-type": MIME[extname(file)] || "application/octet-stream",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
    });
    createReadStream(file).pipe(res);
  } catch (err) {
    sendJson(res, err.status || 500, { error: err.message || String(err), rpcError: err.rpcError || null });
  }
});

let listenRetries = 0;
server.on("error", (err) => {
  if (err.code === "EADDRINUSE" && process.env.CODEX_UI_SELF_RESTART && listenRetries < 20) {
    listenRetries++;
    setTimeout(() => server.listen(args.port, args.host), 250);
    return;
  }
  if (err.code === "EADDRINUSE") {
    console.error(`A porta ${args.port} já está em uso — provavelmente a Codex Termux UI já está rodando em outra sessão. Abra http://127.0.0.1:${args.port}/ ou pare a instância anterior.`);
  } else {
    console.error(`Erro no servidor da UI: ${err.message}`);
  }
  process.exit(1);
});
server.listen(args.port, args.host, () => {
  const shownHost = LOOPBACK.has(args.host) ? "127.0.0.1" : args.host;
  console.log(`\nCodex Termux UI ${VERSION}`);
  console.log(`Projeto: ${args.cwd}`);
  console.log(`Abra no navegador do celular:\n\n  http://${shownHost}:${args.port}/?token=${TOKEN}\n`);
  console.log("Mantenha esta sessão do Termux aberta. Dica: rode `termux-wake-lock` e desative a otimização de bateria do Termux.");
  if (!LOOPBACK.has(args.host)) console.log("AVISO: escutando fora do loopback (--allow-lan). Qualquer um com o token controla o Codex.");
  bridge.ensureStarted();
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => { terminal.stop(); bridge.shutdown(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); });
}
