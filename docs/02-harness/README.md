# Harness

**Harness** é o programa que roda o loop de um agente de código em volta de um modelo, como o Claude Code, o Codex, o OpenCode ou o Antigravity. Neste projeto, a palavra cobre três coisas:

1. **Os agentes ACP** que o demo usa: os CLIs de cada fornecedor, a ponte própria para o Antigravity (`demo/agy-acp`) e um "Custom Harness", que é qualquer agente seu na porta 8000.
2. **O hub** (`demo/hub`), que põe cada agente atrás de um WebSocket e o mantém vivo entre recargas da página. Cada hub também roda um **guardião de processos**, que vigia o que o Software Factory e o Agents Teams iniciam.
3. **O grupo "Harness" da barra lateral**: um card por agente, com estado, pasta, modelo e um modal de configuração.

```mermaid
flowchart LR
  ui["Navegador<br/>cards do Harness + chat"] -- "WebSocket ACP" --> hub["demo/hub<br/>(uma porta por agente)"]
  hub -- "stdio, uma mensagem JSON por linha" --> agent["Agente ACP<br/>(processo filho)"]
  agent --> model["Modelo do fornecedor<br/>(Anthropic, OpenAI, Google, gateway…)"]
  agent --> fs["Pasta de trabalho<br/>(arquivos, git, testes)"]
```

## Páginas

| Página | Conteúdo |
|---|---|
| [O hub](hub.md) | Por que existe, os modos efêmero e persistente, o que acontece com cada mensagem, o replay de sessões, o `await_turn`, o `/status`, o tráfego no terminal e o encerramento dos processos |
| [Os agentes](agentes.md) | Cada agente e sua porta, o que cada um suporta, a ponte do Antigravity, o Custom Harness e como acrescentar um agente novo |
| [O guardião de processos](guardian.md) | O que é vigiado (só Software Factory e Agents Teams), como mede, os motivos para apontar um processo, encerrar e interromper, os ajustes, a página e as rotas HTTP |
| [Cards e configuração](cards-e-configuracao.md) | O card de cada agente, o modal de configuração, modelo e esforço (inclusive o esforço embutido no id do modelo), a lista de modelos permitidos e o selo de estado |

## Arquivos

| Arquivo | Papel |
|---|---|
| `demo/lib/agents.ts` | A lista de agentes: id, nome, URL, comando e restrições de modelo |
| `demo/hub/cli.ts`, `args.ts` | A linha de comando do hub |
| `demo/hub/server.ts` | Servidor HTTP e WebSocket, `/status` e ping |
| `demo/hub/hub-core.ts` | A lógica do hub, sem entrada e saída própria, testável com objetos falsos |
| `demo/hub/spawn.ts` | O processo filho de um agente, também usado pelo connector do Newio |
| `demo/hub/trace.ts`, `port-holder.ts` | O tráfego impresso no terminal, e quem já está usando uma porta |
| `demo/hub/guardian/` | O guardião de processos de cada hub (veja [a página](guardian.md)) |
| `demo/agy-acp/` | A ponte ACP para o CLI do Antigravity |
| `demo/components/agent-card.tsx`, `agent-config-dialog.tsx`, `model-settings.tsx` | O card, o modal e os controles de modelo e esforço |
| `demo/lib/agent-config.ts`, `model-effort.ts`, `model-allowlist.ts`, `agent-status.ts` | A lógica pura por trás deles |

Os planos que registram a construção dessas partes são `demo/KEEP-ALIVE-PLAN.md` (o hub persistente), `demo/AGENT-CARDS-PLAN.md` (os cards) e `demo/PROCESS-GUARDIAN-PLAN.md` (o guardião).
