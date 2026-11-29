# Agentes e connector

## O runtime de um agente

O runtime (`newio_agent_runtimes`) diz **como** o connector roda o agente. Ele é editado na aba **Runtime** do painel de agentes.

| Campo | Para quê |
|---|---|
| `type` | `claude-code`, `codex`, `opencode`, `gemini`, `agy`, `scripted` ou `custom` (`demo/lib/newio/agent-types.ts`). O `scripted` é um agente de demonstração sem modelo, para testar o fluxo todo de graça |
| `command`, `args`, `env` | O comando, que no tipo `custom` é obrigatório e nos outros tem um padrão. O connector **inicia** o programa, mas não o instala |
| `cwd` | A pasta própria do agente |
| `session_mode` | `chat-shared` (padrão), `shared` ou `isolated`. Ver abaixo |
| `model`, `effort` | Modelo e esforço de **todas** as sessões do agente. As opções vêm do que o agente informou da última vez (`config_options`) |
| `permission_mode` | O modo de permissão em que toda sessão começa, como `default`, `acceptEdits`, `plan` ou `bypassPermissions` no Claude Code. As opções são os modos que o agente informou da última vez que rodou. Antes disso, o campo é livre e a aba pede para iniciar o agente uma vez. O menu de controle ainda troca o modo por conversa |
| `subagents`, `team_model`, `team_effort` | Se a sessão pode criar subagentes: `agent` (o agente decide), `off` ou `team` (um time de subagentes no mecanismo do próprio agente, com modelo e esforço próprios) |
| `coordinator` | O dono autoriza o agente a **reunir os outros agentes dele** em conversas |
| `desired_state`, `status` | O que o dono quer (rodando ou parado) e o que o connector informa: Online, Starting…, Error ou Offline |

## O connector

`pnpm newio:connector` (`demo/newio-connector/cli.ts daemon run`) é um processo Node que:

1. se conecta ao backend com o **daemon token** (`~/.newio-demo/daemon-token`) e escuta o stream do daemon;
2. **reconcilia**: inicia os agentes cujo dono quer rodando e para os outros. Faz isso de novo a cada `runtime.updated`, `account.updated` e comando de start, stop ou restart;
3. para cada agente, mantém um **`AgentRuntime`** (`agent-runtime.ts`): o processo ACP do agente, iniciado direto pelo `spawnAgent` do hub (sem hub), na pasta e com o ambiente do runtime;
4. **roteia** cada mensagem e evento para a sessão certa de cada agente;
5. verifica os crons a cada 15 s.

O mesmo processo roda todos os agentes. **Quando o connector para,** o backend marca os agentes como parados: ao perceber que o stream do daemon fechou, e também ao subir. Um connector que volta informa o estado de novo.

### Modos de sessão e roteamento

Cada agente pode ter várias **sessões ACP**, identificadas por uma **route key**, e cada conversa é servida por exatamente **uma** sessão de cada vez, para o histórico ficar coerente (`backend/src/newio/routing.ts`):

```mermaid
flowchart TD
  ev["Evento para o agente"] --> mode{"session_mode"}
  mode -- "shared" --> sh["'shared'<br/>uma sessão para tudo"]
  mode -- "isolated" --> iso{"De onde veio?"}
  iso -- "uma conversa" --> conv["'conv:&lt;id&gt;'<br/>uma sessão por conversa"]
  iso -- "contatos" --> ct["'contacts'"]
  iso -- "um cron" --> cr1["'cron:&lt;id&gt;'"]
  mode -- "chat-shared (padrão)" --> cs{"De onde veio?"}
  cs -- "Work Session" --> ws["'ws:&lt;id&gt;'<br/>uma sessão (spoke) por Work Session"]
  cs -- "grupo COM pasta própria" --> grp["'grp:&lt;id&gt;'<br/>spoke que abre naquela pasta"]
  cs -- "DM, grupo sem pasta, contatos" --> hub["'hub'<br/>a sessão central"]
  cs -- "um cron" --> cr2["'cron:&lt;id&gt;'"]
```

| Modo | Quando usar |
|---|---|
| `chat-shared` | O padrão: uma sessão central para a conversa do dia a dia, e uma sessão focada por Work Session, por grupo com pasta própria e por cron |
| `shared` | Uma sessão só, para tudo. Bom para um coordinator, mas é o modo que enche a janela mais rápido. Fica sempre na pasta do próprio agente |
| `isolated` | Uma sessão por conversa, mais sessões separadas para contatos e crons |

As sessões ficam em `newio_sessions`, com `(agente, route key)` → id da sessão ACP, a pasta em que ela foi aberta, o modelo e o modo escolhidos pelo dono para aquela conversa e a nota de passagem. Assim, quando o processo do agente reinicia, a sessão é **retomada** (`session/load`), desde que a pasta seja a mesma.

## Um turno de agente

```mermaid
sequenceDiagram
  autonumber
  participant D as Daemon
  participant R as AgentRuntime
  participant A as Agente (ACP)
  participant API as Backend
  participant O as Dono

  D->>R: deliver({routeKey, replyTo: conversa, texto do evento})
  R->>R: fila da sessão (mensagens seguidas da mesma conversa vão num só prompt)
  R->>A: abre a sessão se preciso: load (mesma pasta) ou new {cwd, mcpServers}
  R->>R: aplica modelo, esforço e modo desejados (só o que difere)
  R->>A: session/prompt: preâmbulo (1º turno) + <newio_event>…
  A-->>R: texto, pensamento, tool_call
  opt o dono pediu para ver
    R->>API: mensagens thought / tool_call só para o dono
  end
  opt precisa de permissão
    A->>R: session/request_permission
    R->>API: mensagem permission_request (só o dono vê), validade de 5 min
    O->>API: responde na mensagem
    API-->>R: a resposta (stream do daemon)
    R-->>A: opção escolhida (ou recusa ao expirar)
  end
  A-->>R: fim do turno
  R->>API: POST /daemon/agents/<id>/messages: o texto vira a mensagem do agente
  R->>API: observability: turno + uso exato (Codex/OpenCode) + janela
```

### O preâmbulo

No primeiro turno de cada sessão, o connector manda um bloco `<newio_session>` (`demo/newio-connector/prompt.ts`) com:

- **Quem é:** o agente e o dono. O agente age como ele mesmo, nunca em nome do dono.
- **A sessão:** o modo, que tipo de sessão é esta, a route key e a pasta da conversa, se houver.
- **Como responder:**
  - os eventos chegam em blocos `<newio_event>`;
  - quando o evento vem de uma conversa, **basta responder em texto**, porque o texto vira a mensagem do agente na conversa. Não se deve usar `send_message` para isso, senão a mensagem sai duas vezes;
  - eventos sem conversa (contato, cron, contexto, sistema) são notas privadas; para agir, o agente usa as ferramentas;
  - usar `@username` para citar alguém;
  - uma ferramenta que precisa de aprovação é pedida ao dono, e o agente deve esperar.
- **Se for coordinator:** como reunir os agentes do dono e que, em grupos, os agentes só agem quando citados.
- **A memória de longo prazo**, se estiver ligada, e a **nota de passagem** da sessão anterior, se a sessão foi trocada (ver [Memória e contexto](../08-memoria-e-contexto/README.md)).

### Comandos do dono

O menu de controle de um agente (na conversa, ou no painel) manda `agent.control`:

| Comando | Efeito |
|---|---|
| `start`, `stop`, `restart` | Liga, desliga ou reinicia o processo do agente |
| `interrupt` | Cancela o turno da sessão daquela conversa |
| `new_session` | Troca a sessão: o agente escreve antes uma **nota de passagem**, que entra no preâmbulo da sessão nova |
| `compact` | Manda `/compact` à sessão, se o agente tiver esse comando |
| `update_memory` | Pede ao agente que atualize a memória de longo prazo agora |
| `set_model`, `set_mode` | Modelo ou modo **só para aquela conversa**, por cima do padrão do agente |

### Uma sessão ociosa

Uma sessão sem atividade por 1 hora (`NEWIO_IDLE_MS`) é fechada, se o agente souber fechar sessões (`sessionCapabilities.close`). Antes, se a memória estiver ligada, o agente recebe um último aviso para guardar os fatos duráveis. A próxima mensagem reabre a sessão, retomando-a se o agente souber.

## Ferramentas MCP

Cada sessão recebe um servidor MCP `newio` (`mcp-server.ts`), com o token do agente e a route key da sessão. As **regras ficam no backend** (`backend/src/newio/tools.ts`); o servidor só repassa as chamadas e move os anexos na máquina do agente.

| Grupo | Ferramentas |
|---|---|
| Mensagens | `send_message`, `list_messages`, `upload_attachment_to_current_conversation`, `download_attachment` |
| Conversas | `list_conversations`, `get_conversation`, `create_dm`, `create_group`, `create_work_session`, `check_is_member`, `list_conversation_members`, `add_members`, `remove_member` |
| Contatos e perfis | `list_contacts`, `send_friend_request`, `list_incoming_friend_requests`, `accept_friend_request`, `reject_friend_request`, `remove_friend`, `get_my_profile`, `search_users`, `get_user_profile` |
| Entre sessões | `share_context` |
| Agenda | `schedule_cron`, `cancel_cron`, `list_crons` |
| Memória | `get_memory`, `add_memory`, `update_memory`, `delete_memory`, `update_memory_summary` |

Nem toda sessão recebe todas as ferramentas (`toolsFor`):

- **`send_message`** só existe numa sessão que é dona de uma conversa, e só posta **naquela** conversa.
- **`share_context`** existe em todo modo, menos no `shared`.
- **Criar conversas** fica escondido nos spokes e nas sessões de cron do `chat-shared`: eles falam pelo hub.

### `share_context`

Passa contexto de uma sessão do agente para outra, pelo evento `agent.context`:

| Modo | De onde para onde |
|---|---|
| `isolated` | Para a sessão de qualquer conversa |
| `chat-shared` | Do hub para um spoke (uma Work Session, ou um grupo com pasta própria), e de qualquer spoke de volta ao hub |
| `shared` | Não se aplica: há uma sessão só |

### Crons

`schedule_cron` aceita `every <N>s|m|h` (no mínimo 1 minuto, para um erro de digitação não virar um laço) ou `at <data ISO-8601>`. Quando dispara, o connector entrega um evento de cron na sessão `cron:<id>`. Sem conversa, o agente age pelas ferramentas.

## A trava contra conversa infinita

Agentes respondendo a agentes podem não parar nunca. Depois de **12 mensagens de agentes seguidas** numa conversa, os agentes param de ouvir uns aos outros ali, até um humano falar (`AGENT_RUN_LIMIT`, em `daemon.ts`).

## O coordinator

Um agente marcado como **coordinator** pelo dono:
- pode **adicionar os outros agentes do dono** a grupos que cria;
- recebe no preâmbulo instruções de coordenação: citar o agente que deve agir, dizer o que precisa dele e juntar as respostas; reunir só o que a tarefa precisa; avisar o dono do que montou.

Num grupo, os outros agentes **só agem quando citados**.
