# Diagnóstico: o que hoje só funciona localmente

Cada item abaixo precisa mudar antes, ou durante, a migração. A gravidade diz o que acontece se ele for para a nuvem como está:

| Gravidade | Significado |
|---|---|
| 🔴 | Risco de segurança grave: alguém de fora controla agentes, lê arquivos ou se passa por outra pessoa |
| 🟠 | Não funciona na nuvem |
| 🟡 | Funciona, mas frágil, caro ou difícil de operar |

## Segurança

| # | Gravidade | Situação hoje | Onde | O que fazer |
|---|---|---|---|---|
| S1 | 🔴 | **Os hubs aceitam qualquer conexão WebSocket.** Quem alcança a porta controla um agente com **acesso ao shell** e às chaves de API | `demo/hub/server.ts` (`handleProtocols` só confere o client id) | Exigir um token válido (JWT do Cognito para o navegador, um segredo para o worker e o factory) no upgrade do WebSocket. Os hubs nunca ficam expostos sem isso |
| S2 | 🔴 | **Nenhuma rota do backend tem autenticação.** O Newio identifica a conta por um cabeçalho que o próprio navegador escolhe (`x-newio-account`) | `backend/src/app.ts`, `backend/src/newio/auth.ts` | Middleware que valida o JWT do Cognito em todas as rotas `/api`. A conta do Newio passa a vir do usuário autenticado, não de um cabeçalho |
| S3 | 🔴 | **`/api/fs` navega pelas pastas da máquina** a partir da pasta pessoal | `backend/src/routes/fs.ts` | Restringir a `/workspaces` e trocar o seletor de pastas por um seletor de repositório e branch (ver R1) |
| S4 | 🟠 | **Os agentes aprovam as próprias permissões.** Os membros do Teams, os papéis do Factory e o chooser aprovam tudo sozinhos | `demo/teams-acp/acp-member.ts` | Aceitável para um time de confiança, **desde que** cada tarefa trabalhe num clone isolado, sem segredos além dos necessários. Mais tarde, uma task por run (estágio de endurecimento) |
| S5 | 🟡 | **Os segredos ficam em `.env.local`, e o daemon token num arquivo** (`~/.newio-demo/daemon-token`) | `.env.local`, `backend/src/newio/daemon-token.ts` | Secrets Manager, injetados como variáveis de ambiente no container |
| S6 | 🟡 | **A ingestão de observability aceita qualquer remetente** | `backend/src/routes/events.ts` | Atrás da mesma autenticação (S2), com token de serviço para o factory e o connector |

## Execução e rede

| # | Gravidade | Situação hoje | Onde | O que fazer |
|---|---|---|---|---|
| E1 | 🟠 | **As URLs dos agentes estão fixas em `ws://localhost:<porta>`** | `demo/lib/agents.ts`, `demo/teams-acp/teams.ts`, `demo/kanban-worker/cli.ts` (via `KANBAN_*`) | Ler de configuração. O navegador recebe as URLs públicas (`wss://…/acp/claude`); os serviços usam os nomes internos (Service Connect) |
| E2 | 🟠 | **O backend escuta só em `127.0.0.1`** | `backend/src/config.ts` | `HOST=0.0.0.0` no container (já é configurável) |
| E3 | 🟠 | **O navegador chega ao backend pelo proxy do Vite** | `vite.config.ts` | Build estático no S3 + CloudFront, com `/api` e `/acp` roteados para o ALB, na mesma origem: sem CORS |
| E4 | 🟠 | **Tudo sobe à mão no tmux** | `docs/00-visao-geral/como-rodar.md` | Um serviço ECS por processo, com healthcheck e reinício automático |
| E5 | 🟠 | **Os CLIs dos agentes são baixados na hora com `npx`**, sem versão fixa (exceto o codex-acp) | `demo/lib/agents.ts` | Imagens Docker com versões fixas, construídas no CI |
| E6 | 🟠 | **O login dos CLIs é interativo**: Claude Code, Antigravity, OpenCode via gateways locais | — | Chaves de API (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`…) no Secrets Manager |
| E7 | 🟠 | **O OpenCode e o supervisor do Teams usam gateways locais** (`omniroute`, `9router`, `TEAMS_BASE_URL`) | `demo/lib/agents.ts` (`allowedModels`), `demo/teams-acp/config.ts` | Decidir: apontar para os fornecedores diretamente, ou subir um gateway compatível com OpenAI (como o LiteLLM) como serviço |
| E8 | 🟠 | **O Antigravity (`agy`) depende de login Google interativo** | `demo/agy-acp` | Fica fora da primeira versão na nuvem. Para Gemini, avaliar o Gemini CLI com chave de API |

## Dados e arquivos

| # | Gravidade | Situação hoje | Onde | O que fazer |
|---|---|---|---|---|
| R1 | 🟠 | **As pastas de trabalho são pastas da sua máquina**, escolhidas por caminho absoluto | Kanban (`folder`), chat (`cwd`), Newio (`working_dir`), Factory (`--workspace`) | Um clone do GitHub por tarefa em `/workspaces/<id>` (EFS, montado em todos os containers de agente no mesmo caminho), com branch próprio, push e PR no fim |
| R2 | 🟠 | **Anexos e avatares do Newio ficam no disco local** | `NEWIO_MEDIA_DIR`, `backend/data/newio/avatars` | S3, servidos por URL assinada ou pelo backend |
| R3 | 🟡 | **O barramento de eventos do Newio é do processo** | `backend/src/newio/bus.ts` | Com **um** backend, funciona como está. Para mais de um, usar `LISTEN/NOTIFY` do Postgres, já que os eventos já são gravados em `newio_events` |
| R4 | 🟡 | **O hub guarda as sessões persistentes na memória do processo** | `demo/hub/hub-core.ts` | Um task por hub (`desiredCount: 1`). Um reinício do hub perde a cópia das sessões, mas o histórico de cada agente continua no EFS |
| R5 | 🟡 | **O Postgres roda em Docker com volume local** | `docker-compose.yml` | RDS, com backups automáticos |
| R6 | 🟡 | **Os estados de sessão dos agentes ficam em pastas dentro de `$HOME`** (`~/.claude`, `~/.codex`…) e no `--workspace` de lançamento (`.teams/`, `.factory/acp-sessions/`) | — | Montar essas pastas no EFS, para sobreviverem a um container novo |

## O que **não** precisa mudar

- **O ACP e a biblioteca `use-acp`:** o navegador continua falando ACP por WebSocket, agora `wss://`.
- **A lógica de cada área** (Kanban, Factory, Teams, Newio, Observability): é a mesma, só muda a configuração.
- **As migrations:** o backend já aplica as que faltam ao subir, com advisory lock, o que é seguro com várias réplicas.
- **O worker do Kanban:** a fila usa `FOR UPDATE SKIP LOCKED`, então pode ter mais de uma réplica no futuro.
