# O ciclo do card

## O card

`kanban_cards` (`backend/migrations/017_kanban.sql`, tipos em `backend/src/kanban/contract.ts`):

| Grupo | Campos |
|---|---|
| Tarefa | `title`, `description`, `priority` (low, medium, high), `due_date`, `labels` |
| Onde e como | `folder` (caminho absoluto), `adw_override` (ADW pedido pelo card, ou nulo para o chooser escolher), `config_id` (roster, padrão `claude`) |
| Posição | `column_id` (backlog, in_progress, review, done) e `position`. A posição é um número com casas decimais: um card solto entre dois outros fica com o valor do meio, e ninguém mais é renumerado |
| Run | `run_state`, `chosen_adw`, `choice_reason`, `acp_session_id`, `adw_run_id` (o id do run no factory), `error` |
| Worker | `claimed_by`, `claimed_at`, `requested_at` (ordem da fila), `retry_at` |
| Tempos | `started_at`, `finished_at`, `created_at`, `updated_at` |
| Launchpad (migrações `021` e `022`) | `branch` (a `aos/*` que o run empurrou, esperando aprovação), `run_adw` (o ADW deste run quando o card o pediu: `lp_release` ou `lp_revert`), e o release no ar: `release_sha`, `release_from` (a tag que rodava antes), `release_base` (onde `production` estava antes), `release_url`, `released_at`, `reverted_at`. Veja [o launchpad em produção](../11-launchpad-producao/README.md#o-card-do-kanban) |

`kanban_card_activity` guarda uma linha por acontecimento (`kind`, `text`), como "moved from Backlog to In Progress", "ADW scout: …", "factory run caa10dbd" ou "run succeeded". A ficha do card mostra essas linhas.

## O estado do run

```mermaid
stateDiagram-v2
  [*] --> idle: card criado
  idle --> pending: entra em In Progress
  pending --> choosing: worker pegou (claim)
  queued --> choosing: worker pegou de novo (depois de retry_at)
  choosing --> running: ADW definido, run iniciado
  choosing --> queued: pasta ocupada fora do board
  running --> queued: pasta ocupada fora do board
  running --> succeeded: run ok → card vai para Review
  choosing --> failed: chooser falhou / sem ADW / erro
  running --> failed: run falhou / pasta inexistente / worker reiniciou
  pending --> idle: saiu de In Progress antes do worker
  queued --> idle: saiu de In Progress antes do worker
  choosing --> cancelling: saiu de In Progress
  running --> cancelling: saiu de In Progress
  cancelling --> cancelled: worker cancelou
  cancelling --> succeeded: o run terminou antes do cancelamento
  choosing --> failed: o worker sumiu (1 min sem chamar)
  running --> failed: o worker sumiu (1 min sem chamar)
  cancelling --> cancelled: o worker sumiu (1 min sem chamar)
  failed --> pending: Retry / Retry with ADW / volta para In Progress
  cancelled --> pending: Retry / volta para In Progress
  succeeded --> pending: Run again (Review/Done → In Progress)
```

Só três estados **ocupam a pasta**: `choosing`, `running` e `cancelling`. Enquanto um card está num deles, nenhum outro card da mesma pasta é pego.

## As regras de movimento

As regras ficam em `backend/src/kanban/rules.ts`, como funções puras com testes:

| Movimento | Efeito no run |
|---|---|
| Para **In Progress**, com o run parado (`idle`, `failed`, `cancelled`, `succeeded`) | **Run novo**: `pending`, `requested_at = agora`, e limpa o ADW escolhido, os ids, o erro e o worker do run anterior |
| Para In Progress, ainda `cancelling` | **Recusado**: `still_cancelling` |
| Saindo de In Progress com `pending` ou `queued` | Volta a `idle`: o pedido é retirado |
| Saindo de In Progress com `choosing` ou `running` | `cancelling`: o worker vai cancelar |
| Outros movimentos | Só mudam a coluna e a posição |
| **Retry** (`failed` ou `cancelled`) | Run novo. Se o card não estava em In Progress, vai para o fim dela. Com `adw_override`, grava esse ADW no card |
| **Editar** o ADW fora de Backlog | Recusado (`override_backlog_only`). A única exceção é o Retry com ADW |
| **Editar** a pasta com o run ativo | Recusado (`run_active`) |
| **Excluir** com `choosing`, `running` ou `cancelling` | Recusado (`run_active`) |
| **Worker sumiu**: o card está `choosing`, `running` ou `cancelling` e o worker que o pegou não chama o backend há mais de 1 minuto | `failed`, com "the kanban worker … stopped reporting … retry the card" (`cancelling` vira `cancelled`). Quem faz isso é o próprio backend (`expireTransition`); veja abaixo |

### O worker sumiu

Toda chamada do worker a `/api/kanban/worker/*` grava um sinal de vida em `kanban_workers.last_seen` (migração `018`). O laço do worker chama `/worker/cancels` a cada 2 s, mesmo parado, então esse sinal nunca fica velho enquanto ele está vivo.

A cada 15 s, o backend procura cards presos por um worker calado há mais de `KANBAN_WORKER_STALE_MS` (padrão 60 000) e os encerra (`sweepStaleClaims` em `backend/src/routes/kanban.ts`). Um worker sem linha em `kanban_workers` conta a partir do `claimed_at`. A busca só começa depois que o backend está no ar há mais que esse limite, porque logo depois de reiniciar (inclusive no `--watch`) todo sinal de vida parece velho.

Sem isso, um card ficava `running` para sempre quando a máquina reiniciava no meio do run: o processo do factory morria com a conexão, mas só um worker com o **mesmo `--id`** voltando resolvia o card. Um informe atrasado do worker depois disso é recusado com `not_held`.

### O que o worker pode informar

Só o worker que pegou o card pode informar sobre ele (`not_claimed`), e só enquanto o card está `choosing`, `running` ou `cancelling` (`not_held`):

| Informe | Efeito |
|---|---|
| `running` | Grava o ADW e o motivo da escolha, e depois a sessão e o id do run. Com `cancelling`, mantém `cancelling` e só guarda os ids |
| `queued` | Solta o card até `retry_at` (padrão 30 s). Com `cancelling`, termina como `cancelled` |
| `succeeded` | `finished_at`. Se o card está em In Progress, **move para o fim de Review** |
| `failed` | `finished_at` e `error`. O card fica em In Progress |
| `cancelled` | `finished_at` |

## A fila por pasta

`POST /kanban/worker/claim` entrega **um** card pronto, ou nenhum. Um card está pronto quando cumpre três condições:

1. está `pending`, ou `queued` com o `retry_at` já passado;
2. nenhum card da mesma pasta está `choosing`, `running` ou `cancelling`;
3. nenhum pedido **mais antigo** (`requested_at`) da mesma pasta está esperando. Isso vale até para um card `queued` que ainda não pode ser pego: **ele segura o lugar dele na fila**.

A consulta usa `FOR UPDATE SKIP LOCKED`, então dois workers nunca pegam o mesmo card. O card pego vira `choosing`, com `claimed_by` igual ao id do worker.

```mermaid
flowchart LR
  a["Card A /repo<br/>pedido 10:00"] --> q{"pasta /repo<br/>livre?"}
  b["Card B /repo<br/>pedido 10:01"] --> q
  c["Card C /outro<br/>pedido 10:02"] --> q2{"pasta /outro<br/>livre?"}
  q -- "sim, e A é o mais antigo" --> runA["A roda"]
  runA -. "B espera: 'Queued: folder busy'" .-> b
  q2 -- "sim" --> runC["C roda em paralelo"]
```

## Escrita condicional

Toda mudança, seja um movimento, uma edição, um Retry ou um informe do worker, segue o mesmo caminho:

1. lê o card;
2. calcula a mudança;
3. grava **só se** o card ainda está no mesmo `run_state` e na mesma coluna;
4. se mudou nesse meio tempo, lê de novo e recalcula, até 5 vezes. Depois disso, responde `409 busy`.

Sem essa regra, um movimento que cruzasse com um informe do worker podia deixar o card preso em `cancelling` para sempre. A exclusão é condicional do mesmo jeito.

## API

Todas sob `/api/kanban` (`backend/src/routes/kanban.ts`). As recusas vêm como `{ error: <código>, message }`, com status 404 ou 409.

| Rota | Para quê |
|---|---|
| `GET /cards`, `POST /cards` | Listar; criar (vai para o fim do Backlog) |
| `GET /cards/:id`, `PATCH /cards/:id`, `DELETE /cards/:id` | Ler, editar e excluir |
| `POST /cards/:id/move {column_id, position?}` | Mover. Sem posição, vai para o fim da coluna |
| `POST /cards/:id/retry {adw_override?}` | Tentar de novo, opcionalmente com um ADW |
| `POST /cards/:id/release` | "Aprovar e publicar": só em Review, com `branch` e sem run ativo; põe o card em In Progress com `run_adw = lp_release` |
| `POST /cards/:id/revert` | "Reverter": só com o release no ar e sem run ativo; `run_adw = lp_revert` |
| `GET /cards/:id/activity` | A linha do tempo |
| `POST /worker/claim {worker_id}` | Pegar um card pronto |
| `POST /worker/cards/:id/state {worker_id, run_state, …}` | Informar o andamento |
| `GET /worker/held?worker_id=` | Os cards que o worker segura: para recuperar depois de reiniciar |
| `GET /worker/cancels?worker_id=` | Os cards que o worker deve cancelar |

Não há autenticação, como no resto do backend local.
