# Observability

A Observability responde a quatro perguntas sobre tudo o que os agentes fazem:
- **quanto gastaram**, em tokens e custo;
- **quão cheias estão as janelas de contexto**;
- **quanto tempo levaram**;
- **onde**: em qual sessão, agente, modelo, esforço e orquestração.

Ela junta os dados do chat, do Agents Teams, do Software Factory e do Newio numa única tabela, `observability_events`. As regras de contagem ficam definidas uma vez, em views do Postgres.

```mermaid
flowchart LR
  subgraph fontes["Quem envia"]
    chat["Chat (navegador)<br/>registros da biblioteca use-acp"]
    teams["Agents Teams<br/>(pelo navegador: detalhamento no _meta)"]
    fac["Software Factory<br/>(processo Node)"]
    nio["Connector Newio<br/>(processo Node)"]
  end
  chat --> rep["observability-reporter<br/>fila, lotes, nova tentativa"]
  teams --> rep
  fac --> rep2["mesmo reporter<br/>(importado pelo .ts)"]
  nio --> rep3["reporter do connector"]
  rep -- "POST /api/observability/events" --> ing["Ingestão<br/>valida e normaliza"]
  rep2 --> ing
  rep3 --> ing
  ing --> tbl[("observability_events")]
  tbl --> views["Views<br/>observability_usage → observability_spend<br/>observability_cost_deltas, turn_costs"]
  views --> reads["GET /api/observability/*"]
  reads --> dash["Dashboard Observability"]
  reads --> sheet["Usage sheet e Context no chat"]
```

## Páginas

| Página | Conteúdo |
|---|---|
| [Modelo de dados](modelo-de-dados.md) | Sessão raiz e contextos, os tipos de linha, as dimensões, a validação na entrada e as regras de contagem das views (tokens na folha, cumulativo, total recalculado, custo por deltas, estados do custo) |
| [Tokens por engine](tokens-por-engine.md) | O que o `usage` de cada agente realmente significa: turno inteiro, só a última chamada ou total acumulado; onde ficam os tokens de pensamento; por que o painel mostra "≥" e como o Newio lê o registro do próprio agente |
| [Fontes](fontes.md) | Como cada parte do sistema gera e envia seus registros: chat, Teams, Factory, Newio e o relatório de contexto salvo |
| [O dashboard](dashboard.md) | Filtros, os cinco números do topo, tokens e custo, o gasto por dimensão, as sessões, o detalhe de uma sessão (contextos, turnos, gasto), o modal de contexto e o comportamento offline |

## Arquivos

| Arquivo | Papel |
|---|---|
| `src/observability.ts` | Os tipos dos registros que a biblioteca emite (`TurnRecord`, `ContextRecord`) |
| `demo/lib/observability-events.ts` | Converte um registro em linhas da tabela |
| `demo/lib/observability-reporter.ts` | Fila e envio em lotes, também usada pelo Software Factory |
| `demo/lib/observability-merge.ts`, `observability-context.ts`, `observability-dimensions.ts`, `observability-meta.ts`, `observability-api.ts` | Junção dos dados do banco com os da aba, contextos, dimensões e o cliente HTTP |
| `backend/src/routes/events.ts`, `backend/src/dimensions.ts` | Ingestão e derivação das dimensões |
| `backend/src/routes/observability.ts`, `backend/src/queries/*.ts` | As leituras |
| `backend/migrations/001, 004, 005, 006, 012, 013` | A tabela e as views com as regras |
| `demo/components/observability/` | O dashboard |
| `demo/newio-connector/engine-usage.ts`, `observability.ts` | O uso exato lido dos registros do Codex e do OpenCode, e o envio do Newio |
| `demo/software-factory-acp/observability.ts` | O envio do Factory |

O histórico está em `demo/OBSERVABILITY-PLAN.md`, `demo/OBSERVABILITY-DB-PLAN.md` e no spec `specs/a0a953d2_high-fidelity-observability.md` (a seção 6 tem as regras de tokens).
