# Como rodar

## Pré-requisitos

| O quê | Para quê |
|---|---|
| Node.js que rode TypeScript direto (remoção de tipos ligada por padrão, a partir do 22.18; o ambiente atual usa o 25) e **pnpm 10** | Tudo: o demo, os hubs e os daemons rodam `.ts` sem compilar |
| Docker | O Postgres (`docker compose`) |
| Os CLIs dos agentes que você vai usar, já autenticados | `claude-agent-acp` (via `npx`, com o login do Claude Code), `codex-acp` (via `npx`), `opencode`, o binário `agy` do Antigravity (`AGY_BIN`) |
| Um gateway de modelo para o supervisor do Teams | `TEAMS_BASE_URL` + `TEAMS_API_KEY`, ou um provider configurado em `~/.config/opencode/opencode.jsonc` |
| `google-chrome` (opcional) | Validar os diagramas desta documentação com o `mermaid-cli`. O repositório não tem testes de navegador |

## Instalação

```bash
pnpm install
cp .env.example.local .env.local   # e preencha
pnpm db:up                         # Postgres em 127.0.0.1:5434
```

O monorepo tem dois pacotes, definidos em `pnpm-workspace.yaml`: a raiz (a biblioteca e o demo) e `backend/`.

## Variáveis de ambiente

O backend e os testes do backend leem `.env.local`, na raiz do repositório.

| Variável | Quem usa | Padrão | Para quê |
|---|---|---|---|
| `OBSERVABILITY_DATABASE_URL` | Backend e testes do backend | **obrigatória** | URL do Postgres |
| `PORT`, `HOST` | Backend | `3010`, `127.0.0.1` | Onde o backend escuta |
| `OBSERVABILITY_DB_USER`, `_PASSWORD`, `_NAME`, `_PORT` | `docker-compose.yml` | `acp`, `acp`, `acp_observability`, `5434` | Configuração do container |
| `LANGSMITH_API_KEY` | Agents Teams (LangChain) | opcional | Tracing no LangSmith |
| `TEAMS_BASE_URL`, `TEAMS_API_KEY`, `TEAMS_MODEL` | Agents Teams | o gateway do OpenCode, modelo `auto/best-coding-fast` | O modelo do supervisor |
| `FACTORY_API_URL` | Software Factory | o `observability.api` do roster | Para onde vai o trace dos runs |
| `ENGINEER_NAME` | Software Factory | o `user.name` do git | Quem aparece como autor do pedido |
| `LAUNCHPAD_STRAPI_TOKEN` | Software Factory, roster `design-system` | **obrigatória** para esse roster | Token de API do admin do Strapi (acesso total): o `content_editor` grava o rascunho da landing pelo MCP do Strapi. O hub não lê `.env.local`: exporte no shell do painel `av:0.8` antes de iniciar o hub |
| `LAUNCHPAD_STRAPI_URL` | Software Factory, roster `design-system` | `http://localhost:1337` | Onde está o Strapi do launchpad (o MCP fica em `/mcp`) |
| `AGY_BIN` | Ponte agy | `agy` | O binário do Antigravity |
| `NEWIO_HOME` | Backend e connector | `~/.newio-demo` | Daemon token e arquivos do Newio |
| `NEWIO_API` | Connector | `http://127.0.0.1:3010/api/newio` | O backend |
| `NEWIO_IDLE_MS`, `NEWIO_PERMISSION_MS` | Connector | 1 hora, 5 minutos | Quando uma sessão ociosa fecha, e quanto tempo um pedido de permissão espera por resposta |
| `NEWIO_MEDIA_DIR`, `NEWIO_AVATAR_DIR` | Backend | `~/.newio-demo/media`, `backend/data/newio/avatars` | Anexos e avatares |
| `KANBAN_API`, `KANBAN_FACTORY_URL`, `KANBAN_CHOOSER_URL`, `KANBAN_CHOOSER_MODEL` | Kanban worker | `:3010/api`, `ws://localhost:3009`, `ws://localhost:3003`, padrão do agente | Para onde o worker se conecta, e o modelo do chooser |

## Ordem de subida

```mermaid
flowchart TD
  db["1. pnpm db:up<br/>Postgres :5434"] --> be["2. pnpm backend:dev<br/>aplica as migrations, :3010"]
  be --> vite["3. pnpm dev<br/>Vite :5173/use-acp/"]
  be --> hubs["4. Hubs dos agentes<br/>3003, 3005, 3006, 3007"]
  hubs --> orq["5. Hubs que usam outros agentes<br/>3008 Teams, 3009 Factory"]
  be --> conn["6. pnpm newio:connector<br/>(opcional, para o Newio)"]
  orq --> worker["7. pnpm kanban:worker<br/>(opcional, para o Kanban)"]
```

- **O backend sobe depois do banco.** Ao subir, ele aplica as migrations que faltam e marca todos os agentes do Newio como offline: nenhum connector está ligado a um backend que acabou de subir.
- **O Teams e o Factory sobem por último.** Eles só se conectam aos outros hubs quando um time ou um run começa, mas o roster padrão do factory (`claude`) e a maioria dos times precisam do Claude no 3003.
- **O kanban worker não pega cards enquanto o hub 3009 não responde.**

## A sessão tmux `av`

No dia a dia, tudo roda numa sessão tmux chamada `av`, um painel por processo:

| Painel | Processo |
|---|---|
| `av:0.0` | `pnpm backend:dev` |
| `av:0.1` | `pnpm newio:connector` |
| `av:0.2` | `pnpm dev` (Vite) |
| `av:0.3` | Hub 3003, Claude Code |
| `av:0.4` | Hub 3005, Codex |
| `av:0.5` | Hub 3006, OpenCode |
| `av:0.6` | Hub 3007, Antigravity |
| `av:0.7` | Hub 3008, Agents Teams |
| `av:0.8` | Hub 3009, Software Factory |

O kanban worker (`pnpm kanban:worker`) roda num painel à parte, quando necessário.

Cada hub mostra no terminal todo o tráfego das suas conexões. Os hubs carregam o código ao iniciar, então uma mudança em `demo/hub`, `demo/teams-acp` ou `demo/software-factory-acp` só vale depois de reiniciar o painel e recarregar a página. O backend roda com `node --watch` e se reinicia sozinho quando um arquivo que ele carrega muda.

### Quando um agente "não conecta"

Olhe o sistema rodando antes de olhar o código:

```bash
tmux capture-pane -p -t av:0.3        # o que o hub do Claude está dizendo
ss -ltnp | grep -E '30(0[3-9]|10)'    # quem está ouvindo em cada porta
curl -s localhost:3003/status         # o hub responde? quais clientes e sessões tem?
```

Um problema já encontrado foi o comando de um hub colado no painel de outro, o que dá `EADDRINUSE`, e a porta certa fica sem hub.

## Comandos de desenvolvimento

| Comando | O que faz |
|---|---|
| `pnpm test` | Vitest da biblioteca e do demo (jsdom). O `backend/` tem config própria |
| `pnpm --filter use-acp-backend test` | Testes do backend. Os que usam banco precisam de `OBSERVABILITY_DATABASE_URL` e criam um schema temporário por arquivo |
| `pnpm typecheck` | `tsc` da biblioteca (`src/`) |
| `npx tsc -p demo --noEmit` | Typecheck do demo. Não faz parte do `pnpm typecheck`, e o Vite não checa tipos |
| `pnpm --filter use-acp-backend typecheck` | Typecheck do backend |
| `pnpm lint` / `pnpm lint:ci` | Biome, com e sem correção |
| `pnpm build` | Compila a biblioteca para `dist/` |
| `pnpm demo` | Build estático do demo |
| `pnpm db:psql` | `psql` dentro do container |
