# Fontes: quem envia o quê

Quatro partes do sistema geram linhas de observability. Todas chegam ao mesmo `POST /api/observability/events`.

| Fonte | Processo | Gera |
|---|---|---|
| Chat | Navegador | Um `turn` por turno, um `context` por mudança de janela ou custo e um `context` com o relatório `/context` salvo |
| Agents Teams | Navegador, a partir do `_meta` da resposta do Teams | Um `agent_turn` por membro, e um `context` se o membro informou a janela dele |
| Software Factory | Processo do factory (Node) | Um `agent_turn` por envio a um papel e um `context` com a janela do papel |
| Newio | Processo do connector (Node) | O turno de cada agente, com o uso exato quando o registro do agente pode ser lido, e as leituras da janela |

## Chat e Agents Teams

```mermaid
sequenceDiagram
  autonumber
  participant L as Biblioteca use-acp
  participant C as acp-demo.tsx
  participant E as observability-events.ts
  participant R as Reporter (fila)
  participant B as Backend

  L->>C: onObservabilityRecord(TurnRecord ou ContextRecord)
  C->>E: toObservabilityEvents(registro, agente)
  E-->>C: linhas: turn (+ agent_turn e context por membro, se for um turno do Teams)
  C->>R: enqueue(linhas)
  Note over R: espera até 2 s por companhia
  R->>B: POST /api/observability/events (até 500 linhas)
  alt 2xx
    B-->>R: salvo: sai da fila
  else rede fora ou 5xx
    R->>R: mantém e tenta de novo com espera crescente
  else 4xx
    R->>B: reenvia uma a uma: só a linha recusada é perdida (com log)
  end
```

O que fica em cada linha:

- **Um turno de chat** vira um `turn` com o tempo medido pelo cliente: início, fim, primeiro pedaço, primeira saída, espera por permissão e quantas ferramentas usou. O uso informado pelo agente, o modelo e o esforço do momento, o `stopReason` e o erro, se houve. O `turn` é gravado na sessão raiz.
- **Um turno do Teams** traz no `_meta["use-acp/usage"]` o detalhamento por membro. Cada membro vira um `agent_turn` **no contexto do próprio membro**, com `context_kind = teammate`, marcado `included_in_parent` e ligado ao turno do supervisor por `parent_id`. O turno do Teams já inclui os tokens dos membros, então eles são creditados ao modelo de cada um e descontados do resto do supervisor, nunca somados por cima.
- **Uma leitura de janela** (`usage_update`) vira um `context`. Leituras repetidas, com os mesmos números, nem chegam a sair da biblioteca.
- **O relatório `/context`**: quando o botão Context do chat pede ao Claude Code o relatório, o chat guarda o relatório numa linha `context` (`contextReportRow`), junto com uma leitura da janela. Assim, uma aba que não pode perguntar ao agente ainda mostra o último relatório, no modal de contexto do dashboard.

### A fila do navegador

`demo/lib/observability-reporter.ts`:

| Regra | Detalhe |
|---|---|
| Espera | Uma linha espera até 2 s por outras, para irem juntas |
| Lote | Até 500 linhas por requisição |
| Fila | Até 1.000 linhas com o backend fora do ar. Passando disso, as mais antigas caem |
| Reenvio | Seguro: o backend ignora ids que já tem. A espera dobra a cada falha, de 1 s até 30 s |
| Ao fechar a aba | As requisições usam `keepalive`, para a última remessa chegar mesmo com a página saindo |
| Pendentes | A tela lê as linhas ainda não confirmadas (`pending()`) e as soma ao que veio do banco, para os números não "voltarem" enquanto a fila esvazia |

## Software Factory

`demo/software-factory-acp/observability.ts` usa o **mesmo reporter**, que o processo Node importa direto pelo `.ts`. A cada envio a um papel, grava:

- um **`agent_turn`** no contexto daquele papel (`context_kind = factory_agent`, rótulo = o papel, como "Planner"), dentro da sessão de chat que pediu o run, com tokens, modelo e esforço usados;
- um **`context`** com a janela do papel.

O `parent_id` fica nulo, porque o turno do chat que disparou o run não tem um id conhecido pelo factory. O destino é `FACTORY_OBSERVABILITY_URL`, ou o backend do tracer. As linhas são esvaziadas com prazo no fim do run e quando o processo fecha, e **nunca** fazem um run falhar.

## Newio

O connector (`demo/newio-connector/observability.ts`) grava, para cada agente, o **turno** com `harness = newio`, e as **leituras da janela**. Para Codex e OpenCode, ele lê o uso exato do registro do agente e marca `usage_source = engine_log` (ver [Tokens por engine](tokens-por-engine.md#o-uso-exato-no-newio)). Também guarda a última leitura informada por sessão, para não repetir uma leitura igual.
