# Trace e telas

Um run aparece em dois lugares:

1. **No chat que o pediu**, em tempo real, pelos `session/update` do ACP: um plano, um card por fase e uma linha final.
2. **Na tela Software Factory** (`#/factory`), lido do backend, que guarda o trace completo de cada run.

```mermaid
flowchart LR
  run["Run (runner.ts)"] -- "updates ACP" --> chat["Chat<br/>plano + cards das fases + painel de teammates"]
  run --> tracer["tracer.ts<br/>(fila, agrupa, reenvia)"]
  tracer -- "POST /api/factory/ingest<br/>a cada 500 ms (já, nos eventos urgentes)" --> api["Backend"]
  tracer -- "cópia local" --> jsonl[".factory/sessions/&lt;run&gt;/events.jsonl"]
  api --> db[("factory_runs, factory_phases,<br/>factory_events, envelopes, gates,<br/>agent_sessions, prompts")]
  ui["Tela Software Factory"] -- "GET /api/factory/runs… (polling)" --> api
  run -- "turnos e janelas dos papéis" --> obs["/api/observability/events"]
```

## O tracer

`demo/software-factory-acp/tracer.ts` grava cada acontecimento do run em dois lugares: um arquivo JSONL, que é o registro bruto, e o backend, que é a cópia consultável que as telas leem.

| Regra | Detalhe |
|---|---|
| **Nunca derruba um run** | Todo método é "dispara e esquece". Backend fora do ar, rede instável ou fila cheia nunca lançam erro dentro do runner |
| Fila e lotes | Até 2.000 itens. Lotes de até 500 eventos, 100 envelopes e 200 gates por envio |
| Ritmo | Envia a cada 500 ms, e **na hora** num evento urgente: `phase_start`, `phase_end`, `agent_end`, `error`, `gate_fail` |
| Falhas de envio | Nova tentativa com espera crescente, de 250 ms até 10 s. Uma recusa 4xx do backend é logada e o lote descartado |
| Agrupamento | Linhas com a mesma chave são juntadas antes do envio: o mais novo vence campo a campo, e o `rev` maior vence |
| No backend | Runs, fases, sessões de agente e prompts são gravados por **upsert com `rev`**: uma linha fora de ordem nunca volta atrás, e um campo nulo não apaga o que já foi gravado. Eventos, envelopes e gates só são inseridos |
| Fim do run | `tracer.close(5000)`: esvazia a fila com prazo de 5 s antes de o prompt responder |
| Batimento | Enquanto o run está `running`, o tracer reenvia a linha do run depois de 15 s sem nenhum envio. Assim uma chamada longa a um agente não parece um processo morto |

O destino é `FACTORY_API_URL`, ou o `observability.api` do roster.

### Run cujo processo sumiu

Só o processo da fábrica encerra um run. Se ele morre de vez (reboot, `kill -9`, o hub derrubou o processo), ninguém manda o status final. Por isso o backend cuida disso:

- Todo lote de `/factory/ingest` grava `factory_runs.heartbeat_at = now()` nos runs a que suas linhas pertencem (migração 019).
- A cada 15 s, o backend procura runs `running` sem nenhum envio há mais de `FACTORY_RUN_STALE_MS` (padrão 60 s). Um run de antes da migração conta a partir do `updated_at`. Esses runs viram `fail`, com `ended_at` e o erro "the factory process stopped reporting", e suas fases ainda `running` também viram `fail`. As fases `queued` ficam como estão.
- A busca só começa depois que o backend está no ar há mais que esse limite, para que um restart não falhe runs vivos.
- O `rev` não muda. Se o processo estava vivo, o próximo batimento dele tem `rev` maior e devolve o run a `running`.

### Eventos do trace

`phase_start`, `phase_end`, `agent_start`, `agent_end`, `tool_call`, `handoff`, `gate_pass`, `gate_fail`, `log`, `error`. As ferramentas que cada agente usa viram eventos `tool_call` com início e fim reais, ligados à fase ativa daquele papel (`member-events.ts`).

### Rotas do backend

| Rota | Para quê |
|---|---|
| `POST /factory/ingest` | Recebe os lotes do tracer |
| `GET /factory/runs` | Lista, com filtros `status`, `acpSessionId`, `includeArchived`, `before` e `limit`. Cada run vem com as fases |
| `GET /factory/runs/:run` | Um run, com fases, sessões dos agentes e uso |
| `GET /factory/runs/:run/events` | Eventos com cursor (`after`), para seguir um run sem baixar tudo de novo |
| `GET …/envelopes`, `…/gates`, `…/phases/:fase/prompts` | Os envelopes, as verificações e os prompts compilados de uma fase |
| `POST /factory/runs/:run/archive` | Esconde o run da lista |

## O que o chat recebe

`progress.ts` traduz o run em ACP:

| Update | Quando |
|---|---|
| Linha inicial `▶ <ADW> · <run> · config <roster> · #/factory/<run>` | Começo do run. O hash leva à tela do run |
| `plan` | A cada fase que começa ou termina: as fases que já rodaram mais as que ainda virão (`remainingPlanned`). Uma fase que falhou aparece como concluída, com "[failed: …]" |
| `tool_call` por fase | Abre o card da fase, com `_meta` de teammate (para o painel) e `_meta["use-acp/factory"]` (run e fase) |
| Atividade | No máximo uma linha a cada 750 ms por fase, como a ferramenta em uso, uma correção de gate ou um veredito |
| `tool_call_update` final | Concluída ou falha, com o resumo ou o erro e a duração |
| Linha final | ✅ sucesso, com fases, tempo, tokens e custo; ❌ falha, dizendo em qual fase e por quê; ⏹ cancelado; ⚠ bloqueado, dizendo o que o usuário precisa fazer |

Um card de fase que ficou aberto porque o processo morreu é fechado como "interrompido" quando a sessão é recarregada.

## A tela Software Factory

As rotas ficam no hash (`demo/lib/factory-route.ts`), então um run é um link e o voltar funciona:

| Rota | Tela |
|---|---|
| `#/factory` | A grade de runs |
| `#/factory/<run>` | A página do run, com o waterfall |
| `#/factory/<run>/<fase>` | A mesma página, com o detalhe da fase aberto embaixo |

### A grade de runs (`factory-runs-grid.tsx`)

- **Um card por run**, do mais novo para o mais antigo: o pedido, o ADW, o status, o tempo e um **waterfall em miniatura**.
- **"This chat" × "All runs".** A primeira opção mostra os runs da sessão de chat ativa. Sem sessão ativa, ela não mostra nada, em vez de ampliar em silêncio para todos.
- **Arquivar** tira o card na hora. Se o backend recusar, o card volta.
- **Atualização:** a cada 2 s enquanto algum run está rodando, e a cada 15 s quando nenhum está. Fica parada com a aba escondida.

### A página do run (`factory-run-page.tsx`)

Mostra o pedido, como o run foi (status, duração, tokens, custo), o waterfall e a fase aberta. Enquanto o run está rodando, atualiza a cada 1 s (`use-factory-run.ts`) e segue os eventos pelo cursor. Envelopes e gates só são buscados de novo quando um evento indica que mudaram. Depois que o run termina, faz uma última busca e para.

### O waterfall (`factory-waterfall.tsx`, `demo/lib/factory-waterfall.ts`)

**Uma linha por fase**, em ordem, com o tempo correndo da esquerda para a direita. Cada barra tem a **cor do dono da fase** (`demo/lib/factory-palette.ts`): engineer, cada papel, quality e git. Assim, o olho segue as passagens de bastão descendo em cascata: engineer → planner → builder → testes → reviewer → git → documenter.

| Elemento | Regra |
|---|---|
| Zona do pedido | A fase `request` ocupa uma faixa fixa de 12% à esquerda |
| Barras | A partir do primeiro início depois do pedido. Uma barra nunca se sobrepõe à anterior (cascata) e tem largura mínima de 3,5%. Tudo é reescalado para caber, sem rolagem horizontal |
| Eixo | Marcas de tempo em deslocamentos (0s, 30s, 1m), posicionadas pela mesma conversão das barras, para continuarem verdadeiras depois do ajuste |
| Rodando | A barra pulsa e cresce até "agora". Um run terminado nunca muda de tamanho |
| Falha | A barra fica hachurada e marcada |
| Ainda por vir | Linhas tracejadas no fim (até 24% da largura), só enquanto o run roda |
| Ferramentas | Marquinhas dentro da barra, no instante de cada `tool_call` |

### O detalhe da fase (`factory-phase-detail.tsx`)

Abre embaixo do waterfall, com seções:

| Seção | Conteúdo |
|---|---|
| **request** | O que a fase recebeu |
| **agent config** | O papel, o agente ACP, o modelo e o esforço usados |
| **compiled prompts** | O system e o user exatamente como foram enviados |
| **gates** | Cada verificação, tentativa por tentativa, com a evidência |
| **cost** | Tokens e custo da fase |
| **outputs** | O envelope e o handoff |
| Eventos | Todos os eventos da fase, do mais antigo para o mais novo. Cada linha abre o conteúdo completo (`factory-event-list.tsx`) |

## Observability

Além do trace próprio, cada envio a um papel vira um `agent_turn` na observability (`demo/software-factory-acp/observability.ts`). Ele fica no contexto daquele papel, `factory_agent`, dentro da sessão de chat que pediu o run, junto com uma leitura da janela de contexto do papel. Esses registros são esvaziados com prazo no fim do run e quando o processo fecha, e **nunca** fazem um run falhar. Ver [Observability](../05-observability/README.md).
