# Os agentes

A lista fica em `demo/lib/agents.ts` (`AGENT_CONFIGS`). Cada entrada tem `id`, nome, URL do hub e o comando para subir o hub, além de restrições opcionais de modelo e notas para o card.

| Id | Nome | Porta | O que roda | Observações |
|---|---|---|---|---|
| `claude` | Claude Code | 3003 | `npx @agentclientprotocol/claude-agent-acp` | O adaptador ACP oficial do Claude Code, com o login do Claude Code. Usado também pelo roster padrão do factory, pela maioria dos times e pelo chooser do kanban |
| `codex` | Codex | 3005 | `npx @agentclientprotocol/codex-acp@1.13.0` | Versão fixada no comando |
| `opencode` | OpenCode | 3006 | `opencode acp` | Modelos restritos a `omniroute/omini-unlimited` e `9router/9router-unlimited`, que são gateways locais (ver [Cards](cards-e-configuracao.md#modelos-permitidos)). O hub sobe com o servidor MCP do REA desligado (ver abaixo) |
| `agy` | Antigravity | 3007 | `node demo/agy-acp/index.ts --workspace $PWD` | A ponte própria, descrita abaixo. O esforço vai embutido no id do modelo (`effortInModelId`) |
| `teams` | Agents Teams | 3008 | `node demo/teams-acp/index.ts --workspace $PWD` | Um agente que delega a outros. Não tem modelo para escolher no card. Ver [Agents Teams](../03-agents-teams/README.md) |
| `software-factory` | Software Factory | 3009 | `node demo/software-factory-acp/index.ts --workspace $PWD` | Executa ADWs. No card, escolhem-se o ADW e o roster. Ver [Software Factory](../04-software-factory/README.md) |
| `custom` | Custom Harness | 8000 | O seu | A URL é editável no modal |

**OpenCode sem o REA.** O OpenCode carrega os servidores MCP da configuração global (`~/.config/opencode/`). Com o do REA, que tem 207 ferramentas, cada pedido passa de 200 mil tokens antes de qualquer conversa, e nenhum modelo por trás do `omini-unlimited` aceita mais que 128 mil: o turno falha com "Input exceeds context window". Por isso o hub 3006 sobe com `OPENCODE_CONFIG_CONTENT='{"mcp":{"rea":{"enabled":false}}}'` na frente do comando, que desliga o REA só para esse processo. A configuração global continua igual, e os agentes OpenCode do Newio mantêm o REA.

Um hub do **Gemini CLI** (`npx @google/gemini-cli --experimental-acp`, porta 3004) está comentado na lista.

## O que cada agente sabe fazer

O demo **não assume** as capacidades de um agente: pergunta no `initialize` e se adapta à resposta.

| Capacidade (`agentCapabilities`) | Se o agente tem | Se não tem |
|---|---|---|
| `loadSession` | Sessões podem ser retomadas depois que a conexão cai | Uma sessão termina com o processo do agente |
| `sessionCapabilities.list` | O chat lista as sessões guardadas de cada pasta | A lista mostra só o que foi criado nesta página |
| `sessionCapabilities.close` / `delete` | "Delete" fecha e apaga no agente | A sessão é só escondida localmente |
| `authMethods` não vazio | Diálogo de login quando o agente pede | — |

As **opções de sessão** também vêm do agente, no `session/new`: modelo, esforço, modo, modo rápido, ADW, roster, time. O demo desenha controles para as que reconhece. Ver [Cards e configuração](cards-e-configuracao.md).

## A ponte do Antigravity (`demo/agy-acp`)

O CLI do Antigravity (`agy`) não fala ACP. A ponte é um agente ACP que roda o `agy` em modo **headless** (`agy -p= --input-format stream-json --output-format stream-json`) e traduz os eventos dele em `session/update`.

```mermaid
sequenceDiagram
  autonumber
  participant C as Cliente ACP (hub)
  participant B as agy-acp
  participant G as agy (stream-json)

  C->>B: session/new {cwd}
  B-->>C: sessionId + opções (modo, modelo de `agy models`)
  C->>B: session/prompt
  B->>G: inicia ou reaproveita o processo (--conversation, flags de permissão)
  B->>G: uma linha JSON com a mensagem
  loop eventos
    G-->>B: step (texto, ferramenta, uso)
    B-->>C: session/update (agent_message_chunk, tool_call…)
  end
  G-->>B: result (resposta, uso, denied_actions)
  alt modo "ask" e houve ações negadas
    B->>C: session/request_permission (as ações negadas)
    C-->>B: permitir uma vez / sempre / negar
    B->>G: roda o turno de novo, com as permissões puladas
  end
  B-->>C: stopReason (com o uso do turno)
```

| Aspecto | Como funciona |
|---|---|
| **Processo** | Um `agy` por sessão, que mantém a conversa aberta e roda um turno por linha escrita no stdin (`agy-process.ts`). Mudar as permissões recria o processo |
| **Modos** (opção `mode`) | `ask`: ações negadas pedem aprovação e o turno é repetido uma vez. `accept-edits`: edições sem perguntar. `plan`: planeja sem editar. `bypass`: tudo sem perguntar (`--dangerously-skip-permissions`) |
| **Permissões** | O `agy` headless não sabe pedir permissão: ele pula o que as regras dele não permitem e informa no fim do turno. No modo `ask`, a ponte então pergunta ao cliente. "Sempre" vale para o resto da sessão |
| **Modelos** | A lista vem de `agy models`. Os ids trazem o nível de esforço (`gemini-3.1-pro-low`, `-high`), que o demo mostra como modelo + esforço |
| **Retomar e listar** | `loadSession` e `list` são suportados. O histórico é lido do transcript que o próprio Antigravity grava (`brain/<conversa>/.system_generated/logs/transcript.jsonl`, `history.ts`) |
| **Uso de tokens** | O `result` do `agy` traz o total **acumulado** da conversa, não o do turno. A ponte calcula o uso do turno somando os passos do próprio turno (`runUsage`) |
| **Binário** | `AGY_BIN`, padrão `agy` |

## Custom Harness

Qualquer agente ACP seu pode entrar como **Custom Harness**: suba-o atrás de um hub na porta 8000, ou mude a URL no modal do card.

```bash
node demo/hub/cli.ts --port 8000 -- <comando do seu agente ACP>
```

## Acrescentar um agente

1. **Confirme que ele fala ACP** pelo stdin e stdout. Se não fala, escreva uma ponte como `demo/agy-acp`.
2. **Escolha uma porta livre** e suba o hub: `node demo/hub/cli.ts --port <n> -- <comando>`.
3. **Acrescente uma entrada em `AGENT_CONFIGS`** (`demo/lib/agents.ts`), com `id`, `name`, `wsUrl` e `command`. Se precisar, use também:
   - `allowedModels`, para restringir os modelos;
   - `effortInModelId`, se o esforço vem no id do modelo;
   - `modelSettingsNote` e `workspaceNote`, notas mostradas no card.
4. **Software Factory:** nada a fazer. Um roster cita o agente pelo `id` (`coding_agent: <id>`), e o factory acha a URL em `AGENT_CONFIGS` (`wsUrlFor`, em `demo/software-factory-acp/config.ts`).
5. **Agents Teams:** cada membro tem a sua URL em `MEMBERS` (`demo/teams-acp/teams.ts`). Acrescente lá um membro que use o agente novo.
6. **Newio:** os tipos de agente ficam em `AGENT_TYPE_OPTIONS` (`demo/lib/newio/agent-types.ts`), e o comando de cada tipo em `demo/newio-connector/launchers.ts`. Lá os agentes são iniciados direto, sem hub.
