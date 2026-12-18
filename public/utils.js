// Utilitários puros da UI (sem DOM): escape, markdown enxuto e highlight.
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Markdown enxuto e seguro (tudo escapado antes): fences, código inline,
// negrito, links http(s), títulos, listas e parágrafos.
function md(text) {
  const blocks = String(text ?? "").split(/```/);
  let html = "";
  blocks.forEach((block, i) => {
    if (i % 2 === 1) {
      const nl = block.indexOf("\n");
      const code = nl >= 0 ? block.slice(nl + 1) : block;
      html += `<div class="code-wrap"><button type="button" class="copy-code" title="Copiar código">Copiar</button><pre><code>${highlightCode(code.replace(/\n$/, ""))}</code></pre></div>`;
      return;
    }
    for (const para of block.split(/\n{2,}/)) {
      const lines = para.split("\n").filter((l) => l.trim() !== "");
      if (!lines.length) continue;
      if (lines.length >= 2 && lines[0].includes("|") && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[1]) && lines[1].includes("-")) {
        const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        const head = cells(lines[0]);
        const rows = lines.slice(2).map(cells);
        html += `<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${head.map((_, i) => `<td>${inline(r[i] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      } else if (lines.every((l) => /^\s*[-*] /.test(l))) {
        html += "<ul>" + lines.map((l) => `<li>${inline(l.replace(/^\s*[-*] /, ""))}</li>`).join("") + "</ul>";
      } else if (lines.every((l) => /^\s*\d+[.)] /.test(l))) {
        html += "<ol>" + lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)] /, ""))}</li>`).join("") + "</ol>";
      } else if (/^#{1,4} /.test(lines[0]) && lines.length === 1) {
        html += `<p><strong>${inline(lines[0].replace(/^#{1,4} /, ""))}</strong></p>`;
      } else {
        html += `<p>${lines.map(inline).join("<br>")}</p>`;
      }
    }
  });
  return html || "<p></p>";
}
function inline(s) {
  // Código inline primeiro, para ** e []() dentro dele não virarem markup.
  return String(s ?? "").split(/(`[^`]+`)/g).map((part) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 1) {
      return `<code>${esc(part.slice(1, -1))}</code>`;
    }
    return esc(part)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  }).join("");
}


const SYN_KEYWORDS = "const|let|var|function|return|if|else|elif|for|while|class|extends|new|await|async|import|from|export|def|lambda|None|True|False|true|false|null|undefined|nil|try|catch|finally|throw|raise|switch|case|break|continue|in|of|typeof|instanceof|public|private|protected|static|void|int|float|double|string|bool|boolean|fn|mut|impl|struct|enum|match|use|pub|go|defer|package|func|echo|then|fi|do|done|local|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|JOIN|CREATE|TABLE";
function highlightCode(code) {
  const re = new RegExp(
    "(\\/\\/[^\\n]*|#[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/|<!--[^]*?-->)"
    + "|(\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'|`(?:\\\\.|[^`\\\\])*`)"
    + "|\\b(\\d[\\d_]*(?:\\.\\d+)?)\\b"
    + `|\\b(${SYN_KEYWORDS})\\b`
    + "|([A-Za-z_$][\\w$]*)(?=\\s*\\()", "g");
  let out = "";
  let last = 0;
  for (const m of code.matchAll(re)) {
    out += esc(code.slice(last, m.index));
    const cls = m[1] ? "syn-comment" : m[2] ? "syn-string" : m[3] ? "syn-number"
      : m[4] ? "syn-keyword" : "syn-func";
    out += `<span class="${cls}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(code.slice(last));
}
