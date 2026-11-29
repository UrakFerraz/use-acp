# Agents Teams

O **Agents Teams** é um agente ACP (`demo/teams-acp`, porta 3008) que **não edita nada sozinho**. Ele tem um **supervisor**: um *deep agent* do LangChain (pacote `deepagents`), rodando num modelo acessado por um gateway compatível com OpenAI. O supervisor divide o pedido em tarefas e as **delega a outros agentes ACP**, os **membros**, como OpenCode, Claude Code e Antigravity. Quando as tarefas são independentes, delega várias de uma vez.

Para o chat, o Teams é um agente como os outros. A escolha do **time** é uma opção da sessão.

```mermaid
flowchart TB
  user["Chat do demo"] -- "ACP (hub :3008)" --> sup["Supervisor<br/>createDeepAgent (LangChain)"]
  sup -- "modelo (gateway OpenAI-compatível)" --> llm["TEAMS_MODEL<br/>padrão auto/best-coding-fast"]
  sup -- "ask_opencode" --> m1["AcpMember → hub :3006<br/>OpenCode"]
  sup -- "ask_claude" --> m2["AcpMember → hub :3003<br/>Claude Code"]
  sup -- "ask_agy" --> m3["AcpMember → hub :3007<br/>Antigravity"]
  m1 --> repo[("Pasta do projeto<br/>(os membros editam)")]
  m2 --> repo
  m3 --> repo
  m1 -. "resposta arquivada" .-> notes[("Notas compartilhadas<br/>.teams/&lt;sessão&gt;/notes/")]
  m2 -.-> notes
  m3 -.-> notes
  sup -- "ferramentas de arquivo<br/>(só dentro das notas)" --> notes
```

## Páginas

| Página | Conteúdo |
|---|---|
| [Como funciona](como-funciona.md) | O turno de ponta a ponta, as ferramentas `ask_<membro>`, o paralelismo, as notas compartilhadas, a falha de um membro e o painel de teammates |
| [Times e membros](times-e-membros.md) | Os membros e os times (`opencode-solo`, `pair`, `full-team`, `geo-audit`), o time de auditoria GEO e como acrescentar membros e times |
| [Sessões, uso e configuração](sessoes-e-uso.md) | A persistência em `.teams/`, a retomada, a troca de time, a contagem de tokens do turno, a observability, o modelo do supervisor e a linha de comando |

## Arquivos

| Arquivo | Papel |
|---|---|
| `demo/teams-acp/index.ts` | O agente ACP: sessões, opção `team`, streaming para o cliente, persistência |
| `demo/teams-acp/agent.ts` | A classe `Team`: monta o deep agent, as ferramentas dos membros e as notas |
| `demo/teams-acp/teams.ts` | Membros, times, o prompt do supervisor e utilidades puras |
| `demo/teams-acp/acp-member.ts` | `AcpMember`: o cliente ACP de um membro, também usado pelo Software Factory e pelo Kanban |
| `demo/teams-acp/session-config.ts` | Aplicar modelo e esforço preferidos a um membro |
| `demo/teams-acp/session-store.ts` | A sessão em disco, sobre `demo/lib/session-log.ts` |
| `demo/teams-acp/turn-usage.ts` | A soma dos tokens do supervisor e dos membros num turno |
| `demo/teams-acp/stream-batch.ts` | Agrupa o texto de um membro em lotes antes de mandar ao cliente |
| `demo/teams-acp/geo.ts` | Pontuação e relatório do time de auditoria GEO |
| `demo/teams-acp/config.ts` | O modelo do supervisor (gateway) |
| `demo/teams-acp/cli.ts` | Rodar um time pelo terminal |

O histórico de construção está em `demo/teams-acp/PLAN.md` e `demo/teams-acp/PLAN-sessions.md`.
