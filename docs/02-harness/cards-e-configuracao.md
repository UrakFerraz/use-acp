# Cards e configuração

O grupo **Harness** da barra lateral tem **um card por agente** (`demo/components/agent-card.tsx`). Antes era um seletor seguido de controles que mudavam conforme o agente escolhido. O card deixa claro de quem é cada configuração, e o modal permite configurar qualquer agente sem selecioná-lo. A construção está registrada em `demo/AGENT-CARDS-PLAN.md`.

## O card

| Parte | O que mostra |
|---|---|
| Selo de estado | Um estado só, por prioridade (`demo/lib/agent-status.ts`): **Waiting for approval** (amarelo, pulsando) › **Error** › **Processing** (laranja, pulsando: um turno em andamento) › **Connected** (verde) › **Not connected** |
| Nome | O nome do agente. O card selecionado fica destacado |
| Segunda linha | A pasta de trabalho do agente, abreviada (`displayFolder`), e o modelo quando já se sabe qual é |
| Engrenagem | Abre o modal **sem** selecionar o agente |
| Disconnect | Aparece num agente vivo que não está selecionado. Substitui a antiga lista de "background connections" |

Clicar no card seleciona o agente para o chat.

## O modal de configuração

`demo/components/agent-config-dialog.tsx`, um agente por vez, em três seções:

| Seção | Conteúdo |
|---|---|
| **Connection** | A URL do WebSocket e o comando que sobe o hub. Só o **Custom Harness** tem a URL editável |
| **Workspace folder** | O campo `WorkspaceFolder`, ligado à pasta daquele agente (validada pelo backend) |
| **Model and effort** | As escolhas salvas daquele agente. Para o Teams e o Factory, aparece a nota do agente no lugar (`modelSettingsNote`), porque cada membro ou papel roda no seu próprio agente |

## Modelo e esforço

O **modelo** e o **esforço** só existem dentro de uma sessão: o agente os oferece como *config options* na resposta do `session/new`. O demo resolve isso guardando duas coisas por agente (`demo/lib/agent-config.ts`):

```mermaid
flowchart TD
  open["session/new com o agente"] --> seen["Guarda as opções oferecidas<br/>acp-demo:options-by-agent"]
  seen --> show["O card e o modal mostram as opções<br/>com o valor salvo por cima (withSavedValues)"]
  pick["Você escolhe no modal"] --> saved["Guarda a escolha<br/>acp-demo:config-by-agent"]
  saved --> sel{"Agente selecionado<br/>com sessão aberta?"}
  sel -- "sim" --> live["Aplica já: session/set_config_option"]
  sel -- "não" --> next["Aplica logo depois da próxima<br/>session/new daquele agente<br/>(configChangesToApply)"]
  never["Agente nunca teve sessão"] --> disabled["Controles desabilitados:<br/>'Start a session with this agent once…'"]
```

### Esforço embutido no id do modelo

Alguns agentes, como o Antigravity, listam cada nível de esforço como um modelo separado: `gemini-3.1-pro-low`, `gemini-3.1-pro-high`. Nesses casos (`effortInModelId`), `splitModelEffort` (`demo/lib/model-effort.ts`):

- mostra **um modelo por base, mais um controle de esforço**, com a opção derivada `model-effort`;
- na hora de mudar, `resolveModelEffortChange` converte a escolha de volta no id completo (`<base>-<nível>`) que o agente entende.

Agentes que já mandam uma opção de esforço própria, ou cujos ids não trazem nível, passam sem mudança.

### Modelos permitidos

`allowedModels` restringe os modelos que o demo deixa um agente usar (`demo/lib/model-allowlist.ts`):

- **Escolhas filtradas.** `restrictModelOptions` tira da lista os modelos fora dela. Um id `provider/model` também libera as variantes `provider/model/<variante>`.
- **Correção da sessão.** Se uma sessão abre com um modelo fora da lista (`disallowedCurrentModel`), o chat troca para o primeiro modelo permitido. Isso acontece **uma vez por sessão**, para uma falha não virar laço.

Hoje só o **OpenCode** tem a lista: `omniroute/omini-unlimited` e `9router/9router-unlimited`, dois gateways de modelo locais.

### Outras opções

| Opção | Onde aparece |
|---|---|
| Modo rápido e outras opções liga/desliga | O cliente anuncia `session.configOptions.boolean` no `initialize`, então o agente pode oferecer opções booleanas. Elas aparecem nos controles de modelo |
| Modo da sessão (build, plan, ask…) | No composer. Ver [A tela de chat](../01-chat/tela-de-chat.md#composer) |
| ADW e roster | No grupo Software Factory da barra lateral |
| Time | No grupo Agents Teams da barra lateral |

## Testes

As regras puras têm testes em `demo/lib/`: `agent-config.test.ts`, `model-effort.test.ts`, `model-allowlist.test.ts`, `agent-status.test.ts` e `agent-liveness.test.ts`.
