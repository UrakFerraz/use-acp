# Worker e chooser

## O laço do worker

`demo/kanban-worker/` é um processo Node (`pnpm kanban:worker`). A cada 2 s, ele roda um `tick()`:

```mermaid
flowchart TD
  tick["tick()"] --> cancels["GET /worker/cancels<br/>cancela os cards pedidos"]
  cancels --> room{"Menos de --max<br/>cards rodando?"}
  room -- "não" --> stop["espera o próximo tick"]
  room -- "sim" --> hub{"GET :3009/status<br/>o factory responde?"}
  hub -- "não" --> stop
  hub -- "sim" --> claim["POST /worker/claim"]
  claim -- "nenhum card" --> stop
  claim -- "card" --> start["começa o card em paralelo"]
  start --> claim
```

### Um card, do começo ao fim

```mermaid
sequenceDiagram
  autonumber
  participant W as Worker
  participant API as Backend
  participant C as Chooser (:3003)
  participant F as Factory (:3009)

  W->>W: ADW = adw_override do card?
  alt sem ADW
    W->>C: sessão curta, numa pasta vazia: "qual ADW?"
    C-->>W: {adw, reason, confidence}
  end
  Note over W: se o card saiu de In Progress nesse meio tempo → cancelled, sem run
  W->>API: running {chosen_adw, choice_reason}
  W->>F: conexão própria (efêmera), session/new {cwd: pasta do card}
  W->>F: session/prompt "/<adw> --config <roster> <título>\n\n<descrição>"
  F-->>W: 1º update com _meta factory → id do run
  W->>API: running {acp_session_id, adw_run_id}
  F-->>W: fim do turno (stopReason, linha final)
  W->>API: GET /factory/runs/<run> (até o status sair de running)
  W->>API: succeeded / failed / cancelled / queued
```

| Passo | Detalhe |
|---|---|
| Pedido ao factory | `/<adw> --config <roster> <título>` e a descrição embaixo. Um card só com título leva o prefixo `Task:`, para o factory não ler o título como caminho de arquivo (`request.ts`) |
| Conexão | Um `AcpMember` por card, com `cwd` = a pasta do card (`factory-client.ts`). O hub sem client id inicia **um processo do factory por card**, então pastas diferentes rodam lado a lado. Nada do factory é alterado: nem o `--workspace` de lançamento, nem as outras sessões |
| Resultado | Quem decide é o **registro do run** no backend (`factory_runs.status`), não o `stopReason`. Sem registro, vale a linha final do factory (✅/❌/⏹) |
| Pasta ocupada | Se o factory responde "workspace busy" (um run iniciado fora do board), o card volta para a fila e espera 30 s |
| Outros erros | Pasta inexistente, roster inválido, agente fora do ar: o card falha com a mensagem do factory |
| Informes | Repetidos por cerca de 1 minuto se o backend estiver fora ou responder com erro 5xx, por exemplo enquanto o `--watch` recarrega. Assim, um informe final perdido não deixa um card preso em `running`. Uma recusa 4xx é definitiva |

### Cancelar

Quando o card sai de In Progress, o backend o marca `cancelling`, e o próximo `tick()` encontra o pedido:

| Situação | O que o worker faz |
|---|---|
| O run está rodando | Manda `session/cancel` ao factory, que aborta o run e os membros. O card termina `cancelled` |
| Ainda está escolhendo o ADW | Marca para cancelar. Quando o chooser responde, o worker informa `cancelled` sem iniciar o run |
| Não há nada deste worker rodando o card | Informa `cancelled` direto |

`Ctrl+C` no worker cancela os cards em andamento e espera os informes antes de sair.

### Recuperar depois de reiniciar

**Parar o worker encerra os runs dele.** O hub encerra o processo do factory de uma conexão quando ela fecha. Ao subir com o **mesmo `--id`**, o worker lê os cards que segurava (`/worker/held`) e resolve cada um (`recoveryReport`):

| Situação encontrada | Resultado |
|---|---|
| O run nunca começou (sem `adw_run_id`) | Volta para a fila (`queued`, sem espera) |
| O run terminou e tem registro | O resultado do registro |
| O registro diz `cancelled` ("factory process closed") e ninguém pediu para cancelar | `failed`, com "the kanban worker stopped during the run … retry the card" |
| O registro ainda diz `running` | `failed`: o run morreu com a conexão |
| O card estava `cancelling` | `cancelled` |

Se o worker não voltar, o backend resolve sozinho: depois de 1 minuto sem nenhuma chamada do worker, os cards que ele segurava ficam `failed` (ou `cancelled`, se estavam `cancelling`). Veja "O worker sumiu" em [ciclo-do-card.md](ciclo-do-card.md).

## O chooser

`demo/kanban-worker/chooser.ts`. Para um card sem ADW, o worker abre uma **sessão curta** num agente ACP, Claude Code pelo hub 3003 por padrão, e pergunta qual ADW usar.

**O prompt** (`choosePrompt`) é montado a partir do catálogo do próprio factory e tem:
- cada ADW com o id, a descrição e as fases que sempre rodam;
- regras de escolha em ordem, resumidas abaixo;
- o título, as etiquetas e a descrição do card;
- o formato da resposta: só o JSON `{"adw", "reason", "confidence"}`.

| Tipo de tarefa | ADW |
|---|---|
| Pergunta sobre o código, "onde fica X" | `scout` |
| Só um plano ou spec | `plan` |
| Documentar mudanças já feitas | `document` |
| Só rodar lint, typecheck e testes | `quality` |
| Edição trivial (texto, nome, config) | `prompt` |
| Mudança pequena | `build_test` se a tarefa fala de testes, senão `build` |
| Feature ou correção real | `plan_build_test` (a escolha usual) |
| Mudança espalhada num projeto com lint e typecheck | `plan_build_test_quality` |
| Arriscada (segurança, pagamentos, perda de dados) | `build_review`, ou `simple_sdlc` se também for grande |
| Feature grande que deve terminar revisada e documentada | `simple_sdlc` |

Na dúvida entre dois, o prompt manda ficar com o que tem mais verificações.

**A resposta** é lida pelo mesmo extrator de JSON do factory. Um esquema zod aceita só ids de ADW conhecidos. Se a resposta não serve, o chooser pede uma vez, na mesma sessão, só o JSON. Se falhar de novo, o card **falha** com "Couldn't choose an ADW: … Pick one on the card and retry". **Nunca há ADW padrão em silêncio.**

**O motivo** vai para o card como "<motivo> (<confiança> confidence)" e para a linha do tempo.

**Isolamento.** A sessão do chooser abre numa **pasta vazia própria** (`$TMPDIR/kanban-chooser`), nunca no repositório do card. O `AcpMember` aprova sozinho qualquer pedido de permissão, então o chooser não pode estar onde poderia mudar código. Um chooser que lê o repositório antes de escolher fica como melhoria futura.

**Resultado medido:** em 6 tarefas de tipos diferentes, o chooser acertou o ADW esperado em todas, em 8 a 11 s cada.

## Progresso e commits na tela

A tela busca o run por trás de cada card que tem `adw_run_id` (`demo/hooks/use-kanban-runs.ts`). Um run em andamento é buscado a cada 2 s; um terminado, uma vez, junto com os eventos para achar os commits.

- **Barra** (`demo/lib/kanban/progress.ts`, `runProgress`): fases terminadas ÷ (fases que já rodaram + as ainda certas do catálogo, `remainingPlanned`), a mesma conta do waterfall do factory. É violeta rodando, verde no sucesso (100% mesmo que fases opcionais não tenham rodado) e vermelha na falha. A legenda mostra "Stage 3/5 · build (builder)", "Failed at plan (planner)" ou "5/5 stages".
- **Commits** (`runCommits`): os eventos `log` com `{sha, message}` que as fases de commit gravam. O card em Review mostra o último, e a ficha mostra todos.

## Testes

| Arquivo | Cobre |
|---|---|
| `backend/src/kanban/rules.test.ts` | As transições |
| `backend/src/routes/kanban.test.ts` | A API contra um esquema temporário: fila por pasta, retry, retry com ADW, cancelamento, recuperação, linha do tempo |
| `demo/kanban-worker/worker.test.ts` | O laço com backend e factory falsos: sucesso, falha, cancelamento, pasta ocupada, limite de cards, factory fora do ar, recuperação, novas tentativas de informe, chooser, isolamento da pasta |
| `demo/kanban-worker/chooser.test.ts` | O prompt, a leitura da resposta, a segunda tentativa, a desistência e o hub fora do ar |
| `demo/lib/kanban/*.test.ts` | Rotas, filtros, posições, selos, progresso e commits |
