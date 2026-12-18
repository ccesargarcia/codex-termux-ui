# Plano v2.7.0 — rodada estrutural

## Objetivo
Reduzir bugs de estado/layout e abrir a UI para a comunidade, sem build e sem dependências.

## Escopo
1. Extrair utilitários puros (esc, markdown, inline, highlightCode) de `public/app.js`
   para `public/utils.js`, carregado antes do app e coberto pelos testes unitários.
2. Inglês opcional: seletor de idioma nas configurações (pt-BR padrão / English)
   traduzindo os rótulos principais da interface via dicionário.
3. Teste e2e (`test/e2e.mjs`) contra o servidor real com mock do Codex:
   HTML/ids essenciais, assets, commit pelo painel Git em repo temporário e
   replay do buffer do terminal ao reconectar no SSE.
4. Entrega completa: testes verdes, changelog, READMEs, tarball e release.

## Fora de escopo
- Reescrever a UI em framework ou adicionar build.
- Traduzir mensagens dinâmicas do Codex (conteúdo do agente).
