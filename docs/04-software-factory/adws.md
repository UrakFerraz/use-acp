# ADWs: os workflows do factory

## ADW: AI Developer Workflow

Um ADW é uma **receita fixa de fases** que rodam em ordem para fazer um tipo de tarefa. Algumas fases são feitas por agentes, as outras por código comum. O nome vem do projeto de onde o factory foi portado, o [`disler/super-simple-software-factory`](https://github.com/disler/super-simple-software-factory) (branch `example`).

Os 12 ADWs ficam em dois lugares:
- **`demo/software-factory-acp/adw-catalog.ts`:** a descrição de cada um. Esse arquivo não depende de nada do Node, então o navegador também o importa, para o seletor de ADW e para as fases "ainda por vir" do waterfall.
- **`demo/software-factory-acp/adws/`:** a implementação, um arquivo por ADW.

### Tipos de fase

| Tipo | Quem faz | Exemplos |
|---|---|---|
| **agent** | Um turno de IA, feito por um **papel** (planner, builder, reviewer, documenter ou scout). O roster decide em qual agente e modelo cada papel roda | `plan`, `build`, `fix_1`, `review_1`, `document` |
| **code** | Trabalho determinístico, sem IA | `test_1` (roda a suíte), `verify_1` (lint, typecheck, build e testes), `commit` (git), `changes` (captura o diff) |
| **engineer** | O pedido do humano, registrado como primeira fase | `request` |

A regra do projeto de origem: **o que dá para escrever como comando vira código.** Rodar os testes ou fazer um commit custa milissegundos e dá sempre a mesma resposta. Agentes ficam com o que exige ler e decidir.

### Os 12 ADWs

| ADW | Papéis | Fases |
|---|---|---|
| `prompt` | builder (ou `--agent`) | request → prompt. O menor ADW: um agente, um prompt, rastreado de ponta a ponta |
| `scout` | scout | request → scout. Acha e relata onde as coisas estão. Não muda nada |
| `plan` | planner | request → plan. Transforma o pedido num spec que o builder consegue implementar sem perguntar nada |
| `build` | builder | request → build. Implementa. Sem commit e sem testes |
| `build_review` | builder, reviewer | build → review/revise, com até 2 revisões |
| `build_test` | builder | build → test/fix, com até 3 rodadas. Sem commit |
| `document` | documenter | changes (diff contra uma base) → document |
| `plan_build` | planner, builder | plan → build → commit. Sem testes, sem revisão |
| `plan_build_test` | planner, builder | plan → build → test/fix (até 3 rodadas) → commit, **só se a suíte passar** |
| `plan_build_test_quality` | planner, builder | plan → build → verify/fix (lint, typecheck, build e testes) → commit quando tudo passa |
| `quality` | nenhum | Só as checagens determinísticas |
| `simple_sdlc` | os quatro | O ciclo completo, abaixo |

Os limites dos laços são constantes do catálogo:
- `MAX_FIX_LOOPS = 3`: rodadas de teste e correção.
- `BUILD_REVIEW_MAX_REVISIONS = 3`: no `build_review`, até 3 revisões, o que dá até 2 rodadas de correção.
- `SDLC_MAX_REVISIONS = 2`: no `simple_sdlc`.

### Fases opcionais e o "ainda por vir"

O catálogo lista para cada ADW as fases **no pior caso**, marcando as opcionais. Uma `fix_1` só roda se `test_1` falhar. Uma `test_2` é **certa depois de** uma `fix_1` (`certainAfter`). `remainingPlanned(planejadas, já_rodadas)` calcula o que ainda vai rodar: o que vem depois da última fase executada, menos as opcionais que nada tornou certas. Esse resultado alimenta duas coisas: o **plano** que o chat mostra e as linhas tracejadas no fim do **waterfall**.

## Os ADWs principais em diagrama

### `plan_build_test`

```mermaid
flowchart TD
  req["request (engineer)"] --> plan["plan (planner)<br/>gates: artifactsExist, filesNonEmpty"]
  plan --> build["build (builder)<br/>gate: diffMatchesClaims"]
  build --> t1["test_1 (quality)"]
  t1 -- "verde" --> commit["commit (git)<br/>mensagem do builder"]
  t1 -- "vermelho" --> f1["fix_1 (builder)<br/>recebe a falha como 'previous'"]
  f1 --> t2["test_2"]
  t2 -- "verde" --> commit
  t2 -- "vermelho" --> f2["fix_2"] --> t3["test_3"]
  t3 -- "verde" --> commit
  t3 -- "vermelho" --> f3["fix_3"] --> fail["run falha<br/>(nada é commitado)"]
  commit --> ok["run success"]
```

Uma suíte vermelha **não** faz a fase de teste falhar, porque o executor fez o seu trabalho e quem falhou foi o código. Quem falha é o **run**, conferido no fim, depois do laço limitado de correções. As correções reaproveitam o **pedido original** e recebem a falha como `previous`.

### `build_review`

```mermaid
flowchart TD
  req["request"] --> build["build (builder)"]
  build --> r1["review_1 (reviewer)<br/>gates: artifactsExist, verdictConsistent"]
  r1 -- "aprovado" --> ok["run success"]
  r1 -- "rejeitado" --> v1["revise_1 (builder)"] --> r2["review_2"]
  r2 -- "aprovado" --> ok
  r2 -- "rejeitado" --> v2["revise_2"] --> r3["review_3"]
  r3 -- "aprovado" --> ok
  r3 -- "rejeitado" --> fail["run não aceito"]
```

O `verdictConsistent` confere se o veredito do reviewer bate com o que ele próprio relatou. Três casos são contradição: um "aprovado" com itens bloqueantes, um "aprovado" com requisitos não atendidos e uma rejeição que não aponta problema nenhum. Nesses casos, o gate devolve a contradição ao reviewer.

### `document`

```mermaid
flowchart LR
  req["request"] --> ch["changes (git)<br/>resolve a base e grava o diff"]
  ch -- "diff vazio" --> fail["falha: nada mudou desde a base"]
  ch --> doc["document (documenter)<br/>lê o diff inteiro e escreve em app_docs/"]
```

A base do diff é **resolvida, não presumida**:

| Situação | Base usada |
|---|---|
| Fora do branch base | O branch inteiro mais a árvore de trabalho |
| No branch base | O que não foi commitado |
| Árvore limpa | O último commit |

O motivo da escolha fica no trace (`BaseRef.reason`). `--base <ref>` força uma base.

## SDLC: Software Development Life Cycle

SDLC é a sequência padrão por que uma mudança passa: **planejar → construir → testar → revisar → documentar**. No factory, também é o nome do ADW mais completo, o `simple_sdlc` (`adws/simple-sdlc.ts`):

```mermaid
flowchart TD
  req["request"] --> plan["plan (planner)"] --> cp["commit_plan (git)"]
  cp --> build["build (builder)"]
  build --> tests["test_N / fix_N<br/>até 3 rodadas"]
  tests -- "vermelho no fim" --> fail["run falha"]
  tests -- "verde" --> rev["review_N / revise_N<br/>até 2 revisões"]
  rev --> q{"houve revisão<br/>e foi aprovada?"}
  q -- "sim" --> retest["retest (quality)"]
  q -- "não" --> cb
  retest --> cb["commit_build (git)"]
  cb --> ch["changes (git)<br/>diff contra o sha do início"]
  ch --> doc["document (documenter)"] --> cd["commit_docs (git)"]
  cd --> ok["run success: 3 commits<br/>(plano, código, docs)"]
```

É o único ADW que usa os quatro papéis.

O "simple" é relativo. É uma versão básica de um processo de desenvolvimento de verdade, sem deploy, sem vários revisores e sem aprovação humana no meio.

### Quando usar

O chooser do Kanban escolhe `simple_sdlc` para features grandes que devem terminar revisadas e documentadas, como uma integração de pagamentos. Para uma feature ou correção comum, a escolha usual é `plan_build_test`, que é mais barato e mais rápido e ainda só faz commit com a suíte verde.

## Como rodar um ADW

- **No chat:** escolha o ADW no grupo Software Factory da barra lateral, ou comece a mensagem com o comando dele:
  `/plan_build_test [--agent nome] [--base ref] [--config id] <pedido>`.
  Uma mensagem sem comando usa o ADW da sessão. Um pedido de uma linha só que é o caminho de um arquivo da pasta, como `specs/x.md`, é lido como o conteúdo desse arquivo.
- **No Kanban:** defina um ADW no card, ou deixe o chooser escolher. Ver [Kanban](../06-kanban/README.md).
