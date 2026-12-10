# Visão geral e arquitetura

O repositório tem **três camadas**:

1. **A biblioteca `use-acp`** (`src/`), publicada no npm: hooks React que conectam uma interface a um agente ACP por WebSocket.
2. **O demo** (`demo/`): uma aplicação Vite + React que usa a biblioteca. Junto com ela vêm os processos Node que o demo precisa: os hubs, os agentes próprios (agy, Teams, Software Factory) e os daemons (connector do Newio, worker do Kanban).
3. **O backend** (`backend/`): Express + Postgres, que guarda tudo o que precisa sobreviver a uma recarga. Isso inclui a observability, os runs do factory, o kanban e o Newio inteiro.

Tudo roda **numa só máquina, em loopback**. Não há autenticação real: a conta do Newio é um cabeçalho que o navegador manda. O plano de produção ([09-producao-aws](../09-producao-aws/README.md)) parte dessa premissa.

## Páginas deste tópico

| Página | Conteúdo |
|---|---|
| [Processos e portas](processos-e-portas.md) | Cada processo, a porta em que escuta e com quem fala |
| [Como rodar](como-rodar.md) | Instalação, variáveis de ambiente e ordem de subida |
| [A sessão tmux `av`](sessao-av.md) | `scripts/av.sh`: sobe os dez processos numa janela do tmux, na ordem certa |
| [Dados](dados.md) | O Postgres por área (tabelas e views), os arquivos locais e o `localStorage` |
| [Fluxos principais](fluxos-principais.md) | Os quatro caminhos de ponta a ponta: chat, factory, kanban e Newio |

## O sistema num diagrama

```mermaid
flowchart TB
  subgraph nav["Navegador"]
    ui["Demo React<br/>(Vite :5173, base /use-acp/)"]
  end

  subgraph hubs["Hubs ACP (demo/hub, um por porta)"]
    h3003["3003 Claude Code"]
    h3005["3005 Codex"]
    h3006["3006 OpenCode"]
    h3007["3007 Antigravity (agy)"]
    h3008["3008 Agents Teams"]
    h3009["3009 Software Factory"]
    h8000["8000 Custom Harness"]
  end

  subgraph daemons["Daemons Node"]
    conn["Connector Newio<br/>pnpm newio:connector"]
    worker["Kanban worker<br/>pnpm kanban:worker"]
  end

  backend["Backend Express :3010<br/>/api/*"]
  db[("Postgres :5434<br/>docker compose")]

  ui -- "WebSocket ACP" --> hubs
  ui -- "HTTP /api (proxy do Vite)" --> backend
  ui -. "SSE /api/newio/stream" .- backend
  backend --> db

  h3008 -- "membros: WebSocket ACP" --> h3003
  h3008 -.-> h3006
  h3009 -- "papéis do roster: WebSocket ACP" --> h3003
  h3009 -.-> h3005
  h3009 -- "trace dos runs: POST /api/factory/ingest" --> backend

  conn -- "REST + SSE /api/newio/daemon" --> backend
  conn -- "um processo ACP por agente" --> agentes["Agentes do Newio<br/>(claude, codex, opencode…)"]
  worker -- "REST /api/kanban/worker" --> backend
  worker -- "WebSocket ACP" --> h3009
  worker -- "chooser: WebSocket ACP" --> h3003
```

As linhas tracejadas entre hubs mostram que o Teams e o Factory podem usar qualquer agente, conforme o time ou o roster escolhido. O roster padrão do factory (`claude`) usa só o hub 3003.

## Estrutura do repositório

| Pasta | O que tem |
|---|---|
| `src/` | A biblioteca `use-acp`: `hooks/use-acp-client.ts`, `client/acp-client.ts`, `client/hub.ts`, `connection/websocket-manager.ts`, a store zustand (`state/`) e `observability.ts` |
| `demo/` | O demo. `acp-demo.tsx` é a casca, com o chat e a troca de telas. `components/` e `hooks/` são de React e `lib/` tem a lógica pura e testada |
| `demo/hub/` | O servidor que põe um agente ACP atrás de um WebSocket |
| `demo/agy-acp/`, `demo/teams-acp/`, `demo/software-factory-acp/` | Agentes ACP escritos aqui: a ponte para o Antigravity, o Agents Teams e o Software Factory |
| `demo/newio-connector/` | O daemon que roda os agentes do Newio, e o servidor MCP com as ferramentas deles |
| `demo/kanban-worker/` | O daemon que executa os cards do kanban no Software Factory |
| `backend/` | O pacote `use-acp-backend`: `src/routes/` (rotas por área), `src/queries/`, `src/newio/` (regras do Newio), `src/kanban/` e `migrations/` (SQL numerado, aplicado ao subir) |
| `examples/langchain-memory/` | Exemplos de memória, sessões e histórico com LangChain, separados do demo |
| `scripts/` | `av.sh`, que sobe o ambiente inteiro na sessão tmux `av`, e `test-connection.ts`, que testa a conexão com um agente |
| `docs/` | Esta documentação |

## As telas do demo

O demo é uma única página. A tela atual vem do **hash da URL**, então toda tela é um link e o botão voltar funciona.

| Tela | Rota | Onde está |
|---|---|---|
| Chat | sem hash (padrão) | `demo/acp-demo.tsx` |
| Observability | estado local, lembrado no `localStorage` | `demo/components/observability/` |
| Software Factory | `#/factory`, `#/factory/<run>`, `#/factory/<run>/<fase>` | `demo/components/software-factory-view.tsx` |
| Kanban | `#/kanban`, `#/kanban/<card>` | `demo/components/kanban/` |
| Newio | `#/newio`, `#/newio/c/<conversa>`, `#/newio/contacts`, `#/newio/agents/…`, `#/newio/settings` | `demo/components/newio/` |
| Peek (Newio) | `#/newio/peek/<agente>`, que abre numa janela própria | `demo/components/newio/` |

A escolha entre as telas está em `demo/acp-demo.tsx`, em `activeView`. A ordem é: o hash do factory vence, depois o do kanban, depois o do Newio, e então a tela lembrada (chat ou observability).

## Princípios que aparecem em todo o código

- **Lógica pura em `lib/`, com testes.** Componentes React e hooks só ligam as peças.
- **O código é a fonte da verdade.** Os planos em `demo/*-PLAN.md` registram como cada parte foi construída.
- **Os processos não compartilham memória.** Falam entre si por ACP (WebSocket) ou por HTTP com o backend. O estado que precisa durar fica no Postgres ou em arquivos de sessão.
- **Isolamento entre áreas.** O Newio não muda as pastas de trabalho dos outros setups (factory, harness, teams, hubs). O kanban é só cliente do factory e não altera o código dele.
