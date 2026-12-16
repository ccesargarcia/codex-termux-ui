#!/usr/bin/env bash
# Instala a Codex Termux UI em ~/.local/share e cria o comando `codex-ui`.
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.local/share/codex-termux-ui"
BIN_DIR="$HOME/.local/bin"

command -v node >/dev/null || { echo "Node não encontrado. Rode: pkg install nodejs"; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || { echo "Node $NODE_MAJOR é antigo; a UI precisa de Node >= 18. Rode: pkg upgrade nodejs"; exit 1; }
command -v codex >/dev/null || echo "Aviso: 'codex' não está no PATH. A UI vai avisar ao abrir; instale o Codex CLI ou use --codex-bin."

rm -rf "$DEST/public"
mkdir -p "$DEST/public" "$BIN_DIR"
cp "$SRC/server.mjs" "$SRC/package.json" "$SRC/README.md" "$SRC/terminal-pty.py" "$DEST/"
cp -r "$SRC"/public/. "$DEST/public/"

cat > "$BIN_DIR/codex-ui" <<'EOF'
#!/usr/bin/env bash
exec node "$HOME/.local/share/codex-termux-ui/server.mjs" "$@"
EOF
chmod +x "$BIN_DIR/codex-ui"

echo "Instalado. Uso:"
echo "  cd ~/seu-projeto && codex-ui"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "Aviso: $BIN_DIR não está no PATH. Adicione ao ~/.bashrc:"
     echo "  export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
esac
