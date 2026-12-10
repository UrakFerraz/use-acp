# Processos e portas

Num ambiente completo rodam **dez ou mais processos**, todos na mesma máquina e em loopback (`127.0.0.1`). Esta página diz o que cada um faz, em que porta escuta e com quem fala.

## Tabela de processos

| Processo | Porta | Comando | Fala com |
|---|---|---|---|
| **Vite (demo)** | 5173 (`/use-acp/`) | `pnpm dev` | Serve o React. Repassa `/api` para o backend (`vite.config.ts`) |
| **Backend** | 3010 | `pnpm backend:dev` (`node --watch`) | Postgres. Aplica as migrations ao subir |
| **Postgres** | 5434 → 5432 no container | `pnpm db:up` (`docker compose`) | — |
| **Hub Claude Code** | 3003 | `node demo/hub/cli.ts --port 3003 -- npx @agentclientprotocol/claude-agent-acp` | O processo `claude-agent-acp` |
| **Hub Codex** | 3005 | `… --port 3005 -- npx @agentclientprotocol/codex-acp@1.13.0` | O processo `codex-acp` |
| **Hub OpenCode** | 3006 | `… --port 3006 -- opencode acp` | O processo `opencode acp` |
| **Hub Antigravity (agy)** | 3007 | `… --port 3007 -- node demo/agy-acp/index.ts --workspace $PWD` | A ponte `agy-acp`, que roda o binário `agy` (`AGY_BIN`) |
| **Hub Agents Teams** | 3008 | `… --port 3008 --guard agents-teams -- node demo/teams-acp/index.ts --workspace $PWD` | O supervisor, que abre conexões com os hubs dos membros |
| **Hub Software Factory** | 3009 | `… --port 3009 --guard software-factory -- node demo/software-factory-acp/index.ts --workspace $PWD` | Os hubs dos papéis do roster, e o backend (`/api/factory/ingest`, `/api/observability/events`) |
| **Custom Harness** | 8000 | O seu próprio agente | Livre |
| **Connector Newio** | — (cliente) | `pnpm newio:connector` | O backend (`/api/newio/daemon`). Roda os agentes do Newio como processos filhos |
| **Kanban worker** | — (cliente) | `pnpm kanban:worker` | O backend (`/api/kanban/worker`), o hub 3009 e o hub do chooser (3003) |

Para subir todos eles de uma vez, numa sessão tmux, use `scripts/av.sh` ([A sessão tmux `av`](sessao-av.md)).

A lista de agentes que o demo mostra está em `demo/lib/agents.ts`, com nome, porta e comando. Um hub do Gemini na porta 3004 está comentado lá.

## O hub

Todo agente que o navegador usa passa por um hub (`demo/hub`). O hub é um servidor HTTP com WebSocket que:

- inicia o agente como processo filho, num grupo de processos próprio (`demo/hub/spawn.ts`), falando JSON por linha pelo stdin e stdout;
- responde `GET /status`, com o comando do agente, as conexões efêmeras e os clientes persistentes com suas sessões;
- roda um [guardião de processos](../02-harness/guardian.md) que vigia o que o Software Factory e o Agents Teams iniciam sob o agente dele, e responde em `/guardian`;
- imprime no terminal todo o tráfego de cada conexão, a menos que receba `--quiet`.

O hub tem **dois modos**, conforme a conexão diz ou não quem é o cliente:

```mermaid
flowchart TD
  conn["Nova conexão WebSocket"] --> q{"Subprotocolo<br/>acp.client.&lt;id&gt;?"}
  q -- "não" --> eph["Modo efêmero<br/>um processo por conexão"]
  eph --> close1["Conexão fecha → processo morre"]
  q -- "sim" --> known{"Já existe processo<br/>para esse id?"}
  known -- "sim" --> reattach["Reanexa ao processo existente<br/>(substitui a conexão antiga)"]
  known -- "não" --> spawn["Inicia processo para o id"]
  reattach --> pers["Modo persistente"]
  spawn --> pers
  pers --> close2["Conexão fecha → processo continua"]
  close2 --> idle{"Ninguém reanexou em<br/>--idle-ttl (padrão 24h)?"}
  idle -- "sim" --> reap["Processo encerrado"]
  idle -- "não" --> pers
```

| Quem conecta | Modo | Por quê |
|---|---|---|
| A tela de chat (navegador) | **Persistente** | Recarregar a página não pode matar um turno nem um run do factory em andamento |
| Membros do Agents Teams, papéis do Software Factory, kanban worker e chooser | **Efêmero** | Cada um abre sua própria conexão e quer um processo só seu. Quando a conexão fecha, o trabalho daquele processo acabou |

No modo persistente, o hub também:

- reescreve os ids das requisições;
- responde o `initialize` repetido;
- guarda os *session updates* de cada sessão e responde `session/load` com eles;
- guarda o resultado de um turno que terminou sem página conectada, que a página pega depois com o método `_use-acp/await_turn`.

Os detalhes ficam no tópico [Harness](../02-harness/README.md) e em `demo/KEEP-ALIVE-PLAN.md`.

## Quem fala com quem

```mermaid
flowchart LR
  subgraph browser["Navegador :5173"]
    chat["Chat"]
    obs["Observability"]
    fac["Software Factory (tela)"]
    kan["Kanban (tela)"]
    nio["Newio (tela)"]
  end

  chat -- "ACP persistente" --> hubs["Hubs 3003–3009, 8000"]
  chat -- "POST /api/observability/events" --> api["Backend :3010"]
  obs -- "GET /api/observability/*" --> api
  fac -- "GET /api/factory/*" --> api
  kan -- "/api/kanban/cards" --> api
  nio -- "/api/newio/* + SSE /api/newio/stream" --> api

  hubs -- "factory: ingest e eventos" --> api
  conn["Connector Newio"] -- "/api/newio/daemon<br/>(daemon token)" --> api
  conn -- "stdio" --> nagents["Agentes do Newio"]
  nagents -- "stdio (MCP)" --> mcp["mcp-server.ts<br/>(1 por agente)"]
  mcp -- "/api/newio/agent<br/>(token do agente)" --> api
  worker["Kanban worker"] -- "/api/kanban/worker" --> api
  worker -- "ACP efêmero" --> hubs
  api --> pg[("Postgres :5434")]
```

### Particularidades

- **Os agentes do Newio não passam pelos hubs.** O connector inicia cada agente direto, como processo filho, com o mesmo `spawnAgent` do hub. Também passa a cada sessão um servidor MCP (`demo/newio-connector/mcp-server.ts`), com as ferramentas do Newio: mandar mensagem, ler conversas, memória e outras. Por isso aparecem vários processos `mcp-server.ts` num `ps`.
- **O backend só ouve em loopback** (`HOST`, padrão `127.0.0.1`), e o navegador chega a ele pelo proxy do Vite.
- **O Newio identifica a conta por cabeçalho.** O navegador manda `x-newio-account: <id>`, sem senha. É autenticação de demo, não de produção.
- **O connector usa um token próprio.** O backend grava esse daemon token em `~/.newio-demo/daemon-token` (`NEWIO_HOME`) e o connector o lê de lá.
- **As ferramentas MCP de cada agente usam o token desse agente** (`NEWIO_AGENT_TOKEN`).
- **A observability chega por três caminhos:**
  - o navegador, para o chat e os membros do Teams, pelos metadados de cada turno;
  - o Software Factory (`demo/software-factory-acp/observability.ts`);
  - o connector Newio (`demo/newio-connector/observability.ts`).

## Rotas do backend por área

Todas sob `/api` (`backend/src/app.ts`).

| Prefixo | Arquivo | Para quê |
|---|---|---|
| `/health` | `routes/health.ts` | Saúde e latência do banco |
| `/observability/events` (POST) | `routes/events.ts` | Ingestão de eventos de uso |
| `/observability/{summary,sessions,turns,contexts,filters}` | `routes/observability.ts` | Leituras do dashboard |
| `/factory/ingest`, `/factory/runs/…` | `routes/factory.ts` | Trace dos runs: ingestão e leitura |
| `/fs/resolve`, `/fs/list` | `routes/fs.ts` | Validar e navegar pelas pastas de trabalho |
| `/kanban/cards/…`, `/kanban/worker/…` | `routes/kanban.ts` | Board e worker |
| `/newio/…` | `routes/newio/*.ts` | Contas, contatos, conversas, mensagens, agentes, crons e stream |
| `/newio/daemon/…` | `routes/newio/daemon.ts` | O lado do connector |
| `/newio/agent/…` | `routes/newio/agent-tools.ts` | As ferramentas MCP dos agentes |
