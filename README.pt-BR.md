# Codex Termux UI

Frontend web local (PWA, mobile-first) para o **Codex CLI rodando no Termux**.
Em vez de raspar a tela do terminal, ele fala com o `codex app-server` — a
mesma interface JSON-RPC que alimenta a extensão do VS Code — então você tem:

- lista de conversas (as mesmas do CLI, via `thread/list`) e retomada (`thread/resume`);
- streaming da resposta, comandos com saída ao vivo, diffs de arquivos e plano do turno;
- **aprovações na tela** (comando, alteração de arquivo, permissões extras, perguntas do Codex);
- direcionar o turno em andamento (steer), parar (interrupt), `/compact` e `/review`;
- seletores de projeto (cwd), modelo, esforço, política de aprovação e sandbox;
- atalhos de teclado (Ctrl+K buscar, Alt+N nova, Ctrl+. parar, Alt+C copiar última resposta, Ctrl+/ configurações, Esc fechar), snippets rápidos ⚡ editáveis, exportar conversa em Markdown, copiar última resposta e manter a tela acesa;
- temas (automático/claro/escuro/meia-noite/papel/floresta/uva) e syntax highlight no prompt (blocos de código, `código`, @arquivo, $skill, /comando) e nos blocos das respostas;
- painel de uso e créditos (📊: janelas de limite com % e renovação, saldo de créditos, resets disponíveis, tokens totais/diários e uso da conversa atual);
- painel git (⎇: branch, arquivos alterados, stat e diff);
- **terminal integrado** (`>_`, estilo VS Code): xterm.js com PTY de verdade
  (via python3, se houver; sem ele, modo reduzido), cores e programas
  interativos; arraste a alça acima dele para redimensionar (altura salva,
  clique duplo restaura o padrão);
- imagens geradas pelo Codex exibidas no chat, com visualizador em tela
  cheia e download nativo; cards de comando colapsáveis;
- fila de prompts enquanto um turno roda, projetos recentes, skills clicáveis, status dos servidores MCP e renomear/fork/arquivar conversa, com aba Arquivadas para desarquivar;
- conversas fixadas, grupos Principais/Específicas no topo (📌 Fixadas / Recentes, pelo menu ⋮ ou clique direito, salvo no aparelho); abertura rápida (últimos 30 turnos primeiro, anteriores sob demanda) e cache de conversas já abertas;
- painel **Sobre** (ℹ no rodapé do menu lateral) com a versão instalada e o changelog completo, também em [CHANGELOG.md](CHANGELOG.md);
- notificação ao concluir turno / pedir aprovação (🔔 nas configurações, só com a aba em segundo plano; título da aba + vibração como reforço);
- ditado por voz em pt-BR (🎤, Web Speech API do navegador; texto entra ao vivo no composer);
- menção a arquivos com `@` (busca fuzzy no projeto, setas + Enter, igual ao CLI);
- anexo de arquivos (📎, colar da área de transferência ou arrastar; até 4 por mensagem): imagens (até 12 MB cada) vão ao Codex como `localImage`; qualquer outro arquivo (até 25 MB) é salvo em `.codex-uploads/` dentro do projeto e referenciado no prompt para o Codex ler;
- redesign visual estilo Muse web: tela inicial com saudação e sugestões,
  composer em pílula e indicador de pensamento animado;
- abas de terminal (vários shells), explorador de arquivos com visualização
  e menção `@`, paleta de comandos, tabelas markdown, botão copiar código, busca na conversa, fonte ajustável, commit pelo painel Git (Ctrl+Shift+P);
- sem selecionar nada, vale o seu `~/.codex/config.toml` e o login que você já usa no CLI.

Zero dependências npm: só Node ≥ 18 (xterm.js vendorizado; python3 é
opcional, para o PTY do terminal). Nenhum túnel público é criado.


![Codex Termux UI — demo com dados fictícios](docs/screenshot.png)
## Instalar no Termux

Pré-requisitos: Node e o Codex CLI funcionando (`codex --version`, `codex login`).

### Opção 1 — clone (recomendado, atualização fácil)

```bash
pkg install nodejs git    # se ainda não tiver
git clone https://github.com/ccesargarcia/codex-termux-ui.git
cd codex-termux-ui
bash install.sh
```

Para atualizar depois: `git pull && bash install.sh` — a UI aberta detecta a
nova versão e oferece reiniciar com um clique, sem matar o processo.

### Opção 2 — tarball da release

Baixe o `.tar.gz` de código-fonte da
[última release](https://github.com/ccesargarcia/codex-termux-ui/releases) e:

```bash
cd ~/Downloads            # onde você salvou o .tar.gz
tar -xzf codex-termux-ui-*.tar.gz
cd codex-termux-ui-*
bash install.sh
```

Nos dois casos, o `install.sh` copia para `~/.local/share/codex-termux-ui` e
cria o comando `codex-ui` em `~/.local/bin` (garanta que ele está no `PATH`).

## Usar

```bash
cd ~/seu-projeto
termux-wake-lock          # recomendado: evita o Android matar o processo
codex-ui
```

Ele imprime uma URL com token, por exemplo
`http://127.0.0.1:18924/?token=...`. Abra no navegador do celular, e se
quiser use "Adicionar à tela inicial" para virar um app (PWA).

Mantenha a sessão do Termux aberta e desative a otimização de bateria do
Termux nas configurações do Android. Se o Android matar o processo, rode
`codex-ui` de novo — as conversas continuam lá, porque quem guarda o
histórico é o próprio Codex (`~/.codex/sessions`).

Opções: `codex-ui --port 18924 --cwd ~/projeto --codex-bin /caminho/do/codex`.
`--allow-lan` + `--host 0.0.0.0` expõe na rede local (só com o token, mas
pense bem: quem tem o token controla o Codex com acesso aos seus arquivos).

## Segurança

- Escuta só em `127.0.0.1` por padrão; nenhum túnel (Cloudflare etc.) é aberto.
- Todas as rotas `/api/*` exigem um token local persistente
  (`~/.config/codex-termux-ui/token`, permissão 600).
- Só métodos RPC de uma allowlist são encaminhados ao app-server
  (nada de `fs/*`, `config/value/write`, `command/exec` direto).
- Aprovações continuam sendo decisão sua, na tela, como no CLI.

## Comandos no composer

`/new` · `/resume` · `/compact` · `/review [instruções]` · `/status` · `/help`.
Qualquer outro texto é prompt para o Codex (inclusive `$nome-da-skill`).
Enter envia, Shift+Enter quebra linha. Com um turno rodando, enviar
direciona o turno atual (steer) e o botão **Parar** interrompe.

## Limitações

- Arquivos anexados que não são imagem ficam salvos no projeto (pasta `.codex-uploads/`, nome sanitizado, sem sobrescrever) e o Codex os lê do disco; arquivos já existentes no projeto também podem ir por menção `@caminho` no prompt.
- Ditado depende do navegador expor reconhecimento de voz (Chrome Android/DeX sim); sem suporte, use o microfone do teclado. O áudio é processado pelo serviço de voz do navegador, não pelo Codex.
- Pedidos exóticos do servidor (elicitation MCP, attestation) aparecem como
  cartão genérico com opção de recusar.
- O `app-server` é marcado como experimental pela OpenAI; se uma atualização
  do CLI mudar o protocolo, gere o schema da sua versão com
  `codex app-server generate-ts --out /tmp/schema` para conferir os campos.
- Se o seu `codex` no Termux é um fork/build específico e o subcomando
  `app-server` não existir nele, a UI mostra o erro do processo — me mande a
  saída de `codex app-server --help` que a gente adapta (fallback seria
  `codex exec --json` + `exec resume`, sem aprovações interativas).

## Desenvolvimento

```bash
npm test   # smoke test com mock do app-server (sem rede, sem custo)
```

Estrutura: `server.mjs` (ponte HTTP/SSE ⇄ JSON-RPC stdio + página inicial),
`public/app.js` + `public/styles.css` (UI), `test/` (mock + smoke).
