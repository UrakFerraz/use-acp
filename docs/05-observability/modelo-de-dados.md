# Modelo de dados

Tudo vive numa só tabela, `observability_events`. O tipo da linha (`kind`) diz quais grupos de colunas ela preenche, e `attributes` (jsonb) guarda o que é específico de um agente. Um sinal novo vira um `kind` ou um atributo novo, não uma tabela nova. As **regras de contagem** ficam nas views, definidas uma vez (migrations 004, 006, 012 e 013). Nenhuma tela refaz a conta.

## Sessão raiz e contextos

```mermaid
flowchart TD
  root["Sessão raiz (session_id)<br/>a conversa do chat; também é um contexto"]
  root --> t["context: membro 'claude' do Teams<br/>kind teammate"]
  root --> p["context: papel 'planner' de um run<br/>kind factory_agent"]
  root --> b["context: papel 'builder' de um run<br/>kind factory_agent"]
  t --> s["context: subagente<br/>kind subagent"]
```

| Conceito | Significado | Coluna |
|---|---|---|
| Sessão raiz | A sessão ACP em que o usuário conversa, a que a barra lateral lista | `session_id` |
| Contexto | **Uma janela de contexto**: a sessão ACP de algum agente. A sessão raiz também é um contexto | `context_id` |
| Pai | O contexto que o criou. O de um membro do Teams é a raiz | `context_parent_id` |
| Tipo do contexto | `session`, `teammate`, `factory_agent` ou `subagent` | `context_kind` |
| Rótulo | Nome legível, como "Planner". Nulo na raiz | `context_label` |
| Harness | Quem orquestra: `direct`, `teams`, `software-factory`, `newio` ou `custom` | `harness` |
| Agente | O agente ACP que rodou aquele contexto | `agent_id` |
| Fornecedor | `anthropic`, `openai`, `google` ou nulo | `vendor` |
| Modelo e esforço | O modelo **sem** o sufixo de esforço, e o nível de pensamento | `model`, `effort` |
| Inclusão | Os tokens e o custo desta linha **já estão** dentro da linha do pai | `included_in_parent` |

### Tipos de linha (`kind`)

| Tipo | O que é | Obrigatório |
|---|---|---|
| `turn` | Um turno terminado numa sessão raiz | início, fim e duração |
| `agent_turn` | Um turno dentro de um contexto filho, como um membro ou um papel. `parent_id` aponta o turno da raiz quando se sabe qual é (Teams) e fica nulo quando não (Factory) | `context_id` |
| `context` | Uma leitura de `usage_update`: ocupação da janela e custo acumulado de um contexto | `context_used` e `context_size` |
| `teammate` | Formato antigo, ainda aceito por uma versão. Vira `agent_turn` na entrada | `parent_id` |

## A entrada (`POST /api/observability/events`)

`backend/src/routes/events.ts`:

1. **Valida** com zod: no máximo 500 linhas por requisição, os campos obrigatórios por tipo e limites de tamanho e de valor.
2. **Normaliza** (`normalizeEvent`):
   - converte o `teammate` antigo em `agent_turn`;
   - separa o esforço embutido no id do modelo (`gemini-3.1-pro-high` → modelo `gemini-3.1-pro`, esforço `high`);
   - preenche o que o cliente não mandou, com as regras de `backend/src/dimensions.ts`: `context_id` = a sessão, `context_kind` = `session`, harness pelo agente, fornecedor pelo prefixo do modelo ou pelo agente, `usage_scope` e `thought_in_output` pelo agente.
   - **O que o cliente mandou sempre vence.**
3. **Grava** com `ON CONFLICT (id) DO NOTHING`. O `id` é criado pelo cliente, então reenviar é inofensivo.

As regras de `dimensions.ts` são as mesmas que a migration 004 usou para preencher as linhas antigas, e um teste (`dimensions.test.ts`) confere que o TypeScript e o SQL concordam.

## As regras de contagem

| # | Regra | Onde |
|---|---|---|
| 1 | **Tokens contados na folha.** `observability_spend` dá uma linha por unidade de gasto: cada `agent_turn`, mais cada `turn` **menos** os tokens dos filhos `included_in_parent`. O que sobra é o gasto do próprio agente raiz, como o supervisor do Teams. Agrupar por modelo credita os tokens de cada membro ao modelo dele | 004 |
| 2 | **Custo por deltas, por contexto.** O custo do ACP é acumulado por sessão. A view de deltas subtrai leituras consecutivas do mesmo contexto e moeda. Um valor que caiu significa que o agente recomeçou e conta inteiro. Somar os deltas num intervalo dá o custo naquele intervalo. Sempre por moeda | 004, 005 |
| 3 | **Escrita idempotente**: ids do cliente, `ON CONFLICT DO NOTHING` | 001 |
| 4 | **Total acumulado vira diferença.** Uma linha `session_cumulative` guarda o total do contexto até ali. O que o turno usou é a diferença para a linha anterior do mesmo contexto. Um total que caiu conta inteiro. O valor gravado nunca é alterado | 013 |
| 5 | **O total é recalculado** a partir das partes, igual para todos: entrada + saída + cache lido + cache gravado, mais os tokens de pensamento **só** quando o agente os conta fora da saída. O "total" do agente fica em `reported_total_tokens` e nunca é somado, porque cada engine o define de um jeito | 013 |
| 6 | **Uma linha `last_call` é parcial**: os números são da última chamada ao modelo, então são um **piso** do turno quando ele fez mais de uma | 013 |
| 7 | **Velocidade.** `model_ms` é a duração do turno sem o tempo esperando respostas de permissão. `output_tokens_per_second` é a saída dividida por esse tempo, contado desde a primeira saída de qualquer tipo. Inclui o tempo das ferramentas, então mede quão rápido o turno produziu, não a velocidade bruta do modelo. Fica nulo numa linha parcial | 013 |
| 8 | **O custo é só o que o agente informou.** O custo de um turno é a soma dos deltas das leituras feitas durante ele (`observability_turn_costs`). `cost_state` diz qual dos três casos é: `paid` (acima de zero), `zero` (há leitura com custo, e elas somam zero) ou `unreported` (nenhuma leitura com custo pertence ao turno) | 013 |

### Taxa de acerto do cache

`prompt_tokens` = entrada + cache lido + cache gravado, **para todo agente**: a entrada nunca inclui o cache, nem no Codex (migration 006). A taxa de acerto é `cache lido ÷ prompt_tokens`. A conta vive só na view; o cliente nunca a refaz.

## As views

```mermaid
flowchart TD
  ev[("observability_events")] --> usage["observability_usage<br/>uma linha por turn / agent_turn<br/>com o uso do PRÓPRIO turno (regras 4–7)"]
  ev --> deltas["observability_cost_deltas<br/>observability_context_cost_deltas<br/>(regra 2)"]
  deltas --> tc["observability_turn_costs<br/>custo de cada turno (regra 8)"]
  tc --> usage
  usage --> spend["observability_spend<br/>contado na folha (regra 1)"]
  spend --> q["consultas do dashboard<br/>(backend/src/queries)"]
  deltas --> q
```

## As leituras

| Rota | Para quê |
|---|---|
| `GET /observability/summary` | Totais e o agrupamento por dimensão (`groupBy`) para os filtros |
| `GET /observability/sessions` | As sessões raiz, com gasto, custo e o pico da janela |
| `GET /observability/turns` | Os turnos de uma sessão, com o detalhe calculado |
| `GET /observability/contexts` | Os contextos de uma sessão |
| `GET /observability/contexts/:id/timeline` | As leituras de um contexto no tempo |
| `GET /observability/filters` | Os valores possíveis de cada filtro |

Os filtros comuns (`backend/src/queries/common.ts`) são: intervalo de tempo, agente, modelo, sessão, harness, fornecedor, esforço, contexto e tipo de contexto. Os valores vão sempre como parâmetros, nunca colados no SQL.
