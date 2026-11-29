# Dados

O estado do sistema fica em três lugares:

1. **Postgres** (backend): tudo o que mais de um processo precisa ler, ou que precisa sobreviver a uma recarga.
2. **Arquivos em disco**: sessões dos agentes, o trace local dos runs, notas do Teams, mídia do Newio.
3. **`localStorage` do navegador**: só preferências de tela.

## Postgres

São **21 tabelas e 5 views**, criadas pelas migrations numeradas em `backend/migrations/` (de `001` a `017`). O backend aplica as que faltam ao subir (`backend/src/db/migrate.ts`). Cada migration roda em sua própria transação, registrada em `schema_migrations`, sob um advisory lock: dois backends subindo juntos não aplicam a mesma migration duas vezes.

**Regra geral: não há chaves estrangeiras.** As rotas de cada área mantêm as linhas consistentes. Os diagramas abaixo mostram as relações lógicas, ou seja, quais colunas apontam para quais.

### Por área

| Área | Tabelas e views | Migrations |
|---|---|---|
| Observability | `observability_events`; as views `observability_usage`, `observability_spend`, `observability_cost_deltas`, `observability_context_cost_deltas`, `observability_turn_costs` | 001, 004, 005, 006, 012, 013 |
| Software Factory | `factory_runs`, `factory_phases`, `factory_events`, `factory_envelopes`, `factory_gate_results`, `factory_agent_sessions`, `factory_prompts` | 002, 003 |
| Newio | `newio_accounts`, `newio_contacts`, `newio_friend_requests`, `newio_conversations`, `newio_members`, `newio_messages`, `newio_attachments`, `newio_agent_runtimes`, `newio_sessions`, `newio_memory`, `newio_crons`, `newio_events` | 007–011, 014–016 |
| Kanban | `kanban_cards`, `kanban_card_activity` | 017 |
| Infra | `schema_migrations` | criada pelo próprio `migrate` |

### Observability

Uma única tabela de eventos. As views calculam o uso efetivo, o custo e os deltas de custo por contexto.

```mermaid
erDiagram
  observability_events {
    text id PK
    text kind "turn, context, agent_turn"
    text session_id
    text context_id
    text context_parent_id
    text context_kind "session, teammate, factory_agent, subagent"
    text harness
    text model
    int input_tokens
    int output_tokens
    int cached_read_tokens
    int cached_write_tokens
    int context_used
    int context_size
    numeric cost_amount
    text usage_scope
    text usage_source
  }
  observability_events ||--o{ observability_events : "parent_id / context_parent_id"
```

O tópico [Observability](../05-observability/README.md) explica os campos `usage_scope` e `usage_source`, e por que cada engine conta tokens de um jeito.

### Software Factory

```mermaid
erDiagram
  factory_runs ||--o{ factory_phases : "adw_id"
  factory_runs ||--o{ factory_events : "adw_id"
  factory_runs ||--o{ factory_agent_sessions : "adw_id"
  factory_phases ||--o{ factory_envelopes : "phase_id"
  factory_phases ||--o{ factory_gate_results : "phase_id"
  factory_phases ||--o{ factory_prompts : "phase_id"
  factory_runs {
    text adw_id PK "ex.: c30d04b9"
    text adw_name "ex.: adw_plan_build_test"
    text status "running, success, fail, cancelled"
    text acp_session_id
    text workspace
    text config_id
  }
  factory_phases {
    text phase_id PK "adwId_seq_nome"
    int seq
    text kind "engineer, agent, code"
    text owner
    text status "queued, running, success, fail"
  }
  factory_events {
    bigint cursor "ordem de chegada"
    text type "phase_start, tool_call, gate_fail..."
    jsonb payload
  }
```

O factory grava por **upsert com `rev`**: uma linha que chega fora de ordem nunca volta um estado para trás.

### Newio

```mermaid
erDiagram
  newio_accounts ||--o| newio_agent_runtimes : "agent_id (conta de agente)"
  newio_accounts ||--o{ newio_accounts : "owner_id (dono do agente)"
  newio_accounts ||--o{ newio_contacts : "account_id / contact_id"
  newio_accounts ||--o{ newio_friend_requests : "from_id / to_id"
  newio_conversations ||--o{ newio_members : "conversation_id"
  newio_accounts ||--o{ newio_members : "account_id"
  newio_conversations ||--o{ newio_messages : "conversation_id"
  newio_conversations ||--o{ newio_attachments : "conversation_id"
  newio_accounts ||--o{ newio_sessions : "agent_id + route_key"
  newio_accounts ||--o{ newio_memory : "agent_id"
  newio_accounts ||--o{ newio_crons : "agent_id"
  newio_accounts {
    text id PK
    text kind "human, agent"
    text username
    text owner_id
    bool memory_enabled
    text token_hash
  }
  newio_conversations {
    text id PK
    text kind "dm, group, work_session"
    text owner_id
    text working_dir
  }
  newio_messages {
    bigint cursor
    text id
    text sender_id
    text visible_to "null = todos os membros"
  }
  newio_sessions {
    text agent_id
    text route_key "hub, ws:id, grp:id, conv:id..."
    text acp_session_id
    text cwd
  }
```

`newio_events` é o log que alimenta o stream SSE (`/api/newio/stream`). Cada evento tem um `cursor` crescente, então um cliente que reconecta pede o que veio depois do último cursor que viu.

### Kanban

```mermaid
erDiagram
  kanban_cards ||--o{ kanban_card_activity : "card_id"
  kanban_cards }o--o| factory_runs : "adw_run_id → adw_id"
  kanban_cards {
    text id PK
    text column_id "backlog, in_progress, review, done"
    float position
    text folder
    text run_state
    text adw_override
    text chosen_adw
    text adw_run_id
  }
```

## Arquivos em disco

| Onde | O quê | Quem escreve |
|---|---|---|
| `<workspace>/.factory/acp-sessions/<id>/` | Registro e eventos de cada sessão ACP do factory, para `session/load` | Software Factory |
| `<pasta do run>/.factory/sessions/<runId>/` | Cópia local do trace do run (`events.jsonl`) e os handoffs entre fases | Software Factory |
| `<pasta do run>/.factory/lock` | Uma execução por pasta (`WorkspaceLock`). Um lock de processo morto é tomado de volta | Software Factory |
| `<pasta do run>/specs/` | O plano que o planner escreve | Agente planner |
| `<workspace de lançamento>/.teams/<sessão>/` | Sessão, eventos, mensagens e `notes/` com as respostas dos membros | Agents Teams |
| `~/.newio-demo/daemon-token` | O segredo do connector | Backend |
| `~/.newio-demo/media/` | Anexos das conversas | Backend |
| `backend/data/newio/avatars/` | Avatares (ignorado pelo git) | Backend |
| Pastas de cada CLI (`~/.claude`, etc.) | O histórico de sessão de cada agente | Os próprios agentes |

O `.factory/` é adicionado ao `.gitignore` da pasta trabalhada pelo próprio factory (`ensureFactoryGitignore`).

## `localStorage` do navegador

| Chave | O que guarda |
|---|---|
| `acp-demo:ui-state` | Agente, time, ADW e roster escolhidos, a tela aberta e a última sessão de cada agente |
| `acp-demo:cwd`, `acp-demo:cwd-by-agent`, `acp-demo:recent-cwds` | Pasta de trabalho de cada agente e as pastas recentes |
| `acp-demo:config-by-agent` | Modelo, esforço e outras opções escolhidas por agente |
| `acp-demo:options-by-agent` | As opções que cada agente ofereceu da última vez, para o card mostrar antes de conectar |
| `acp-demo:dismissed-sessions` | Sessões escondidas da lista |
| `newio:account-id` | A conta do Newio com que o navegador está "logado" |

No **`sessionStorage`** fica `acp-demo:client-id`, o nome com que a aba se apresenta aos hubs (modo persistente). Uma recarga mantém o nome, então a aba volta aos mesmos processos de agente. Uma aba nova recebe outro nome, então duas abas nunca dividem um agente por acidente.

Nada no armazenamento do navegador é necessário para o sistema funcionar: apagá-lo só volta as escolhas de tela ao padrão.
