# Plano da documentação completa do projeto

## Objetivo

Documentar o projeto inteiro, tópico por tópico, em Markdown e em português. Cada tópico ganha fluxogramas em Mermaid, que o GitHub renderiza direto no `.md`. A última parte é um plano em estágios para levar o projeto à produção na AWS.

O trabalho anda em estágios. Escrevo um estágio, você revisa, e só então sigo para o próximo.

## Fontes

Cada documento parte do **código atual** e de três tipos de material:

- **Planos existentes:** `demo/*-PLAN.md`, `docs/plans/*.md`, `demo/teams-acp/PLAN*.md`.
- **Testes:** descrevem o comportamento esperado.
- **Notas de projeto da memória:** portas e hubs no tmux `av`, isolamento do Newio, semântica de tokens por engine.

Quando um plano antigo e o código discordam, vale o código, e o documento diz isso.

## Estrutura de pastas

```
docs/
├── README.md                      índice geral (começa aqui)
├── 00-visao-geral/                arquitetura, processos, portas, dados, como rodar tudo
├── 01-chat/                       biblioteca use-acp (hooks, conexão, hub) e a tela de chat
├── 02-harness/                    hubs ACP, agentes (Claude, Codex, OpenCode, agy, custom), cards, modelo/esforço
├── 03-agents-teams/               supervisor LangChain, membros, times, sessões e notas
├── 04-software-factory/           ADWs, fases, gates, rosters, tracer, waterfall (inclui o doc ADW/SDLC atual)
├── 05-observability/              eventos, contextos, uso exato de tokens, custo, dashboard
├── 06-kanban/                     board, worker, chooser, ciclo de vida do card
├── 07-newio/                      contas, contatos, DMs, grupos, Work Sessions, agentes, connector, roteamento
├── 08-memoria-e-contexto/         memória do Newio, janelas de contexto, persistência de sessões, handoffs
└── 09-producao-aws/               arquitetura alvo e plano de migração em estágios
```

## Modelo de cada tópico

Cada pasta tem um `README.md` com a visão do tópico e links para páginas menores, uma por assunto. Toda página segue esta ordem:

1. **O que é:** um parágrafo.
2. **Peças e arquivos:** tabela com os caminhos e o papel de cada um.
3. **Fluxos:** diagramas Mermaid.
   - `flowchart` para decisões e estados.
   - `sequenceDiagram` para mensagens entre processos, como navegador ↔ hub ↔ agente.
   - `stateDiagram` para ciclos de vida, como o card do kanban ou o run do factory.
   - `erDiagram` para tabelas.
4. **Contratos:** rotas HTTP, mensagens ACP, tipos e tabelas.
5. **Como rodar e configurar:** comandos e variáveis de ambiente.
6. **Testes:** onde estão e o que cobrem.
7. **Limites e decisões:** o que não faz e por quê.

## Estágios

| # | Estágio | Entrega | Pronto quando |
|---|---|---|---|
| 0 | **Índice e convenções** | `docs/README.md` com o mapa de pastas, um glossário (ACP, hub, sessão, ADW, roster, Work Session…) e as convenções de diagrama | Você aprova a estrutura e o glossário |
| 1 | **Visão geral e arquitetura** | `00-visao-geral/`: os processos (Vite, backend, Postgres, 6 hubs, connector Newio, kanban worker), as portas, quem fala com quem, como subir tudo (tmux `av`) e o mapa de dados (tabelas por área) | Um diagrama mostra todos os processos e conexões, e a tabela de portas confere com `demo/lib/agents.ts` |
| 2 | **Chat** | `01-chat/`: a biblioteca `use-acp` (`useAcpClient`, `WebSocketManager`, store zustand, reconexão, keep-alive com client id, `await_turn`), sessões (nova, retomar, listar), permissões, pasta de trabalho, timeline, uso e tempo de turno | Sequência completa de um prompt: navegador → hub → agente → updates → UI |
| 3 | **Harness** | `02-harness/`: o hub (`demo/hub`: modo efêmero × persistente, `/status`, tráfego), o spawn de agentes, cada agente e sua porta, o agy-acp, os agent cards, a configuração de modelo/esforço e o Custom Harness | Fluxo de vida de um hub e de um filho (spawn, reattach, idle-ttl) |
| 4 | **Agents Teams** | `03-agents-teams/`: o supervisor deepagents, os membros `ask_<id>`, os times (`pair`, `full-team`…), o `AcpMember`, as notas em `.teams/` e a persistência de sessões | Sequência supervisor → membro → resposta → nota |
| 5 | **Software Factory** | `04-software-factory/`: ADWs (absorve `software-factory-adw-sdlc.md`), o `Run.phase`, as chamadas de agente com envelope JSON, os gates, as permissões de escrita, o quality, o lock de workspace, os rosters, o tracer → backend e a UI (runs, waterfall, detalhe da fase) | Um diagrama por ADW principal e o ciclo de vida de run e fase |
| 6 | **Observability** | `05-observability/`: os eventos que o cliente emite, as dimensões, os contextos (sessão, teammate, factory_agent, subagent), o uso exato × cota, o custo, as consultas e o dashboard (Context Explorer, Tokens e custo, modal de contexto) | Fluxo evento → ingest → tabelas → dashboard, e as regras de tokens por engine |
| 7 | **Kanban** | `06-kanban/`: consolida `demo/KANBAN-PLAN.md` em documentação de uso e de arquitetura: board, API, regras de transição, worker, chooser, progresso e commits | `stateDiagram` do `run_state` e sequência card → worker → chooser → factory |
| 8 | **Newio** | `07-newio/`: contas humanas e de agente, contatos e pedidos de amizade, DMs, grupos, Work Sessions, papéis e permissões, mensagens e menções, SSE, o connector (daemon, runtimes, modos de sessão `shared`/`isolated`/`chat-shared`, coordinator), o roteamento por chave, o working dir por conversa, os crons, o Peek e o grid de Teams | Sequência "humano manda mensagem num grupo → agentes respondem", e as regras de roteamento num `flowchart` |
| 9 | **Memória e contexto** | `08-memoria-e-contexto/`: memória do Newio (store, ferramentas MCP, quem lê e escreve), janela de contexto por engine, o contexto que o Claude reporta, a persistência e retomada de sessões (hub, `session/load`, factory, teams, Newio), os handoffs entre fases do factory, as notas dos teams e o compaction | Um mapa de "onde cada coisa é lembrada e por quanto tempo" |
| 10 | **Produção na AWS** | `09-producao-aws/`: o diagnóstico do que hoje é só local (sem auth, CLIs de agente no host, pastas locais, tmux), a arquitetura alvo e um **plano de migração em estágios granulares**, cada um com entrega, critério de pronto e rollback | Você aprova a arquitetura alvo e a ordem dos estágios |
| 11 | **Revisão final** | Links entre docs conferidos, todos os blocos Mermaid validados e tudo commitado | `mermaid-cli` valida todos os diagramas sem erro e nenhum link quebrado |

### O que o estágio 10 vai propor (rascunho, para discutir lá)

- **Frontend:** build do Vite servido por S3 + CloudFront.
- **Backend:** Express em ECS Fargate atrás de um ALB, que também aceita WebSocket.
- **Banco:** Postgres no RDS, com as migrations rodando no deploy.
- **Hubs e agentes:** precisam de CLI, credenciais e pasta de trabalho. Vão para ECS em EC2, ou Fargate com EFS, com um container por hub. Credenciais no Secrets Manager.
- **Daemons:** o connector Newio e o kanban worker viram serviços ECS.
- **Autenticação:** hoje não existe. Entra Cognito, e cada conta Newio passa a ser um usuário real.
- **Pastas de trabalho e repositórios:** hoje são pastas locais. Passam a ser EFS, ou clones efêmeros por run com push para o GitHub.
- **Observability:** logs no CloudWatch e alarmes.
- **Infra como código:** CDK ou Terraform, com ambientes de staging e produção.

Cada estágio do plano AWS será pequeno e verificável. Exemplos: "RDS + migrations", "backend no ECS lendo o RDS" e "um hub (Claude) no ECS com healthcheck `/status`".

## Como cada estágio termina

1. Os arquivos do estágio são escritos e os diagramas Mermaid validados.
2. Os caminhos e comandos citados são conferidos no repositório.
3. Faço um commit no branch `docs/projeto` (a partir de `feat/kanban`), sem push.
4. Mando um resumo para você revisar. O próximo estágio só começa com o seu ok.
