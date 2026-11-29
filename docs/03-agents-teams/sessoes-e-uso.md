# Sessões, uso e configuração

## Sessões em disco

O hub roda o Teams em modo persistente para o chat, mas um processo pode morrer ou o hub pode reiniciar. Por isso, **toda sessão do Teams fica em disco** (`demo/teams-acp/session-store.ts`, sobre o `demo/lib/session-log.ts` que o Software Factory também usa):

```
<workspace de lançamento>/.teams/<sessionId>/
├── session.json     registro: pasta de trabalho, time, título, datas
├── events.jsonl     cada session/update enviado ao cliente, na ordem
├── messages.json    as mensagens do LangChain (a memória de conversa do supervisor)
└── notes/           as notas do time: <membro>-NN.md
```

A raiz é a pasta passada em **`--workspace` quando o hub foi iniciado**, não a pasta em que o time trabalha. Assim, escolher a pasta de um projeto não espalha `.teams/` por ele.

```mermaid
flowchart TD
  new["session/new {cwd}"] --> rec["Cria .teams/&lt;id&gt;/session.json<br/>time = opencode-solo"]
  prompt["session/prompt"] --> ev["Cada update vai ao cliente<br/>e para events.jsonl"]
  ev --> msg["Fim do turno (ou falha, ou cancel):<br/>grava messages.json"]
  list["session/list {cwd}"] --> filt["Sessões daquela pasta<br/>com título (alguém escreveu nelas)"]
  load["session/load {sessionId, cwd}"] --> open["Abre o registro e usa a pasta gravada<br/>(o cwd do pedido só vale se a gravada sumiu)"]
  open --> rebuild["Recria o time com a mesma pasta de notas<br/>e as mensagens do LangChain"]
  rebuild --> replay["Repete events.jsonl ao cliente:<br/>a conversa e o painel de teammates voltam"]
  switch["set_config_option team"] --> sw["Fecha os membros, grava o novo time,<br/>recria o supervisor com as MESMAS notas"]
```

Pontos importantes:

- **Recarregar não chama modelo nenhum.** O `session/load` só repete os eventos guardados e reconstrói o estado.
- **Trocar de time mantém a memória.** O novo time encontra as notas do anterior e a conversa continua.
- **A pasta de trabalho de uma sessão é a do registro.** Um cliente que mande outra pasta no load não muda onde o time trabalha.

## Uso de tokens de um turno

Um turno do Teams gasta tokens em dois lugares: nas chamadas do **supervisor** ao modelo e nas sessões ACP de **cada membro**. Os dois chegam em formatos diferentes (o `usage_metadata` do LangChain e o `Usage` do ACP). `TurnUsage` (`demo/teams-acp/turn-usage.ts`) normaliza e soma tudo.

```mermaid
flowchart LR
  sup["Supervisor<br/>handleLLMEnd → usage_metadata"] --> tu["TurnUsage"]
  m["Cada membro<br/>reply.usage + modelo, esforço,<br/>janela e custo da sessão dele"] --> tu
  tu --> resp["Resposta do prompt:<br/>usage = total<br/>_meta['use-acp/usage'] = detalhamento"]
  resp --> browser["Navegador<br/>observability-events.ts"]
  browser --> rows["Linhas em observability_events:<br/>o turno do Teams +<br/>um agent_turn por membro,<br/>no contexto do membro,<br/>included_in_parent"]
```

| Aspecto | Detalhe |
|---|---|
| O que a resposta traz | `usage` com o **total do turno** (supervisor + membros), e `_meta["use-acp/usage"]` com o detalhamento: o supervisor e cada membro, com sessão, modelo e esforço usados, janela de contexto, custo e tempo |
| Membro que não informa tokens | Entra no detalhamento só com o tempo. O OpenCode, por exemplo, nunca informa |
| Janela de contexto | **Não é informada** para o supervisor. O gateway não publica o tamanho da janela, e o Teams não inventa um |
| O modelo do supervisor | Roda **sem streaming**, porque é no `handleLLMEnd` de uma chamada sem streaming que os tokens podem ser lidos |
| Contagem dupla | Cada membro vira uma linha `agent_turn` no **contexto do próprio membro**, marcada `included_in_parent`. Os totais da observability contam só os turnos, sem somar o membro duas vezes |

Ver [Observability](../05-observability/README.md).

## O modelo do supervisor

`demo/teams-acp/config.ts` decide, nesta ordem:

1. **`TEAMS_BASE_URL`** (com **`TEAMS_API_KEY`**): qualquer gateway compatível com OpenAI.
2. Senão, o provider **`omniroute`** configurado em `~/.config/opencode/opencode.jsonc`, que é o mesmo gateway que o OpenCode usa.
3. Senão, erro já no `session/new`: "No supervisor model…". Um modelo ausente é avisado na criação da sessão, não no meio de um turno.

O modelo é `TEAMS_MODEL`, com padrão `auto/best-coding-fast`. O código do Teams não trata o LangSmith: é o próprio LangChain que envia traces, quando as variáveis do LangSmith estão definidas (`LANGSMITH_API_KEY` fica no `.env.local`). Cada execução leva `sessionId`, `teamId` e `model` em `configurable`, para agrupar os traces.

## Pela linha de comando

Para testar um time sem o demo, com os hubs dos membros rodando:

```bash
node demo/teams-acp/cli.ts --team pair "Resuma demo/lib/agents.ts e liste o que ele exporta"
```

As notas vão para `.teams/cli-<timestamp>/`, ou para a pasta dada em `--notes`.

## Testes

`demo/teams-acp/*.test.ts` cobre:

- **times e prompt** (`teams.test.ts`): os nomes das ferramentas, a montagem do prompt e as opções;
- **membros** (`session-config.test.ts`): a escolha de modelo e esforço. O `AcpMember` não tem teste unitário próprio: foi verificado de ponta a ponta, com agentes reais;
- **sessões e uso** (`session-store.test.ts`, `turn-usage.test.ts`): a sessão em disco e a soma de tokens;
- **streaming** (`stream-batch.test.ts`): o agrupamento de texto em lotes;
- **GEO** (`geo.test.ts`): a pontuação e o nome do relatório.
