# A tela de chat

A tela de chat é montada em `demo/acp-demo.tsx`, com os componentes de `demo/components/`. Esta página diz o que cada parte mostra e de onde vem.

```mermaid
flowchart LR
  subgraph side["Barra lateral (app-sidebar.tsx)"]
    nav["Navegação<br/>Chat · Observability · Software Factory · Kanban · Newio"]
    peek["Peek (agentes do Newio)"]
    harness["Harness: um card por agente"]
    teams["Agents Teams: escolha do time"]
    factory["Software Factory: ADW e roster"]
    connection["Connection: conectar / desconectar"]
    sessions["Sessions: lista, nova, apagar"]
  end
  subgraph main["Área principal"]
    header["Cabeçalho (chat-header.tsx)<br/>agente · sessão · pasta · Context · Usage"]
    timeline["Timeline (timeline-components.tsx)"]
    mates["Teammates (teammates-panel.tsx)"]
    perm["Pedido de permissão (permission-request.tsx)"]
    composer["Composer (chat-composer.tsx)<br/>texto · comandos / · modo · modelo e esforço"]
  end
  harness --> header
  sessions --> timeline
  timeline --> mates
  perm --> composer
```

## Barra lateral

| Grupo | O que faz |
|---|---|
| **Navegação** | Troca de tela (ver [Visão geral](../00-visao-geral/README.md#as-telas-do-demo)) |
| **Peek** | Atalhos para a janela de Peek dos agentes do Newio |
| **Harness** | Um **card por agente** (`agent-card.tsx`), com estado da conexão, pasta de trabalho e modelo quando já se sabe qual é. Clicar seleciona o agente. A engrenagem abre as configurações dele (`agent-config-dialog.tsx`) sem selecioná-lo. Um agente vivo que não está selecionado pode ser desconectado dali |
| **Agents Teams** | O card do Teams e a escolha do time. Escolher um time seleciona o agente Teams e muda a opção `team` da sessão |
| **Software Factory** | O card do factory, a escolha do **ADW** e do **roster**. Escolher troca para o agente factory e muda as opções `adw` e `config` da sessão (`demo/lib/factory-selection.ts`) |
| **Connection** | Conectar e desconectar o agente selecionado |
| **Sessions** | As sessões do agente selecionado na pasta atual. Ver [Sessões](sessoes.md) |

### Configuração de modelo e esforço

O modelo, o esforço e o modo rápido só existem **dentro de uma sessão**: o agente os oferece como *config options* na resposta do `session/new`. Por isso o demo guarda duas coisas por agente (`demo/lib/agent-config.ts`):

- **as opções que o agente ofereceu da última vez** (`acp-demo:options-by-agent`), para mostrar a escolha antes de qualquer sessão aberta;
- **o que você escolheu** (`acp-demo:config-by-agent`), aplicado na próxima sessão nova daquele agente.

Os controles (`model-settings.tsx`) aparecem desabilitados até o agente informar as opções. Alguns agentes embutem o esforço no id do modelo em vez de usar uma opção separada. A lista de modelos permitidos fica em `demo/lib/model-allowlist.ts`.

## Cabeçalho

| Elemento | De onde vem |
|---|---|
| Nome do agente, número de mensagens, sessão e pasta | O estado do chat |
| **Context** (`context-button.tsx`) | O selo mostra quanto da janela de contexto a sessão ocupa (`sessionUsage`). O modal pede ao agente seu relatório de contexto quando ele tem um, como o `/context` do Claude Code. O pedido vai como um *aside*, fora da timeline, e o texto é interpretado por `demo/lib/claude-context.ts`. |
| **Usage** (`observability-sheet.tsx`) | Tokens e tempo de cada turno (`turnUsages`, `turnTimings`) e o uso da sessão |

## Timeline

`NotificationTimeline` desenha as notificações da sessão ativa, agrupadas por `groupNotifications`:

| Tipo | Como aparece |
|---|---|
| Mensagem do usuário | Balão do usuário |
| `agent_message_chunk` | Texto do agente, com os pedaços seguidos juntados e o Markdown renderizado (`streamdown`) |
| `agent_thought_chunk` | Bloco de pensamento recolhível |
| `tool_call` / `tool_call_update` | Card da ferramenta (`tool-call.tsx`), com status, conteúdo e **diffs** de arquivos |
| `plan` | Card do plano, com as entradas e seus estados |
| Mudança de modo ou de opções | Linha de sistema |
| Conexão e erros | Linha de conexão, ou cartão de erro com os detalhes em JSON |

Enquanto um turno corre, uma linha "o agente está trabalhando" diz o que ele está fazendo (`agentActivity`). A timeline segue a última mensagem e oferece um botão para voltar a ela quando você rola para cima (`use-stick-to-bottom.ts`).

## Teammates

Quando o agente é o **Agents Teams** ou o **Software Factory**, os updates dos membros ou das fases chegam marcados com `_meta["use-acp/teammate"]` (`demo/lib/teammates.ts`). O painel `TeammatesPanel` separa o trabalho de cada um do texto do supervisor, com o estado, a tarefa recebida, as ferramentas usadas e a resposta. No factory, cada fase é um "teammate".

## Permissões

Quando há um pedido pendente, `PermissionRequest` aparece acima do composer com as opções que o agente ofereceu, como "permitir uma vez", "sempre" ou "recusar". A escolha volta ao agente pela biblioteca (ver [A biblioteca](biblioteca-use-acp.md#permissões)). Um pedido de um agente em segundo plano marca o card dele na barra lateral.

## Composer

| Recurso | Como funciona |
|---|---|
| Texto | Enviado como `session/prompt`. Antes, `ensureSessionLive` garante que o processo conhece a sessão |
| **Comandos `/`** | O agente anuncia os seus (`available_commands_update`), e o composer os lista para inserir. No factory, cada ADW é um comando, como `/plan_build_test` |
| **Modo** | Os modos da sessão, como "build" e "plan" no OpenCode. Agentes que expõem o modo como *config option* são adaptados para o mesmo seletor (`demo/lib/session-mode.ts`), e a mudança vai por `session/set_config_option` |
| Cancelar | `session/cancel` interrompe o turno |

## Observability a partir do chat

O chat passa `onObservabilityRecord` para a biblioteca. Cada registro vira uma ou mais linhas em `POST /api/observability/events`, por `demo/lib/observability-reporter.ts` e `observability-events.ts`. Num turno do Teams, os membros viram linhas próprias, cada uma no contexto do membro e marcada como incluída no turno do supervisor, para não contar duas vezes. Ver [Observability](../05-observability/README.md).
