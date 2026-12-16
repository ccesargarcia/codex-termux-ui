# Contributing

Thanks for helping! This project is intentionally small and dependency-free.

## Ground rules

- **Zero runtime dependencies.** Node ≥ 18 standard library only, vanilla
  HTML/CSS/JS on the client. Please don't add build steps or frameworks.
- **Security first.** The bridge must keep listening on loopback by default,
  keep the token check on every `/api/*` route, and keep the RPC allowlist
  minimal. Changes that widen access need a clear justification.
- **Tests before delivery.** Run `npm test` (unit + smoke). New behavior and
  bug fixes should come with a regression test in `test/unit.mjs` or
  `test/smoke.mjs`.
- **i18n is welcome.** The UI is currently pt-BR; extracting strings and
  adding locales (starting with English) is a great first contribution.

## Workflow

1. Fork, branch from `main`.
2. Make the change, run `npm test`.
3. Open a PR describing what changed and how you tested it (device/browser
   details help a lot: Termux version, Chrome/Samsung Internet, DeX or not).

## Reporting bugs

Include: what you tapped/typed, what happened, what you expected, a
screenshot if possible, and your `codex --version` / `node -v`.
