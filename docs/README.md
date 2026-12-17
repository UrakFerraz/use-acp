# Documentação do projeto use-acp

O `use-acp` é uma biblioteca de **hooks React para o [Agent Client Protocol](https://agentclientprotocol.com/) (ACP)** sobre WebSocket, publicada no npm. Em volta dela cresceu um **demo**: um ambiente completo para conversar com agentes de código, orquestrá-los e observá-los.

| Área | O que faz |
|---|---|
| **Chat** | Conversa direta com um agente ACP: Claude Code, Codex, OpenCode, Antigravity (agy) ou um harness próprio |
| **Harness** | Os hubs que mantêm os agentes vivos atrás de um WebSocket, e os cards de configuração de cada agente |
| **Agents Teams** | Um supervisor que distribui o trabalho entre vários agentes |
| **Software Factory** | Workflows fixos (ADWs) de planejar, construir, testar, revisar e documentar, cada etapa feita por um agente ou por código |
| **Observability** | Tokens, custo, janelas de contexto e turnos de tudo o que os agentes fazem |
| **Kanban** | Um board de tarefas em que mover um card para *In Progress* escolhe um ADW e dispara o Software Factory |
| **Newio** | Mensagens entre humanos e agentes: DMs, grupos e Work Sessions, com memória e permissões |

Esta documentação descreve como cada parte funciona hoje, com fluxogramas, e termina com um plano para levar o projeto à produção na AWS. O plano de escrita dela está em [PLANO-DOCUMENTACAO.md](PLANO-DOCUMENTACAO.md).

## Por onde começar

1. **[Visão geral e arquitetura](00-visao-geral/README.md):** os processos, as portas, quem fala com quem e como subir tudo.
2. O tópico que interessa, na tabela abaixo.
3. **[Glossário](#glossário)**, quando aparecer um termo desconhecido.

## Mapa da documentação

| Pasta | Tópico | Estado |
|---|---|---|
| [00-visao-geral](00-visao-geral/README.md) | Arquitetura, processos, portas, dados, como rodar | pronto |
| [01-chat](01-chat/README.md) | Biblioteca `use-acp` e a tela de chat | pronto |
| [02-harness](02-harness/README.md) | Hubs ACP, agentes e configuração de modelo e esforço | pronto |
| [03-agents-teams](03-agents-teams/README.md) | Supervisor, membros, times e notas | pronto |
| [04-software-factory](04-software-factory/README.md) | ADWs, fases, gates, rosters e o waterfall | pronto |
| [05-observability](05-observability/README.md) | Eventos, contextos, tokens, custo e dashboard | pronto |
| [06-kanban](06-kanban/README.md) | Board, worker, chooser e o ciclo do card | pronto |
| [07-newio](07-newio/README.md) | Contas, DMs, grupos, Work Sessions, agentes e connector | pronto |
| [08-memoria-e-contexto](08-memoria-e-contexto/README.md) | Memória, janelas de contexto, persistência de sessões e handoffs | pronto |
| [09-producao-aws](09-producao-aws/README.md) | Arquitetura alvo na AWS e plano de migração em estágios | pronto |
| [10-producao-hostinger](10-producao-hostinger/README.md) | A produção em aos.newnext.tech: containers, login, operação, launchpad e pendências | pronto |
| [11-launchpad-producao](11-launchpad-producao/README.md) | O launchpad em lp.newnext.tech e cms.newnext.tech, mantido pelo AOS: que ADW usar para cada pedido, aprovar, publicar, reverter, operação e problemas conhecidos | pronto |
| [apresentacao](apresentacao/README.md) | Para o time de negócios: registro da ideia de AI-native SDLC e as fontes de slides e podcast para o NotebookLM | pronto |
| [ai-native-sdlc](ai-native-sdlc/README.md) | Guia para implementar o AI-native SDLC nos projetos Next.js + Strapi na AWS (fora deste repositório) | pronto |

Os links das pastas passam a funcionar à medida que cada estágio é entregue.

### Planos e registros já existentes

Estes arquivos registram como cada parte foi construída: decisões, problemas e verificações. A documentação nova os resume e aponta para eles, mas não os substitui.

| Arquivo | Assunto |
|---|---|
| [demo/KEEP-ALIVE-PLAN.md](../demo/KEEP-ALIVE-PLAN.md) | Sessões que sobrevivem a recarregar a página (hub com client id) |
| [demo/WORKSPACE-FOLDER-PLAN.md](../demo/WORKSPACE-FOLDER-PLAN.md) | Pasta de trabalho dos agentes |
| [demo/AGENT-CARDS-PLAN.md](../demo/AGENT-CARDS-PLAN.md) | Cards dos agentes na barra lateral |
| [demo/OBSERVABILITY-PLAN.md](../demo/OBSERVABILITY-PLAN.md), [demo/OBSERVABILITY-DB-PLAN.md](../demo/OBSERVABILITY-DB-PLAN.md) | Observability e seu banco |
| [docs/plans/software-factory-report.md](plans/software-factory-report.md), [docs/plans/factory-status-fidelity.md](plans/factory-status-fidelity.md) | Porte do Software Factory e o status das etapas |
| [demo/teams-acp/PLAN.md](../demo/teams-acp/PLAN.md), [demo/teams-acp/PLAN-sessions.md](../demo/teams-acp/PLAN-sessions.md) | Agents Teams e suas sessões |
| [demo/NEWIO-PLAN.md](../demo/NEWIO-PLAN.md), [demo/NEWIO-ROLE-PERMISSIONS-PLAN.md](../demo/NEWIO-ROLE-PERMISSIONS-PLAN.md), [demo/NEWIO-MODEL-EFFORT-PLAN.md](../demo/NEWIO-MODEL-EFFORT-PLAN.md) | Newio, papéis e permissões, modelo e esforço por agente |
| [demo/KANBAN-PLAN.md](../demo/KANBAN-PLAN.md) | Kanban, estágio por estágio |

## Glossário

### Protocolo e conexão

| Termo | Significado |
|---|---|
| **ACP (Agent Client Protocol)** | Protocolo JSON-RPC entre um **cliente**, como uma interface, e um **agente** de código. O cliente cria sessões e manda prompts. O agente responde com *session updates*, como texto, chamadas de ferramenta, plano e uso. |
| **Agente ACP** | Um processo que fala ACP pelo stdin/stdout. Exemplos: `claude-agent-acp`, Codex, OpenCode, `demo/agy-acp`, `demo/teams-acp`, `demo/software-factory-acp`. |
| **Hub** | O servidor em `demo/hub` que põe um agente ACP atrás de um WebSocket, um por porta (3003 Claude, 3005 Codex…). Inicia o processo do agente e repassa as mensagens. |
| **Client id / modo persistente** | Quando o navegador se conecta ao hub com um id próprio (subprotocolo `acp.client.<id>`), o hub mantém o agente vivo entre recargas da página. Sem id, é **efêmero**: um processo novo por conexão, que morre quando a conexão fecha. |
| **Sessão** | Uma conversa dentro de um agente (`session/new`, `session/load`). Tem uma **pasta de trabalho** (`cwd`) e pode ser retomada. |
| **Turno** | Um prompt e tudo o que o agente faz até responder. |
| **Session update** | Notificação do agente durante o turno: pedaço de texto, `tool_call`, `plan`, `usage_update` e outros. |
| **Permissão** | Pedido do agente para usar uma ferramenta (`session/request_permission`). O cliente aprova ou nega. |
| **Pasta de trabalho (cwd)** | A pasta em que a sessão do agente trabalha. No demo é escolhida e validada pelo backend (`/api/fs`). |
| **Config option** | Opção que o agente expõe por sessão, como modelo, esforço, ADW ou time. Muda com `session/set_config_option`. |

### Agentes e orquestração

| Termo | Significado |
|---|---|
| **Harness** | O "arnês" em volta de um modelo: o programa que roda o loop do agente, como o Claude Code. Na barra lateral do demo, *Harness* é o grupo dos agentes individuais. **Custom Harness** é um agente próprio na porta 8000. |
| **Agents Teams** | Agente ACP (`demo/teams-acp`, porta 3008) em que um **supervisor** (LangChain deepagents) delega tarefas a **membros**, outros agentes ACP, pelas ferramentas `ask_<id>`. |
| **Time** | Um conjunto fixo de membros, como `pair` ou `full-team`. |
| **AcpMember** | Cliente ACP reutilizável (`demo/teams-acp/acp-member.ts`) com que o Teams, o Factory e o Kanban falam com outros agentes. |
| **Software Factory** | Agente ACP (`demo/software-factory-acp`, porta 3009) que executa ADWs. |
| **ADW (AI Developer Workflow)** | Receita fixa de **fases** para um tipo de tarefa, como `plan_build_test`. Ver [ADWs](04-software-factory/adws.md). |
| **SDLC** | *Software Development Life Cycle*: planejar → construir → testar → revisar → documentar. Também é o nome do ADW mais completo, `simple_sdlc`. |
| **Fase (phase, stage)** | Um passo de um ADW, de um destes tipos: `agent` (turno de IA), `code` (determinístico, como testes ou git) ou `engineer` (o pedido humano). |
| **Papel (role)** | Quem faz uma fase de agente: planner, builder, reviewer, documenter ou scout. |
| **Roster / config** | Qual agente e modelo faz cada papel (`configs/*.yaml`): `claude`, `sssf`, `frontier` ou `workspace`. |
| **Run** | Uma execução de um ADW, com id curto (ex.: `c30d04b9`), registrada em `factory_runs`. |
| **Envelope** | O JSON que um agente devolve ao fim de uma fase: status, resumo, artefatos e notas para o próximo agente. |
| **Gate** | Checagem automática depois de uma fase, como "os artefatos existem" ou "os testes passaram". Se falha, a correção volta para o agente. |

### Kanban

| Termo | Significado |
|---|---|
| **Card** | Uma tarefa no board, com título, descrição, prioridade, pasta, ADW opcional e roster. |
| **run_state** | Onde está a execução do card: `idle`, `pending`, `choosing`, `queued`, `running`, `succeeded`, `failed`, `cancelling` ou `cancelled`. |
| **Worker** | O daemon `pnpm kanban:worker`. Pega os cards em *In Progress* e roda cada um no Software Factory. |
| **Chooser** | Agente (Claude) que escolhe o ADW de um card que não tem um definido. |

### Newio

| Termo | Significado |
|---|---|
| **Newio** | A área de mensagens entre humanos e agentes, inspirada no [newio.app](https://newio.app). |
| **Conta** | Humana ou de agente. Uma conta de agente tem um **dono** humano. |
| **DM / grupo / Work Session** | Os três tipos de conversa (`dm`, `group`, `work_session`). Uma Work Session é uma conversa de trabalho com título, que só aceita agentes do próprio dono. |
| **Connector** | O daemon `pnpm newio:connector`. Mantém o processo ACP de cada agente e entrega a ele as mensagens das conversas. |
| **Runtime** | A configuração de execução de um agente: tipo, comando, pasta, modelo, esforço, modo de permissão e modo de sessão. |
| **Modo de sessão** | `chat-shared` (padrão: uma sessão central para DMs e grupos, mais uma por Work Session e por cron), `shared` (uma sessão para tudo) ou `isolated` (uma por conversa). |
| **Coordinator** | Agente que o dono autorizou a reunir os outros agentes dele em conversas. |
| **Route key** | A chave que decide em qual sessão do agente uma mensagem cai: `shared`, `hub`, `ws:<id>`, `grp:<id>`, `conv:<id>`, `contacts` ou `cron:<id>`. |
| **Peek** | Janela somente leitura em que o dono vê as conversas e a atividade do agente do ponto de vista do agente. |
| **Memória** | Notas que um agente guarda entre conversas, por ferramentas MCP do Newio. Liga e desliga por conta. |

### Observability

| Termo | Significado |
|---|---|
| **Evento de observability** | Registro de um turno ou de uma atualização de uso: tokens, custo e janela de contexto. Vem do chat, do Teams, do Factory e do Newio. |
| **Contexto (kind)** | De quem é o uso: `session` (uma sessão de chat), `teammate` (um membro do Teams), `factory_agent` (um papel num run) ou `subagent`. |
| **Janela de contexto** | Quanto do limite de tokens do modelo uma sessão está usando. |
| **Cache read / cache write** | Tokens lidos do cache de prompt ou gravados nele. Cada engine reporta de um jeito; os detalhes ficam no tópico de Observability. |

## Convenções desta documentação

**Idioma.** A documentação é em português. Nomes de código, arquivos, comandos, tabelas e rotas ficam como estão no código.

**Caminhos.** Sempre a partir da raiz do repositório, como `demo/hub/server.ts`. Quando importa, com a linha: `demo/software-factory-acp/index.ts:294`.

**Diagramas.** Em Mermaid, dentro de blocos ` ```mermaid `, que o GitHub renderiza:

| Diagrama | Uso |
|---|---|
| `flowchart` | Decisões, caminhos e quem chama quem |
| `sequenceDiagram` | Mensagens entre processos no tempo, como navegador → hub → agente |
| `stateDiagram-v2` | Ciclos de vida, como o card do kanban ou o run do factory |
| `erDiagram` | Tabelas e relações |

Exemplo de como os processos aparecem nos diagramas:

```mermaid
flowchart LR
  browser["Navegador<br/>(demo Vite :5173)"] -- "WebSocket ACP" --> hub["Hub :3003"]
  hub -- "stdio JSON-RPC" --> agent["claude-agent-acp"]
  browser -- "HTTP /api" --> backend["Backend Express :3010"]
  backend --> db[("Postgres :5434")]
```

**Página de tópico.** Cada página segue a mesma ordem: o que é, peças e arquivos, fluxos, contratos, como rodar, testes, limites e decisões.

**Quando o código e um plano antigo discordam,** vale o código, e a página diz isso.
