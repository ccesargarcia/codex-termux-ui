# Codex Termux UI

A local web frontend (mobile-first PWA) for the **Codex CLI running on Termux**
(Android). Instead of scraping the terminal, it talks to `codex app-server` —
the same JSON-RPC interface that powers the VS Code extension — so you get a
real UI for the same login, config (`~/.codex/config.toml`) and history you
already use in the CLI.

> The UI is currently in Brazilian Portuguese. Internationalization
> contributions are very welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
> Documentação em português: [README.pt-BR.md](README.pt-BR.md).

![Codex Termux UI — demo with fictional data](docs/screenshot.png)

## Features

- Conversation list (same threads as the CLI) with resume, rename, fork,
  pin-to-top (📌 Pinned / Recent sections), Main / Specific sidebar groups,
  archive/unarchive with an archived tab, search and pagination; opening a
  conversation renders the last 30 turns first (earlier turns on demand) and
  already-opened conversations are cached for instant return
- Streaming replies, live command output, file diffs, turn plan
- **On-screen approvals** (commands, file changes, extra permissions,
  questions from Codex) with sticky action buttons
- Steer a running turn, interrupt, `/compact`, `/review`, prompt queue
- Project (cwd), model, effort, approval policy and sandbox selectors
- **Usage & credits panel**: rate-limit windows with reset times, credit
  balance, reset credits, lifetime/daily tokens, per-thread token usage
- Git panel (branch, changed files, stat, full diff)
- **Integrated terminal** (`>_`): VS Code-style xterm.js with a real PTY
  (via python3 stdlib when available; falls back gracefully without it),
  colors and interactive programs; drag the handle above it to resize
  (height is saved, double-click restores the default)
- Generated images rendered inline with a fullscreen viewer and native
  download; collapsible command cards
- `@file` mentions with fuzzy search, attachments (paste/drag, up to 4 per
  message): images go to Codex natively (up to 12 MB each); any other file
  (up to 25 MB) is saved into the project's `.codex-uploads/` folder and
  referenced in the prompt so Codex reads it from disk
- Voice dictation (Web Speech API)
- Themes (auto/light/dark/midnight/paper/forest/grape) and syntax
  highlighting in the composer and in code blocks
- Keyboard shortcuts (Ctrl+K search, Alt+N new, Ctrl+. stop, Alt+C copy last
  answer, Ctrl+/ settings, Esc close), editable prompt snippets, export
  conversation as Markdown, completion notifications, keep-screen-awake
- Muse web-style redesign: welcome screen with suggestions, pill composer,
  animated thinking indicator
- Terminal tabs (multiple shells), project file explorer with preview and
  `@` mention, command palette, markdown tables, copy-code buttons, in-conversation search, adjustable font size, git commit from the panel (Ctrl+Shift+P)
- Recent projects, clickable skills, MCP server status
- **About panel** (ℹ in the sidebar footer): installed version and the full
  changelog, also kept in [CHANGELOG.md](CHANGELOG.md)

Zero npm dependencies: Node ≥ 18 only (xterm.js is vendored; python3 is
optional, for the terminal PTY). No public tunnel is created.

## Install (Termux)

Prerequisites: Node and a working Codex CLI (`codex --version`, `codex login`).

### Option 1 — clone (recommended, easy updates)

```bash
pkg install nodejs git   # if needed
git clone https://github.com/ccesargarcia/codex-termux-ui.git
cd codex-termux-ui
bash install.sh
```

To update later: `git pull && bash install.sh` — the open UI detects the new
version and offers a one-click restart, no need to kill the process.

### Option 2 — release tarball

Download the source `.tar.gz` from the
[latest release](https://github.com/ccesargarcia/codex-termux-ui/releases),
then:

```bash
tar -xzf codex-termux-ui-*.tar.gz
cd codex-termux-ui-*
bash install.sh
```

Either way, `install.sh` copies the app to `~/.local/share/codex-termux-ui`
and creates a `codex-ui` command in `~/.local/bin` (make sure it is on your
`PATH`).

## Use

```bash
cd ~/your-project
termux-wake-lock   # recommended, plus disable battery optimization for Termux
codex-ui
```

Open the printed local URL (it carries a local token) in your phone browser.
It works great in Samsung DeX or as an installed PWA.

Options: `codex-ui [--port 18924] [--cwd ~/project] [--codex-bin codex] [--allow-lan]`

## Security model

- Listens on `127.0.0.1` only, unless you explicitly pass `--allow-lan`
  (not recommended: anyone with the token controls Codex on your device).
- Every `/api/*` route requires a persistent local token (stored with mode
  600 in `~/.config/codex-termux-ui/token`).
- Only an allowlist of app-server RPC methods is forwarded — no config
  writes, no direct filesystem RPC, no `command/exec`.
- Uploaded images live in `~/.cache/codex-termux-ui/uploads` and are served
  back only from that directory, with the token.
- Other uploaded files are written only into the selected project's
  `.codex-uploads/` folder, with a sanitized name and never overwriting an
  existing file.

## Development

```bash
npm test        # unit tests (node:test) + smoke test against a mock app-server
node server.mjs --port 18924 --cwd ~/your-project
```

## Disclaimer

This is an unofficial community project, not affiliated with OpenAI.
"Codex" is a trademark of its respective owner.

## License

[MIT](LICENSE)
