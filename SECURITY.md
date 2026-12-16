# Security

Codex Termux UI gives a web page control over a local Codex session, so treat
the printed URL/token like a password.

- Default bind is `127.0.0.1`. `--allow-lan` exposes the UI to your network
  over plain HTTP; only use it on networks you fully trust.
- The token is stored in `~/.config/codex-termux-ui/token` (mode 600).
  Delete that file and restart to rotate it.
- Only an allowlist of `codex app-server` RPC methods is forwarded.

Found a vulnerability? Please open a GitHub issue with the details needed to
reproduce it, without publishing anyone's token or personal data.
