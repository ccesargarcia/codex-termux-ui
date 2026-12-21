// Testes unitários: carrega public/app.js num DOM mínimo (vm) e exercita
// as funções puras + regressões dos bugs já encontrados em uso real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const utilsSource = readFileSync(join(ROOT, "public/utils.js"), "utf8");
const appSource = utilsSource + "\n" + readFileSync(join(ROOT, "public/app.js"), "utf8");
const serverSource = readFileSync(join(ROOT, "server.mjs"), "utf8");
const cssSource = readFileSync(join(ROOT, "public/styles.css"), "utf8");

function makeElement(id = "") {
  const el = {
    id, children: [], style: {}, dataset: {}, value: "", textContent: "",
    innerHTML: "", hidden: false, checked: false, disabled: false, removed: false,
    scrollTop: 0, scrollHeight: 0, selectionStart: 0, files: [],
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); },
      toggle(c, force) { force ? this._set.add(c) : this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    },
    appendChild(child) { this.children.push(child); return child; },
    remove() { this.removed = true; },
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, focus() {}, select() {}, click() {},
    scrollIntoView() {}, setSelectionRange() {}, requestSubmit() {},
    querySelector() { return makeElement(); },
    querySelectorAll() { return []; },
  };
  return el;
}

const elements = new Map();
const storage = new Map();
let fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({}) });

const sandbox = {
  console, setTimeout, clearTimeout, clearInterval,
  setInterval: (fn, ms, ...a) => { const timer = setInterval(fn, ms, ...a); timer.unref?.(); return timer; },
  URL, URLSearchParams, Blob, JSON, Math, Date, Promise, Map, Set,
  requestAnimationFrame: (fn) => fn(),
  location: { search: "", pathname: "/" },
  history: { replaceState() {} },
  localStorage: {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
  },
  document: {
    title: "Codex — Termux UI",
    hidden: false,
    documentElement: makeElement("html"),
    body: makeElement("body"),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeElement(id));
      return elements.get(id);
    },
    createElement: () => makeElement(),
    addEventListener() {},
    hasFocus: () => true,
  },
  navigator: {},
  fetch: (...args) => fetchImpl(...args),
  EventSource: class { },
  prompt: () => null,
  confirm: () => false,
  addEventListener() {},
  innerWidth: 1200, innerHeight: 800,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(
  appSource + `\n;globalThis.__test = { esc, md, inline, highlightCode, highlightPromptText, itemHtml, generatedImageSrc, imageDownloadName, threadMenuActions, commandOpenState, commandToggles, stripAnsi, sortThreads, settings, CHANGELOG, WELCOME_SUGGESTIONS,
    fmtNum, fmtWindow, fmtReset, parseSnippets, diffHtml, userText, respond, settings,
    attachmentKind, attachmentLimit, formatFileSize, buildFileReferencePrompt, sendPrompt };`,
  sandbox,
);
const T = sandbox.__test;

test("esc escapa HTML perigoso", () => {
  assert.equal(T.esc(`<script>alert("x")</script>`),
    "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
  assert.equal(T.esc(null), "");
});

test("md renderiza fence com highlight e escapa script", () => {
  const html = T.md("antes\n\n```js\nconst x = 1; // oi\n```\n\n<script>bad</script>");
  assert.match(html, /syn-keyword">const</);
  assert.match(html, /syn-comment">\/\/ oi</);
  assert.doesNotMatch(html, /<script>/);
});

test("inline só cria link http(s)", () => {
  assert.match(T.inline("[ok](https://example.com)"), /<a href="https:\/\/example\.com"/);
  assert.doesNotMatch(T.inline("[x](javascript:alert(1))"), /<a /);
});

test("highlightCode colore keyword, string, número e função", () => {
  const html = T.highlightCode(`return foo("a", 42);`);
  assert.match(html, /syn-keyword">return</);
  assert.match(html, /syn-func">foo</);
  assert.match(html, /syn-string">&quot;a&quot;</);
  assert.match(html, /syn-number">42</);
});

test("highlightPromptText destaca @arquivo, $skill e /comando", () => {
  assert.match(T.highlightPromptText("veja @src/app.ts"), /syn-mention">@src\/app\.ts</);
  assert.match(T.highlightPromptText("usa $minha-skill"), /syn-mention">\$minha-skill</);
  assert.match(T.highlightPromptText("/compact agora"), /syn-mention">\/compact</);
});

test("fmtWindow traduz durações de janela", () => {
  assert.equal(T.fmtWindow(300), "5h");
  assert.equal(T.fmtWindow(10080), "semanal");
  assert.equal(T.fmtWindow(1440), "1d");
  assert.equal(T.fmtWindow(null), "janela");
});

test("fmtReset mostra tempo até renovar", () => {
  const in2h = Math.floor(Date.now() / 1000) + 2 * 3600;
  assert.match(T.fmtReset(in2h), /^renova em 2h/);
  assert.equal(T.fmtReset(null), "");
});

test("fmtNum formata pt-BR e trata nulo", () => {
  assert.equal(T.fmtNum(123456), "123.456");
  assert.equal(T.fmtNum(null), "—");
});

test("parseSnippets lê nome | texto e ignora linhas inválidas", () => {
  T.settings.snippets = "Testes | rode os testes\nlinha sem separador\n| sem nome\nOk | vai";
  assert.equal(JSON.stringify(T.parseSnippets()), JSON.stringify([
    { name: "Testes", text: "rode os testes" },
    { name: "Ok", text: "vai" },
  ]));
});

test("diffHtml classifica add/del/ctx e escapa", () => {
  const html = T.diffHtml("+novo\n-velho\n contexto\n+++ b/arquivo");
  assert.match(html, /class="add">\+novo</);
  assert.match(html, /class="del">-velho</);
  assert.match(html, /class="ctx"> contexto</);
  assert.match(html, /class="ctx">\+\+\+ b\/arquivo</);
});

test("userText resume tipos de conteúdo", () => {
  const text = T.userText({ content: [
    { type: "text", text: "oi" },
    { type: "localImage", path: "/tmp/a.png" },
    { type: "skill", name: "foo" },
  ] });
  assert.equal(text, "oi\n[imagem: /tmp/a.png]\n$foo");
});

test("regressão: respond remove o cartão mesmo com id especial e 409", async () => {
  const id = "req:42/x.y";
  const card = sandbox.document.getElementById(`approval-${id}`);
  fetchImpl = async () => ({
    ok: false, status: 409,
    json: async () => ({ error: "Pedido do servidor já resolvido ou desconhecido." }),
  });
  await T.respond(id, { decision: "accept" }); // não pode lançar
  assert.equal(card.removed, true);
});

test("regressão: respond remove o cartão no sucesso", async () => {
  const card = sandbox.document.getElementById("approval-900");
  fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
  await T.respond(900, { decision: "accept" });
  assert.equal(card.removed, true);
});

test("regressão: nada de CSS.escape em getElementById", () => {
  assert.doesNotMatch(appSource, /getElementById\(`approval-\$\{CSS\.escape/);
});

test("regressão: chave de settings do tema bate com a do app", () => {
  const appKey = appSource.match(/localStorage\.getItem\("([^"]+)"\) \|\| "\{\}"/)?.[1]
    || appSource.match(/getItem\("(codexUiSettings)"\)/)?.[1];
  assert.ok(appKey, "chave de settings encontrada no app.js");
  assert.ok(serverSource.includes(`localStorage.getItem("${appKey}")`),
    `script inline do tema deve ler ${appKey}`);
});

test("regressão CSS: painéis respeitam hidden e ações de aprovação são sticky", () => {
  assert.match(cssSource, /#settingsPanel\[hidden\][^{]*\{ display: none; \}/);
  assert.match(cssSource, /\.approval \.actions \{[^}]*position: sticky/);
  assert.match(cssSource, /#approvals \{[^}]*max-height:/);
});

test("regressão CSS: composer transparente sobre o highlight", () => {
  assert.match(cssSource, /#promptInput \{[^}]*background: transparent/);
  assert.match(cssSource, /-webkit-text-fill-color: transparent/);
});

test("segurança: allowlist RPC não expõe escrita de config nem fs", () => {
  const allowlist = serverSource.match(/ALLOWED_METHODS = new Set\(\[([\s\S]*?)\]\)/)?.[1] || "";
  assert.doesNotMatch(allowlist, /config\/value\/write|fs\/|command\/exec|account\/logout/);
  assert.match(allowlist, /account\/rateLimits\/read/);
});

test("regressão: código inline não vira negrito/link por dentro", () => {
  const html = T.inline("use `**x**` e **[y](https://a.b)**");
  assert.match(html, /<code>\*\*x\*\*<\/code>/);
  assert.match(html, /<strong><a href="https:\/\/a\.b"/);
});

test("regressão: mention é @nome, não $nome", () => {
  assert.equal(T.userText({ content: [{ type: "mention", name: "app.ts" }] }), "@app.ts");
});

test("regressão: aprovação não foca o botão Aprovar", () => {
  assert.doesNotMatch(appSource, /querySelector\("\.actions \.btn\.primary"\)\?\.focus/);
});

test("regressão: fila guarda a conversa dona do prompt", () => {
  assert.match(appSource, /promptQueue\.push\(\{[^}]*threadId: currentThreadId/);
});

test("regressão CSS: drawer recolhido só em tela larga", () => {
  assert.match(cssSource, /@media \(min-width: 821px\) \{\s*body\.drawer-collapsed #drawer/);
});

test("regressão: servidor trata porta ocupada e restart limpa pendentes", () => {
  assert.match(serverSource, /EADDRINUSE/);
  assert.match(serverSource, /bridge\.failAll\(new Error\("codex app-server reiniciado/);
});

test("regressão: imagem gerada (result base64) aparece no chat, não só a mensagem", () => {
  const b64 = "iVBORw0KGgo" + "A".repeat(200);
  const html = T.itemHtml({ type: "imageGeneration", id: "img1", status: "completed",
    result: b64, revisedPrompt: "um gato astronauta", savedPath: "/home/u/.codex/generated_images/img1.png" });
  assert.match(html, /<img class="gen-img"[^>]*src="data:image\/png;base64,iVBORw0KGgo/);
  assert.match(html, /Imagem gerada/);
  assert.match(html, /um gato astronauta/);
  assert.doesNotMatch(html, /<details><summary>imageGeneration/);
});

test("regressão: imagem gerada só com savedPath usa /api/file com token", () => {
  const html = T.itemHtml({ type: "imageGeneration", id: "img2", status: "completed",
    result: "", savedPath: "/home/u/.codex/generated_images/img2.png" });
  assert.match(html, /<img class="gen-img"[^>]*src="\/api\/file\?path=%2Fhome%2Fu%2F\.codex%2Fgenerated_images%2Fimg2\.png&amp;token=/);
});

test("regressão: imagem gerada em andamento e falha mostram estado, sem img quebrada", () => {
  const loading = T.itemHtml({ type: "imageGeneration", id: "img3", status: "inProgress", result: "" });
  assert.match(loading, /Gerando imagem/);
  assert.doesNotMatch(loading, /<img/);
  const failed = T.itemHtml({ type: "imageGeneration", id: "img4", status: "failed",
    failure: { message: "conteúdo recusado" } });
  assert.match(failed, /falhou: conteúdo recusado/);
  assert.doesNotMatch(failed, /<img/);
});

test("regressão: imageView renderiza a imagem do caminho", () => {
  const html = T.itemHtml({ type: "imageView", id: "v1", path: "/home/u/projeto/foto.png" });
  assert.match(html, /<img class="gen-img"[^>]*\/api\/file\?path=%2Fhome%2Fu%2Fprojeto%2Ffoto\.png/);
});

test("regressão: servidor serve imagens geradas e do cwd, só imagem", () => {
  assert.match(serverSource, /generated_images/);
  assert.match(serverSource, /allowedRoots\.some/);
  assert.match(serverSource, /isImage/);
});

test("modal de imagem: nome de download nativo", () => {
  assert.equal(T.imageDownloadName("data:image/png;base64,AAA", ""), "imagem.png");
  assert.equal(T.imageDownloadName("data:image/jpeg;base64,AAA", ""), "imagem.jpg");
  assert.equal(T.imageDownloadName("/api/file?path=x", "gato.png"), "gato.png");
});

test("modal de imagem: clique abre, baixar é link download, Esc fecha", () => {
  assert.match(appSource, /closest\?\.\("img\.gen-img, img\.bubble-img"\)/);
  assert.match(appSource, /setAttribute\("download", filename\)/);
  assert.match(appSource, /imageModal.*hidden.*closeImageModal/s);
  assert.match(serverSource, /id="imageModal"/);
  assert.match(serverSource, /id="imageDownload"[^>]*download/);
  assert.match(cssSource, /#imageModal \{[^}]*position: fixed/);
  assert.match(cssSource, /#imageModal\[hidden\] \{ display: none; \}/);
});

test("menu de contexto da conversa: ações esperadas", () => {
  assert.equal(T.threadMenuActions().map((a) => a.id).join(","),
    "open,pin,main,rename,fork,copyId,archive");
});

test("aba Arquivadas: filtro archived, desarquivar no menu e abas na lateral", () => {
  assert.equal(T.threadMenuActions(true).map((a) => a.id).join(","),
    "open,rename,fork,copyId,unarchive");
  assert.match(appSource, /archived: showArchived/);
  assert.match(appSource, /rpc\("thread\/unarchive", \{ threadId: id \}\)/);
  assert.match(appSource, /thread\/unarchived/);
  assert.match(serverSource, /id="threadsTabArchived"/);
  assert.match(cssSource, /\.thread-tab\.active/);
});

test("menu de contexto: botão ⋮, clique direito e arquivar qualquer conversa", () => {
  assert.match(appSource, /thread-menu-btn/);
  assert.match(appSource, /oncontextmenu.*openThreadMenu/s);
  assert.match(appSource, /archiveThreadById\(thread\.id\)/);
  assert.match(appSource, /if \(id === currentThreadId\) newThread\(\);/);
  assert.match(serverSource, /id="threadMenu"/);
  assert.match(cssSource, /#threadMenu \{[^}]*position: fixed/);
});

test("comando colapsável: rodando aberto, concluído fechado, toggle do usuário vence", () => {
  const running = { type: "commandExecution", id: "c1", status: "inProgress",
    command: "npm test", cwd: "/p", aggregatedOutput: "saída parcial" };
  assert.match(T.itemHtml(running), /<details class="cmd-details" data-item-id="c1" open>/);
  const done = { ...running, id: "c2", status: "completed", exitCode: 0 };
  const html = T.itemHtml(done);
  assert.match(html, /<details class="cmd-details" data-item-id="c2" >/);
  assert.match(html, /cmd-summary">\$ npm test</);
  T.commandToggles.set("c2", true);
  assert.match(T.itemHtml(done), /data-item-id="c2" open>/);
  T.commandToggles.delete("c2");
  assert.match(appSource, /addEventListener\("toggle"/);
});

test("auto-reinício da UI: endpoint sobe processo novo e cliente recarrega", () => {
  assert.match(serverSource, /\/api\/restart-ui/);
  assert.match(serverSource, /CODEX_UI_SELF_RESTART/);
  assert.match(serverSource, /listenRetries < 20/);
  assert.match(serverSource, /id="restartUiBtn"/);
  assert.match(appSource, /restartUiBtn/);
  assert.match(appSource, /location\.reload\(\)/);
});

test("detecção de atualização: servidor compara mtimes e UI sugere restart", () => {
  assert.match(serverSource, /\/api\/update-check/);
  assert.match(serverSource, /BOOT_MTIMES/);
  assert.match(serverSource, /id="updateBar"/);
  assert.match(appSource, /checkForUpdate/);
  assert.match(appSource, /updateAvailable/);
  assert.match(cssSource, /#updateBar\[hidden\] \{ display: none; \}/);
});

test("terminal integrado: stripAnsi limpa códigos e endpoints existem", () => {
  assert.equal(T.stripAnsi("\x1b[31mvermelho\x1b[0m\r\nok"), "vermelho\r\nok");
  assert.match(serverSource, /\/api\/terminal\/start/);
  assert.match(serverSource, /\/api\/terminal\/input/);
  assert.match(serverSource, /id="termPanel"/);
  assert.match(appSource, /appendTerminal/);
  assert.match(cssSource, /#termOutput/);
});

test("regressão: api() devolve o corpo direto, sem desestruturar { data }", () => {
  assert.doesNotMatch(appSource, /const \{ data \} = await api\(/);
  assert.match(appSource, /const data = await api\("\/api\/terminal\/start"/);
  assert.match(appSource, /const data = await api\("\/api\/update-check"\)/);
});

test("terminal estilo VS Code: xterm vendorizado, PTY e resize", () => {
  assert.match(serverSource, /vendor\/xterm\.js/);
  assert.match(serverSource, /terminal-pty\.py/);
  assert.match(serverSource, /\/api\/terminal\/resize/);
  assert.match(appSource, /new Terminal\(/);
  assert.match(appSource, /term\.onData/);
  assert.match(appSource, /FitAddon/);
});

test("conversas fixadas: ordenam no topo e menu oferece fixar/desafixar", () => {
  T.settings.pinnedThreads = ["b"];
  const sorted = T.sortThreads([
    { id: "a", updatedAt: 300 }, { id: "b", updatedAt: 100 }, { id: "c", updatedAt: 200 },
  ]).map((x) => x.id).join(",");
  assert.equal(sorted, "b,a,c");
  assert.match(appSource, /📌 Fixadas/);
  assert.match(appSource, /togglePin/);
  const actions = T.threadMenuActions(false, true).map((a) => a.id).join(",");
  assert.match(actions, /pin/);
  assert.doesNotMatch(T.threadMenuActions(true, false).map((a) => a.id).join(","), /pin/);
});

test("terminal redimensionável: alça, persistência e fit", () => {
  assert.match(serverSource, /id="termResize"/);
  assert.match(appSource, /settings\.termHeight/);
  assert.match(appSource, /pointerdown/);
  assert.match(cssSource, /#termResize/);
});

test("versão e changelog dentro da ferramenta", () => {
  assert.ok(Array.isArray(T.CHANGELOG) && T.CHANGELOG.length >= 10);
  assert.equal(T.CHANGELOG[0].version, "3.2.0");
  assert.match(serverSource, /id="aboutBtn"/);
  assert.match(serverSource, /id="aboutPanel"/);
  assert.match(appSource, /renderAbout/);
  assert.match(appSource, /versionLabel/);
});

test("responsivo mobile: breakpoint 560px com topo compacto", () => {
  assert.match(cssSource, /@media \(max-width: 560px\)/);
  assert.match(cssSource, /#usageChip \{ padding: 6px 8px/);
  assert.match(cssSource, /#termContainer \{ height: 34dvh; \}/);
  assert.match(cssSource, /@media \(max-width: 820px\)/);
});

test("elicitation MCP: formulário com enviar/recusar/cancelar", () => {
  assert.match(appSource, /mcpServer\/elicitation\/request/);
  assert.match(appSource, /action: "accept", content/);
  assert.match(appSource, /action: "decline"/);
  assert.match(appSource, /data-elicit/);
  assert.match(cssSource, /\.approval \{ box-sizing: border-box; overflow-wrap: anywhere; \}/);
});

test("redesign Muse web: welcome com sugestões e composer em pílula", () => {
  assert.ok(T.WELCOME_SUGGESTIONS.length >= 4);
  assert.match(appSource, /renderWelcome/);
  assert.match(appSource, /thinking-dot/);
  assert.match(cssSource, /\.welcome-card/);
  assert.match(cssSource, /#composer \{ background: var\(--panel\); border: 1px solid var\(--border\); border-radius: 24px;/);
});

test("pacote 1: abas de terminal, explorador e paleta", () => {
  assert.match(appSource, /createTermTab/);
  assert.match(appSource, /closeTermTab/);
  assert.match(appSource, /renderFiles/);
  assert.match(appSource, /openPalette/);
  assert.match(serverSource, /\/api\/tree/);
  assert.match(serverSource, /\/api\/read-file/);
  assert.match(serverSource, /sessions: new Map/);
  assert.match(cssSource, /\.term-tab/);
  assert.match(cssSource, /#palette/);
});

test("regressão usageSeq: declarado no bloco de estado inicial", () => {
  const decl = appSource.indexOf("let usageSeq = 0;");
  const boot = appSource.indexOf("(async function boot()");
  const refresh = appSource.indexOf("async function refreshUsage()");
  assert.ok(decl > 0 && decl < 9000, "usageSeq declarado cedo");
  assert.ok(decl < refresh && decl < boot);
  assert.equal(appSource.match(/let usageSeq/g).length, 1);
});

test("home mobile sem rolagem: welcome compacto em 2 colunas", () => {
  assert.match(cssSource, /\.welcome-grid \{ grid-template-columns: 1fr 1fr;/);
  assert.match(cssSource, /\.welcome \{ padding: 2dvh 4px 10px; \}/);
});

test("shell encerrado: aba marcada, reiniciar e sem caixa vazia", () => {
  assert.match(serverSource, /terminalExit/);
  assert.match(appSource, /markTermDead/);
  assert.match(appSource, /restartTermTab/);
  assert.match(appSource, /data-restart/);
});

test("fechar última aba fecha o painel do terminal", () => {
  assert.match(appSource, /Fechou a última aba/);
  assert.match(serverSource, /id="termOutput"[^>]*hidden/);
});

test("sem deslocamento horizontal no transcript", () => {
  assert.match(cssSource, /#transcript \{ overflow-x: hidden; \}/);
  assert.match(cssSource, /overflow-wrap: anywhere/);
});

test("v2.6: tabelas, copiar código, token fora da URL, retry, commit", () => {
  assert.match(appSource, /table-wrap/);
  assert.match(appSource, /copy-code/);
  assert.match(appSource, /history\.replaceState/);
  assert.match(appSource, /Tentar de novo/);
  assert.match(serverSource, /git-commit/);
  assert.match(serverSource, /session\.buffer/);
  assert.match(appSource, /checkReleaseNotice/);
});

test("v2.7: utils extraído e i18n presente", () => {
  assert.match(utilsSource, /function md\(text\)/);
  assert.match(serverSource, /utils\.js/);
  assert.match(appSource, /applyLanguage/);
});

test("i18n cobre os rótulos principais do HTML", () => {
  const labels = [...serverSource.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(labels.length >= 25, `rótulos marcados: ${labels.length}`);
  for (const label of labels) assert.ok(appSource.includes(JSON.stringify(label)), `dicionário tem ${label}`);
});

test("i18n não destrói seletores e persiste no boot", () => {
  assert.doesNotMatch(serverSource, /<label data-i18n=/);
  assert.match(serverSource, /<span data-i18n="Modelo">/);
  assert.match(appSource, /applyTheme\(\);\s+applyFontSize\(\);\s+applyLanguage\(\);/);
});

test("home traduzida: welcome usa t() nas sugestões", () => {
  assert.match(appSource, /tr\(label\)/);
  assert.match(appSource, /Review the diff/);
});

test("regressão: helper de tradução não colide com variável t", () => {
  assert.match(appSource, /function tr\(key\)/);
  assert.doesNotMatch(appSource, /isPinned\(t\.id\) \? t\(/);
});

test("refresh mantém idioma: título e seções via tr()", () => {
  assert.match(appSource, /threadTitle\.textContent = tr\("Nova conversa"\)/);
  assert.match(appSource, /renderThreadList\(\)/);
  assert.doesNotMatch(appSource, /threadTitle\.textContent = "Nova conversa"/);
});

test("dicionário tem Fixadas, busca e conectado", () => {
  for (const s of ["📌 Pinned", "Search conversations", "Connected to the local"])
    assert.ok(appSource.includes(s), s);
});

test("painel de uso sem literais pt fora do dicionário", () => {
  const panel = appSource.slice(appSource.indexOf("function renderUsagePanel"),
    appSource.indexOf("async function refreshUsage"));
  for (const s of ["· plano ", ": \"sem créditos\"", ">Tokens por dia"])
    assert.ok(!panel.includes(s), s);
});

test("grupos Principais/Específicas", () => {
  assert.ok(appSource.includes("toggleMain"));
  assert.ok(appSource.includes('tr("Principais")'));
  assert.ok(appSource.includes('tr("Específicas")'));
});

test("regressão v3.1.2: streaming sem piscar (animação só na 1ª exibição)", () => {
  // A animação de entrada vive só na classe temporária .msg-new,
  // nunca nas classes permanentes da mensagem (senão cada delta pisca).
  assert.match(cssSource, /\.msg-new \{ animation: fadeUp/);
  assert.doesNotMatch(cssSource, /\.msg(?![-\w])[^{]*\{[^}]*animation: fadeUp/);
  assert.doesNotMatch(cssSource, /\.bubble[^{]*\{[^}]*animation/);
  // upsertItem só marca msg-new ao criar o elemento e remove em seguida.
  const upsert = appSource.slice(appSource.indexOf("function upsertItem"),
    appSource.indexOf("const pendingDeltaRender"));
  assert.match(upsert, /if \(!el\) \{[\s\S]*el\.className = "msg-new"/);
  assert.match(upsert, /classList\.remove\("msg-new"\)/);
  assert.equal((upsert.match(/msg-new/g) || []).length, 2);
});

test("anexos genéricos: tipo, limite e tamanho formatado", () => {
  assert.equal(T.attachmentKind({ name: "foto.png", type: "image/png" }), "image");
  assert.equal(T.attachmentKind({ name: "foto.jpg", type: "" }), "image");
  assert.equal(T.attachmentKind({ name: "contrato.pdf", type: "application/pdf" }), "file");
  assert.equal(T.attachmentKind({ name: "dados.csv", type: "text/csv" }), "file");
  assert.equal(T.attachmentLimit({ name: "foto.png", type: "image/png" }), 12_000_000);
  assert.equal(T.attachmentLimit({ name: "video.mp4", type: "video/mp4" }), 25_000_000);
  assert.equal(T.formatFileSize(999), "999 B");
  assert.equal(T.formatFileSize(1500), "1.5 KB");
  assert.equal(T.formatFileSize(2_500_000), "2.5 MB");
});

test("anexos genéricos: prompt referencia arquivos salvos no projeto", () => {
  const prompt = T.buildFileReferencePrompt("Resuma isto", [
    { relativePath: ".codex-uploads/contrato.pdf", path: "/projeto/.codex-uploads/contrato.pdf" },
    { relativePath: ".codex-uploads/dados (2).csv", path: "/projeto/.codex-uploads/dados (2).csv" },
  ]);
  assert.match(prompt, /^Resuma isto\n\nArquivos anexados/);
  assert.match(prompt, /\.codex-uploads\/contrato\.pdf/);
  assert.match(prompt, /dados \(2\)\.csv/);
  assert.equal(T.buildFileReferencePrompt("sem anexo", []), "sem anexo");
});

test("anexos genéricos: UI aceita qualquer arquivo e servidor salva com wx", () => {
  assert.match(serverSource, /id="fileInput" class="visually-hidden" type="file" multiple/);
  assert.doesNotMatch(serverSource, /id="fileInput"[^>]*accept=/);
  assert.match(serverSource, /\/api\/upload-file/);
  assert.match(serverSource, /function sanitizeUploadName/);
  assert.match(serverSource, /flag: "wx"/);
  assert.match(serverSource, /PROJECT_UPLOAD_DIR = "\.codex-uploads"/);
  assert.match(appSource, /uploadProjectFile/);
  assert.match(appSource, /attachmentKind\(a\.file\) === "image"/);
  assert.match(appSource, /📄/);
  assert.match(appSource, /formatFileSize\(a\.file\.size\)/);
});

test("anexos genéricos: sendPrompt sobe arquivo, referencia no texto e mantém localImage", async () => {
  let turnInput = null;
  fetchImpl = async (url, options = {}) => {
    const ok = (data) => ({ ok: true, status: 200, json: async () => data });
    if (String(url).startsWith("/api/upload-file")) {
      return ok({ path: "/proj/.codex-uploads/contrato.pdf", relativePath: ".codex-uploads/contrato.pdf", name: "contrato.pdf", size: 123 });
    }
    if (String(url).startsWith("/api/upload?")) return ok({ path: "/cache/foto.png" });
    if (String(url).startsWith("/api/rpc")) {
      const { method, params } = JSON.parse(options.body);
      if (method === "thread/start") return ok({ result: { thread: { id: "thr_teste" } } });
      if (method === "turn/start") { turnInput = params.input; return ok({ result: { turn: { id: "turn_teste" } } }); }
      return ok({ result: {} });
    }
    return ok({});
  };
  await T.sendPrompt("Resuma o contrato", [
    { file: { name: "contrato.pdf", type: "application/pdf", size: 123 }, url: null },
    { file: { name: "foto.png", type: "image/png", size: 10 }, url: "blob:foto" },
  ]);
  assert.ok(turnInput, "turn/start foi chamado");
  assert.equal(turnInput[0].type, "text");
  assert.match(turnInput[0].text, /^Resuma o contrato/);
  assert.match(turnInput[0].text, /\.codex-uploads\/contrato\.pdf/);
  assert.deepEqual(
    JSON.parse(JSON.stringify(turnInput.filter((i) => i.type === "localImage"))),
    [{ type: "localImage", path: "/cache/foto.png" }],
  );
});
