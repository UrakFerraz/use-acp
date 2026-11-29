# Tokens por engine

O ACP deixa cada agente informar o uso no fim do turno (`PromptResponse.usage`). O problema é que **cada engine quer dizer uma coisa diferente com esse número**. Isto foi conferido contra os registros que os próprios agentes gravam, e não contra a documentação deles, em 30/09 e 08/10/2026. Cada diferença abaixo já deixou algum número do dashboard errado enquanto o resto do sistema parecia correto.

## O que o `usage` de cada agente cobre

| Agente | O que o `usage` do turno cobre | `usage_scope` | Pensamento |
|---|---|---|---|
| **Claude Code** | O **turno inteiro**, para o modelo principal. Outros modelos citados em `_meta.quota.model_usage` vêm por cima | `turn` | Dentro da saída |
| **Codex** | Só a **última chamada** ao modelo no turno. Num turno de 5 chamadas, informou 50.220 tokens, e o contador do próprio Codex dizia 190.471 | `last_call` | Dentro da saída |
| **OpenCode** | Só o **último passo** do modelo no turno | `last_call` | **Fora** da saída |
| **Antigravity (agy)** | O CLI informa o **total acumulado da conversa**. A ponte do demo agora calcula o uso do turno pelos passos dele (`runUsage`). Quando não consegue, como numa conversa retomada depois de reiniciar, marca o valor como `session_cumulative` | `turn` ou `session_cumulative` | Dentro da saída |
| **Agents Teams** | A soma do supervisor e dos membros no turno | `turn` | Dentro da saída |

Regras que valem para todos:

- **A entrada nunca inclui o cache.** Isso vale até para o Codex: uma linha tinha cache lido de 40.320 e entrada de 9.295. A suposição antiga de que "a entrada da OpenAI inclui o cache" estava errada e foi removida (migration 006).
- **O "total" de cada agente é definido de um jeito**: um conta cache lido e gravado, outro só o lido, outro nenhum. Por isso ele nunca é somado. O total é recalculado a partir das partes (ver [Modelo de dados](modelo-de-dados.md#as-regras-de-contagem), regra 5).

## Como o sistema lida com isso

```mermaid
flowchart TD
  r["usage do turno chega"] --> s{"usage_scope"}
  s -- "turn" --> ok["usa os números como estão"]
  s -- "session_cumulative" --> diff["usa a diferença para a leitura<br/>anterior do mesmo contexto"]
  s -- "last_call" --> part["marca o turno como PARCIAL<br/>os números são um piso"]
  part --> ui["dashboard mostra '≥' e<br/>'N turns counted by the last call only'"]
  newio["Connector Newio (Codex, OpenCode)"] -- "lê o registro do próprio agente<br/>no fim do turno" --> exact["usage_scope = turn<br/>usage_source = engine_log<br/>model_calls, model_exact"]
  exact --> ok
```

- **`usage_scope`** fica gravado em cada linha e diz o que os números cobrem. Quando quem envia não diz, a entrada assume pelo agente: Codex e OpenCode são `last_call`, o resto é `turn` (`backend/src/dimensions.ts`).
- **Os números gravados nunca são reescritos.** As views leem a marca e fazem a conta certa.
- **Um turno `last_call` é um piso.** Por isso os totais do dashboard aparecem como **"≥ 171,6M"**, com uma nota dizendo quantos turnos foram contados só pela última chamada.

### O uso exato no Newio

O connector do Newio controla o processo de cada agente e sabe onde ele grava os próprios registros. No fim de cada turno do Codex e do OpenCode, ele lê esses registros (`demo/newio-connector/engine-usage.ts`):

| Agente | Registro lido |
|---|---|
| Codex | O contador acumulado no arquivo de rollout da sessão, em `<CODEX_HOME>/sessions/<ano>/<mês>/<dia>/rollout-<hora>-<sessão>.jsonl` |
| OpenCode | Uma mensagem por passo do modelo, no banco da sessão (`opencode.db`) |

Com isso, ele grava o uso **do turno inteiro** com `usage_source = engine_log`, mais o número de chamadas ao modelo (`model_calls`) e o modelo que respondeu (`model_exact`).

São formatos privados dos agentes e podem mudar. Cada leitor confere o que encontra e, na dúvida, fica com o que o agente informou pelo ACP.

## Antes de confiar num número novo

Antes de confiar num número de uso de um agente ACP, ou de somá-lo:

1. **Compare um turno de vários passos com o registro do próprio agente**: o rollout do Codex, o `opencode.db` do OpenCode ou os eventos de passo do agy.
2. **Não introduza uma regra por fornecedor sem conferir as linhas gravadas.** A regra "da OpenAI" que existia estava errada.

As regras como foram construídas estão no spec `specs/a0a953d2_high-fidelity-observability.md`, seção 6.
