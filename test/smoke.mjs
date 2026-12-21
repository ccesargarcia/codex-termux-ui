#!/usr/bin/env node
// Smoke test: sobe a UI com um mock do app-server e exercita
// auth -> thread/start -> turn/start -> streaming -> aprovação -> concluído.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 18999;
const TOKEN = "smoke-test-token-1234567890";
const BASE = `http://127.0.0.1:${PORT}`;
// O mock é executado direto pelo servidor; garante o bit executável
// (uploads via API/web podem perdê-lo, como no CI).
try { chmodSync(join(ROOT, "test", "mock-codex.mjs"), 0o755); } catch { /* segue */ }

const server = spawn(process.execPath, [join(ROOT, "server.mjs"), "--port", String(PORT), "--cwd", ROOT], {
  env: { ...process.env, CODEX_UI_TOKEN: TOKEN, CODEX_BIN: join(ROOT, "test", "mock-codex.mjs") },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d; });
server.stderr.on("data", (d) => { serverLog += d; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, label) {
  if (!cond) throw new Error(`FALHOU: ${label}\n--- log do servidor ---\n${serverLog}`);
  console.log(`ok - ${label}`);
}
async function api(path, options = {}, token = TOKEN) {
  const res = await fetch(BASE + path, {
    ...options,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function rpc(method, params = {}) {
  const { status, data } = await api("/api/rpc", { method: "POST", body: JSON.stringify({ method, params }) });
  assert(status === 200, `rpc ${method} -> 200 (veio ${status}: ${JSON.stringify(data)})`);
  return data.result;
}

try {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + "/"); if (r.ok) break; } catch { await sleep(100); }
  }
  const home = await (await fetch(BASE + "/")).text();
  assert(home.includes("Codex — Termux UI"), "página inicial servida");
  assert(home.includes('id="micBtn"'), "botão de ditado por voz presente");
  assert(home.includes('id="notifyToggle"'), "toggle de notificações presente");
  assert(home.includes('id="usageChip"') && home.includes('id="gitBtn"') && home.includes('id="queueBtn"'),
    "uso, git e fila presentes na UI");
  assert(home.includes('id="themeSelect"') && home.includes('id="promptHighlight"'),
    "temas e highlight do prompt presentes");
  assert(home.includes('id="snippetBtn"') && home.includes('id="exportThreadBtn"') && home.includes('id="wakeLockToggle"'),
    "snippets, exportar e tela acesa presentes");
  const limits = await rpc("account/rateLimits/read", {});
  assert(limits.rateLimits.primary.usedPercent === 42, "rateLimits devolve % da janela principal");
  const usage = await rpc("account/usage/read", {});
  assert(Number(usage.summary.lifetimeTokens) === 123456, "usage devolve tokens totais");
  const git = await api(`/api/git?cwd=${encodeURIComponent(ROOT)}`);
  assert(git.status === 200 && typeof git.data.repo === "boolean", "endpoint git responde");
  assert(home.includes('for="fileInput"') && home.includes('class="visually-hidden" type="file"'),
    "anexo usa label nativo + input não-display:none (Android/DeX)");

  const noAuth = await api("/api/state", {}, "token-errado");
  assert(noAuth.status === 401, "sem token válido -> 401");

  const blocked = await api("/api/rpc", { method: "POST", body: JSON.stringify({ method: "fs/writeFile", params: {} }) });
  assert(blocked.status === 403, "método fora da allowlist -> 403");

  // SSE em segundo plano, coletando eventos
  const events = [];
  const sse = await fetch(`${BASE}/api/events?token=${TOKEN}`);
  assert(sse.ok, "SSE conectado");
  const reader = sse.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (line) { try { events.push(JSON.parse(line.slice(6))); } catch { /* ping */ } }
      }
    }
  })().catch(() => {});

  const list = await rpc("thread/list", { limit: 5 });
  assert(Array.isArray(list.data), "thread/list responde");

  const started = await rpc("thread/start", { cwd: ROOT });
  const threadId = started.thread.id;
  assert(threadId === "thr_mock_1", "thread/start cria conversa");

  await rpc("turn/start", { threadId, input: [{ type: "text", text: "lista os arquivos" }] });

  // Espera o pedido de aprovação chegar pelo SSE
  let approval = null;
  for (let i = 0; i < 50 && !approval; i++) {
    approval = events.find((e) => e.kind === "serverRequest");
    if (!approval) await sleep(100);
  }
  assert(approval?.message?.method === "item/commandExecution/requestApproval", "aprovação de comando chegou via SSE");
  const deltas = events.filter((e) => e.kind === "notification" && e.message.method === "item/agentMessage/delta");
  assert(deltas.map((d) => d.message.params.delta).join("") === "Vou listar os arquivos.", "streaming de texto chegou em deltas");

  const responded = await api("/api/respond", {
    method: "POST",
    body: JSON.stringify({ id: approval.message.id, result: { decision: "accept" } }),
  });
  assert(responded.status === 200, "resposta de aprovação aceita");

  let completed = null;
  for (let i = 0; i < 50 && !completed; i++) {
    completed = events.find((e) => e.kind === "notification" && e.message.method === "turn/completed");
    if (!completed) await sleep(100);
  }
  assert(completed?.message?.params?.turn?.status === "completed", "turno concluiu após aprovação");

  // Upload de imagem -> localImage no turno
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const up = await fetch(`${BASE}/api/upload?name=print.png`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "image/png" },
    body: png,
  });
  const upData = await up.json();
  assert(up.status === 200 && upData.path.endsWith(".png"), "upload de imagem salva e devolve caminho");
  const served = await fetch(`${BASE}/api/file?path=${encodeURIComponent(upData.path)}&token=${TOKEN}`);
  assert(served.status === 200, "imagem anexada é servida de volta com token");
  const traversal = await fetch(`${BASE}/api/file?path=${encodeURIComponent("/etc/passwd")}&token=${TOKEN}`);
  assert(traversal.status === 404, "arquivo fora da pasta de uploads -> 404");
  const badType = await fetch(`${BASE}/api/upload?name=x.txt`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "text/plain" },
    body: "oi",
  });
  assert(badType.status === 415, "upload que não é imagem -> 415");

  // Upload genérico: salva dentro de <projeto>/.codex-uploads, sem sobrescrever.
  const project = mkdtempSync(join(tmpdir(), "codex-ui-upload-"));
  try {
    const noAuthFile = await fetch(`${BASE}/api/upload-file?name=segredo.txt&cwd=${encodeURIComponent(project)}`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "segredo",
    });
    assert(noAuthFile.status === 401, "upload genérico sem token -> 401");
    const pdf = await fetch(`${BASE}/api/upload-file?name=${encodeURIComponent("../../contrato final.pdf")}&cwd=${encodeURIComponent(project)}`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/pdf" },
      body: "%PDF-teste",
    });
    const pdfData = await pdf.json();
    assert(pdf.status === 200 && pdfData.relativePath === ".codex-uploads/contrato final.pdf",
      "upload genérico sanitiza o nome e salva em .codex-uploads");
    assert(pdfData.path.startsWith(join(project, ".codex-uploads")) && readFileSync(pdfData.path, "utf8") === "%PDF-teste",
      "arquivo genérico gravado dentro do projeto");
    assert(!existsSync(join(project, "contrato final.pdf")), "path traversal não grava fora de .codex-uploads");
    const again = await fetch(`${BASE}/api/upload-file?name=${encodeURIComponent("contrato final.pdf")}&cwd=${encodeURIComponent(project)}`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/pdf" },
      body: "%PDF-outro",
    });
    const againData = await again.json();
    assert(again.status === 200 && againData.name === "contrato final (2).pdf",
      "upload genérico não sobrescreve arquivo existente");
    const empty = await fetch(`${BASE}/api/upload-file?name=vazio.txt&cwd=${encodeURIComponent(project)}`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "text/plain" },
      body: "",
    });
    assert(empty.status === 400, "upload genérico vazio -> 400");
  } finally {
    rmSync(project, { recursive: true, force: true });
  }

  // Busca de arquivos para menção @
  const files = await api(`/api/files?cwd=${encodeURIComponent(ROOT)}&q=server`);
  assert(files.status === 200 && files.data.files.some((f) => f.path === "server.mjs"),
    "busca @ encontra server.mjs");
  const nested = await api(`/api/files?cwd=${encodeURIComponent(ROOT)}&q=app.js`);
  assert(nested.data.files.some((f) => f.path === "public/app.js"), "busca @ encontra arquivo aninhado");
  const escapeTry = await api(`/api/files?cwd=${encodeURIComponent(ROOT)}&q=${encodeURIComponent("../")}`);
  assert(escapeTry.data.files.every((f) => !f.path.startsWith("..")), "busca @ não escapa do cwd");

  // Terminal integrado: inicia shell, executa echo e recebe pela SSE
  const termStart = await api("/api/terminal/start", { method: "POST", body: JSON.stringify({ cwd: ROOT }) });
  assert(termStart.status === 200 && termStart.data.cwd === ROOT, "terminal inicia no cwd");
  await api("/api/terminal/input", { method: "POST", body: JSON.stringify({ data: "echo terminal-ok-123\n" }) });
  let termSeen = false;
  for (let i = 0; i < 50 && !termSeen; i++) {
    termSeen = events.some((e) => e.kind === "terminal" && Buffer.from(String(e.data), "base64").toString().includes("terminal-ok-123"));
    if (!termSeen) await new Promise((r) => setTimeout(r, 100));
  }
  assert(termSeen, "saída do terminal chega pela SSE");
  await api("/api/terminal/stop", { method: "POST", body: "{}" });
  const tree = await api(`/api/tree?cwd=${encodeURIComponent(ROOT)}`);
  assert(tree.status === 200 && tree.data.entries.some((e) => e.name === "server.mjs"), "tree lista o projeto");
  const read = await api(`/api/read-file?cwd=${encodeURIComponent(ROOT)}&path=package.json`);
  assert(read.status === 200 && read.data.content.includes("codex-termux-ui"), "read-file lê arquivo do projeto");
  const escape = await api(`/api/read-file?cwd=${encodeURIComponent(ROOT)}&path=${encodeURIComponent("../package.json")}`);
  assert(escape.status === 403, "read-file bloqueia fuga do projeto");

  console.log("\nSMOKE OK");
} finally {
  server.kill("SIGTERM");
}
