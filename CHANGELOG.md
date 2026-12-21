# Changelog

Todas as versões relevantes da Codex Termux UI.

## v3.2.0 — 2026-12-21

- Anexo de qualquer arquivo (PDF, texto, código, dados… até 25 MB): o arquivo é salvo em `.codex-uploads/` dentro do projeto selecionado e referenciado no prompt para o Codex ler; imagens continuam como anexo nativo (até 12 MB). Nome sanitizado, sem sobrescrever arquivos existentes e sem sair da pasta do projeto.

## v3.1.2 — 2026-12-18

- Texto em streaming sem piscar: animação só na primeira exibição

## v3.1.1 — 2026-12-18

- Cache de conversas abertas: voltar a uma conversa é instantâneo

## v3.1.0 — 2026-12-18

- Abertura rápida: últimos 30 turnos primeiro, anteriores sob demanda

## v3.0.2 — 2026-12-18

- Menu lateral acima da barra superior e aviso ao carregar conversa

## v3.0.1 — 2026-12-18

- Barra superior fixa ao rolar a conversa

## v3.0.0 — 2026-12-18

- Conversas em grupos na lateral: Principais e Específicas (menu ⋮ move entre elas)

## v2.9.5 — 2026-12-17

- Aviso de nova versão instalada traduzido

## v2.9.4 — 2026-12-17

- Opções de aprovação traduzidas (always ask / when requested / never ask)

## v2.9.3 — 2026-12-17

- Configurações traduzidas: tela acesa, atalhos, notificações e nota do modelo

## v2.9.2 — 2026-12-17

- Chip de uso traduzido já na abertura e ao trocar o idioma

## v2.9.1 — 2026-12-17

- Restos do painel de uso traduzidos: plano, limite, sem créditos, tokens por dia

## v2.9.0 — 2026-12-17

- Auditoria completa de tradução: mensagens, status e avisos em inglês

## v2.8.7 — 2026-12-17

- Painel de uso e créditos inteiro em inglês ao trocar o idioma

## v2.8.6 — 2026-12-17

- Chip de uso traduzido (usage) ao trocar o idioma

## v2.8.5 — 2026-12-17

- Dicionário inglês completado: Fixadas/Recentes, busca, + Nova, plano e status conectado

## v2.8.4 — 2026-12-17

- Tradução persiste no refresh: título, Fixadas e Recentes reaplicados após o boot

## v2.8.3 — 2026-12-17

- Correção do erro 't is not a function' na lista de conversas

## v2.8.2 — 2026-12-17

- Home (boas-vindas e sugestões) e seções Fixadas/Recentes também em inglês

## v2.8.1 — 2026-12-17

- Correção da tradução: trocar idioma não destrói os seletores e o idioma persiste no refresh

## v2.8.0 — 2026-12-17

- Inglês também nas mensagens dinâmicas principais (status, aprovações, boas-vindas)
- Screenshot demo atualizado com o visual atual

## v2.7.1 — 2026-12-17

- Inglês completo nos rótulos da interface ao trocar o idioma

## v2.7.0 — 2026-12-17

- Rodada estrutural: utilitários puros em public/utils.js
- Inglês opcional nas configurações (rótulos principais)
- Teste e2e contra o servidor real: HTML, assets, commit Git e buffer do terminal

## v2.6.0 — 2026-12-17

- Tabelas markdown renderizadas e botão Copiar nos blocos de código
- Token removido da URL após salvar; fila com botão de tentar de novo
- Buffer do terminal reenviado ao reconectar; busca na conversa (Ctrl+F)
- Tamanho de fonte ajustável, aviso de release nova e commit pelo painel Git

## v2.5.5 — 2026-12-17

- Fim do deslocamento horizontal: conteúdo longo quebra dentro da tela

## v2.5.4 — 2026-12-17

- Fechar a última aba do terminal fecha o painel inteiro, sem caixa vazia residual

## v2.5.3 — 2026-12-17

- Aba de terminal encerrada ganha aviso e botão de reiniciar; some a caixa vazia acima do terminal

## v2.5.2 — 2026-12-17

- Tela inicial compacta no celular, sem barra de rolagem na home

## v2.5.1 — 2026-12-17

- Correção do erro 'usageSeq before initialization' que impedia carregar as conversas

## v2.5.0 — 2026-12-17

- Abas de terminal: vários shells ao mesmo tempo
- Explorador de arquivos do projeto com visualização e menção @
- Paleta de comandos (Ctrl+Shift+P): ações, conversas e arquivos

## v2.4.0 — 2026-12-17

- Redesign visual estilo Muse web: tela inicial com saudação e sugestões, composer em pílula, respostas mais limpas e indicador de pensamento animado

## v2.3.0 — 2026-12-16

- Formulário para pedidos de servidores MCP (elicitation), com Enviar/Recusar/Cancelar
- Correção do vazamento horizontal dos cartões de aprovação no celular

## v2.2.1 — 2026-12-16

- Ajustes responsivos para celular: topo compacto, painéis e terminal adaptados

## v2.2.0 — 2026-12-16

- Versão e changelog dentro da ferramenta (botão no menu lateral)

## v2.1.0 — 2026-12-16

- Conversas fixadas no topo (📌 Fixadas / Recentes)
- Terminal redimensionável arrastando a alça, altura salva

## v2.0.0 — 2026-12-16

- Terminal estilo VS Code: xterm.js com PTY real, resize e programas interativos

## v1.9.1 — 2026-12-16

- Correção do erro ao abrir o terminal e da detecção de atualização

## v1.9.0 — 2026-12-16

- Terminal integrado (primeira versão)

## v1.8.0 — 2026-12-16

- Detecção de nova versão instalada com reinício em um clique, sem matar o processo

## v1.7.0 — 2026-12-16

- Cards de comando colapsáveis

## v1.6.0 — 2026-12-16

- Aba Arquivadas com desarquivar

## v1.5.0 — 2026-12-16

- Menu de contexto nas conversas (⋮ / clique direito)

## v1.4.0 — 2026-12-16

- Visualizador de imagem em tela cheia com download nativo

## v1.3.1 — 2026-12-16

- Imagens geradas pelo Codex exibidas no chat

## v1.3.0 — 2026-12-16

- Auditoria geral de bugs + suíte de testes unitários antes de cada entrega

## v1.2.1 — 2026-12-16

- Aprovações sempre visíveis, com botões fixos

## v1.2.0 — 2026-12-16

- Atalhos de teclado, snippets ⚡, exportar conversa, manter tela acesa

## v1.1.1 — 2026-12-16

- Correção do texto invisível no prompt em temas escuros

## v1.1.0 — 2026-12-16

- 7 temas e syntax highlight no prompt

## v1.0.0 — 2026-12-16

- Painel de uso e créditos, painel git, fila de prompts, skills e MCP

## v0.5.0 — 2026-12-16

- Ditado por voz em pt-BR e notificações de conclusão/aprovação

## v0.3.0 — 2026-12-16

- Menção a arquivos com @ (busca fuzzy)

## v0.2.1 — 2026-12-16

- Anexo de imagens funcionando no Samsung DeX

## v0.1.0 — 2026-12-16

- Primeira versão: conversas, streaming, aprovações na tela
