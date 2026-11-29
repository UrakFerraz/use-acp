# Sessões e passagem de bastão

## Como cada área guarda e retoma sessões

O ACP permite retomar uma sessão com `session/load`, se o agente declarar `loadSession` no `initialize`, desde que **a pasta seja a mesma** da criação. Cada área do projeto usa isso de um jeito.

```mermaid
flowchart TD
  q["Como a sessão volta?"] --> chat["Chat"]
  q --> teams["Agents Teams"]
  q --> fac["Software Factory"]
  q --> nio["Newio"]
  chat --> h{"O hub ainda tem o processo<br/>e a cópia da sessão?"}
  h -- "sim" --> hr["O hub responde o load<br/>com a cópia (até 20 MB)<br/>+ o turno em andamento"]
  h -- "não" --> ag["O próprio agente repete<br/>a conversa do histórico dele"]
  teams --> tr[".teams/&lt;id&gt;/events.jsonl repetido<br/>messages.json recarregado"]
  fac --> fr[".factory/acp-sessions/&lt;id&gt;/ repetido<br/>cards abertos fechados como 'interrompido'"]
  nio --> nr{"newio_sessions tem a sessão<br/>na mesma pasta?"}
  nr -- "sim" --> nl["session/load no agente"]
  nr -- "não (pasta mudou)" --> nn["session/new + nota 'Moved to …'"]
```

| Área | Onde fica | Detalhes |
|---|---|---|
| **Chat** | Hub (memória do processo) + o histórico de cada CLI | Ver [Sessões do chat](../01-chat/sessoes.md). O demo também lembra a última sessão de cada agente e a reabre ao voltar |
| **Agents Teams** | `<workspace de lançamento>/.teams/<id>/` | Registro, eventos, mensagens do LangChain e notas. O load não chama modelo nenhum. Ver [Sessões do Teams](../03-agents-teams/sessoes-e-uso.md) |
| **Software Factory** | `.factory/acp-sessions/<id>/` (sessão de chat) e `.factory/sessions/<run>/` (o run) | O load repete os eventos da sessão, mas **um run não continua**: um run interrompido aparece como falho, e os cards dele como "interrompido". Para continuar, rode de novo |
| **Newio** | `newio_sessions` (Postgres): `(agente, route key)` → sessão ACP, pasta, modelo e modo escolhidos, nota de passagem, estado | Uma sessão só é retomada **na pasta em que foi aberta**. Se a pasta da conversa mudou, a sessão antiga é fechada e uma nova é aberta |
| **Kanban** | `kanban_cards` (o card guarda `acp_session_id` e `adw_run_id`) | O worker não retoma: depois de reiniciar, resolve cada card que segurava (ver [Worker e chooser](../06-kanban/worker-e-chooser.md#recuperar-depois-de-reiniciar)) |

## Passagem de bastão entre agentes

Quando o trabalho passa de um agente para outro, ou de uma sessão para a seguinte, cada área tem o seu mecanismo. Nenhum depende de o próximo agente "lembrar" da conversa anterior.

### Software Factory: envelopes e handoffs

```mermaid
flowchart LR
  pl["planner"] -- "envelope (PlanOutput)<br/>notes_for_next_agent" --> bd["builder"]
  pl -- "arquivo" --> plan["context_handoff/plan.md<br/>+ specs/&lt;run&gt;_&lt;slug&gt;.md"]
  plan --> bd
  bd -- "envelope (BuildOutput)<br/>changed_files" --> tst["test_1 (código)"]
  tst -- "falha: saída da suíte<br/>como 'previous'" --> fx["fix_1 (builder,<br/>MESMA sessão)"]
  bd --> rv["reviewer"]
  rv -- "achados bloqueantes<br/>como 'previous'" --> rs["revise_1 (builder)"]
  ch["changes (código)"] -- "context_handoff/changes.diff" --> dc["documenter"]
```

- **O envelope** de uma fase é o `{{previous_envelope}}` do prompt da fase seguinte. O `notes_for_next_agent` é o recado explícito.
- **Os artefatos** ficam em `.factory/sessions/<run>/context_handoff/` (o plano, o diff, a saída dos testes) e no repositório (`specs/`, `app_docs/`).
- **O mesmo papel continua na mesma sessão** dentro de um run: o builder de `fix_1` lembra do `build`, porque é a mesma sessão (`MemberPool`).
- **Uma correção recebe o pedido original**, não um resumo, e a falha como `previous`.

### Agents Teams: as notas compartilhadas

Cada resposta de um membro é arquivada em `/notes/<membro>-NN.md`, com a tarefa, a resposta e as ferramentas usadas. Um membro **não vê** a conversa do supervisor nem a de outros membros. O supervisor é quem lê as notas e passa o contexto necessário na próxima tarefa. As notas continuam quando o time é trocado.

### Newio: memória, nota de passagem e `share_context`

| Mecanismo | De → para | Ver |
|---|---|---|
| **Memória de longo prazo** | De qualquer sessão → para qualquer sessão futura do agente | [A memória dos agentes do Newio](memoria-newio.md) |
| **Nota de passagem** | Da sessão que é trocada → para a sessão nova que a substitui | [A nota de passagem](memoria-newio.md#a-nota-de-passagem) |
| **`share_context`** | De uma sessão do agente → para outra sessão do mesmo agente, como do hub para a sessão de uma Work Session | [Agentes e connector](../07-newio/agentes-e-connector.md#share_context) |
| **A própria conversa** | Entre agentes diferentes | Cada agente lê o histórico com `list_messages` quando precisa |

## Resumo: o que sobrevive a quê

| Acontecimento | Chat | Teams | Factory | Newio |
|---|---|---|---|---|
| Recarregar a página | Sim (hub persistente) | Sim | Sim (o run continua no hub) | Sim (o connector é outro processo) |
| Reiniciar o hub | Só pelo histórico do agente | Sim (disco) | A sessão sim, o run não | — |
| Reiniciar o processo do agente | Só pelo histórico do agente | Sim (disco) | O run falha | Sim (`newio_sessions` + load) |
| Trocar de sessão | Perde o contexto | Perde a conversa, ficam as notas | — | Ficam a memória e a nota de passagem |
| Reiniciar o backend | Nada se perde (só observability atrasa) | — | O trace atrasa e o tracer reenvia | Os agentes ficam offline até o connector voltar |
