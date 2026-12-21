#!/usr/bin/env node
// E2E: servidor real + mock; HTML/assets, commit Git e replay do terminal.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 18998, TOKEN = "e2e-token-1234567890", BASE = `http://127.0.0.1:${PORT}`;
try { chmodSync(join(ROOT, "test", "mock-codex.mjs"), 0o755); } catch {}
const repo = mkdtempSync(join(tmpdir(), "codex-ui-e2e-"));
execFileSync("git", ["init", "-q"], { cwd: repo });
execFileSync("git", ["config", "user.email", "e2e@example.com"], { cwd: repo });
execFileSync("git", ["config", "user.name", "E2E"], { cwd: repo });
writeFileSync(join(repo, "a.txt"), "oi\n");
const server = spawn(process.execPath, [join(ROOT, "server.mjs"), "--port", String(PORT), "--cwd", repo],
  { env: { ...process.env, CODEX_UI_TOKEN: TOKEN, CODEX_BIN: join(ROOT, "test", "mock-codex.mjs") },
    stdio: ["ignore", "pipe", "pipe"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(c, label) { if (!c) throw new Error("E2E FALHOU: " + label); console.log("ok - " + label); }
const auth = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + "/")).ok) break; } catch { await sleep(100); } }
  const home = await (await fetch(BASE + "/")).text();
  for (const id of ["composer", "sendBtn", "termPanel", "filesPanel", "palette", "languageSelect", "fontSizeSelect"])
    assert(home.includes(`id="${id}"`), `HTML tem #${id}`);
  assert(home.includes("/utils.js"), "HTML carrega utils.js");
  const utils = await (await fetch(BASE + "/utils.js")).text();
  assert(utils.includes("function md("), "utils.js servido com markdown");
  const fileInput = home.match(/<input id="fileInput"[^>]*>/)?.[0] || "";
  assert(fileInput && !fileInput.includes("accept="), "seletor de arquivos não limita a imagens");
  const upload = await fetch(BASE + "/api/upload-file?name=notas.txt&cwd=" + encodeURIComponent(repo), {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "text/plain" },
    body: "conteudo e2e",
  });
  const uploaded = await upload.json();
  assert(upload.ok && uploaded.relativePath === ".codex-uploads/notas.txt", "upload genérico responde com caminho relativo");
  assert(existsSync(uploaded.path) && readFileSync(uploaded.path, "utf8") === "conteudo e2e",
    "upload genérico aparece no projeto real");
  const commit = await fetch(BASE + "/api/git-commit", { method: "POST", headers: auth,
    body: JSON.stringify({ cwd: repo, message: "e2e commit" }) });
  assert(commit.ok, "git-commit responde ok");
  assert(execFileSync("git", ["log", "--oneline"], { cwd: repo }).toString().includes("e2e commit"),
    "commit criado no repo temporário");
  await fetch(BASE + "/api/terminal/start", { method: "POST", headers: auth,
    body: JSON.stringify({ id: "e2e", cwd: repo, cols: 80, rows: 24 }) });
  await sleep(300);
  await fetch(BASE + "/api/terminal/input", { method: "POST", headers: auth,
    body: JSON.stringify({ id: "e2e", data: "echo replay-ok\n" }) });
  await sleep(700);
  const ctrl = new AbortController();
  const sse = await fetch(BASE + "/api/events", { headers: auth, signal: ctrl.signal });
  const reader = sse.body.getReader();
  let buf = "";
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && buf.length < 200) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += new TextDecoder().decode(value);
  }
  ctrl.abort();
  const decoded = [...buf.matchAll(/"data":"([^"]+)"/g)].map((m) => Buffer.from(m[1], "base64").toString()).join("");
  assert(decoded.includes("replay-ok"), "buffer do terminal reenviado ao reconectar");
  console.log("E2E OK");
} finally { server.kill(); }
