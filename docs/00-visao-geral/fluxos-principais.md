# Fluxos principais

Quatro caminhos de ponta a ponta, em alto nível. Cada tópico detalha o seu.

## 1. Um prompt no chat

O navegador conversa direto com o agente pelo hub. O backend só recebe a observability.

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuário
  participant B as Navegador (useAcpClient)
  participant H as Hub :3003 (persistente)
  participant A as claude-agent-acp
  participant API as Backend :3010

  U->>B: escolhe o agente e a pasta
  B->>H: WebSocket (subprotocolo acp.client.<id>)
  H->>A: inicia o processo (se ainda não existe)
  B->>H: initialize
  H-->>B: capacidades (o initialize repetido é respondido pelo hub)
  B->>H: session/new {cwd}
  H->>A: session/new
  A-->>B: sessionId, configOptions (modelo, esforço…)
  U->>B: escreve o prompt
  B->>H: session/prompt
  H->>A: session/prompt
  loop durante o turno
    A-->>H: session/update (texto, tool_call, plan, usage)
    H-->>B: session/update (o hub guarda uma cópia)
    opt ferramenta precisa de aprovação
      A->>B: session/request_permission
      U->>B: aprova ou nega
      B-->>A: resposta
    end
  end
  A-->>B: stopReason (fim do turno)
  B->>API: POST /api/observability/events (tokens, tempo, contexto)
```

Se a página recarrega no meio do turno, o processo do agente continua vivo no hub. A página volta com o mesmo client id, pede `session/load`, que o hub responde com os updates guardados, e espera o fim do turno com `_use-acp/await_turn`. Detalhes em [Chat](../01-chat/README.md) e [Harness](../02-harness/README.md).

## 2. Um run do Software Factory

O Software Factory é um agente ACP como os outros. A diferença é que, por dentro, ele chama outros agentes, um por papel, e registra cada fase no backend.

```mermaid
sequenceDiagram
  autonumber
  participant B as Navegador (chat)
  participant F as Hub :3009 → Software Factory
  participant R as Hubs dos papéis (ex.: :3003)
  participant API as Backend :3010
  participant UI as Tela Software Factory

  B->>F: session/prompt "/plan_build_test --config claude <pedido>"
  F->>F: carrega o roster e trava a pasta (.factory/lock)
  F->>API: POST /api/factory/ingest (run começou)
  loop para cada fase do ADW
    alt fase de agente (plan, build, review…)
      F->>R: abre conexão efêmera e session/new {cwd: pasta}
      F->>R: session/prompt (prompt do papel)
      R-->>F: envelope JSON
      F->>F: gates (artefatos, testes…). Se falha, a correção volta ao agente
    else fase de código (test, commit…)
      F->>F: roda testes / git
    end
    F->>API: ingest (fase, eventos, envelope, gates)
    F-->>B: session/update (card da fase, plano, atividade)
  end
  F->>API: ingest (run terminou: success ou fail)
  F-->>B: linha final (✅ / ❌) e stopReason
  UI->>API: GET /api/factory/runs/<run> (a cada 1s enquanto roda)
```

Detalhes em [Software Factory](../04-software-factory/README.md).

## 3. Um card do Kanban

O Kanban não executa nada sozinho. O backend guarda o card, e um worker separado faz o trabalho.

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuário
  participant K as Tela Kanban
  participant API as Backend :3010
  participant W as Kanban worker
  participant C as Chooser (hub :3003)
  participant F as Software Factory (hub :3009)

  U->>K: arrasta o card para In Progress
  K->>API: POST /kanban/cards/<id>/move → run_state = pending
  W->>API: POST /kanban/worker/claim (a cada 2s)
  API-->>W: card (run_state = choosing)
  alt card sem ADW
    W->>C: "qual ADW?" (sessão curta, pasta vazia)
    C-->>W: {adw, reason, confidence}
  end
  W->>API: state running (ADW e motivo)
  W->>F: session/new {cwd: pasta do card} + "/<adw> --config <roster> <card>"
  F-->>W: primeiro update com o id do run
  W->>API: state running (acp_session_id, adw_run_id)
  F-->>W: fim do turno
  W->>API: GET /factory/runs/<run> (resultado)
  W->>API: state succeeded → card vai para Review (ou failed / cancelled)
  K->>API: GET /kanban/cards (a cada 2s) e o progresso do run
```

Detalhes em [Kanban](../06-kanban/README.md).

## 4. Uma mensagem num grupo do Newio

No Newio, os agentes não são abertos pelo navegador. O connector os mantém rodando e entrega a cada um as mensagens das conversas de que participa.

```mermaid
sequenceDiagram
  autonumber
  participant U as Humano (navegador)
  participant API as Backend :3010
  participant D as Connector Newio
  participant A as Agente (processo ACP)
  participant M as mcp-server.ts do agente

  U->>API: POST /newio/conversations/<grupo>/messages
  API->>API: grava, calcula menções e quem recebe
  API-->>U: SSE /newio/stream (a mensagem aparece)
  API-->>D: SSE /newio/daemon/stream (entrega para cada agente do grupo)
  D->>D: route key (ex.: hub ou grp:<id>) → sessão ACP do agente
  D->>A: session/prompt com o bloco <newio_event>
  A-->>D: session/update (texto, pensamento, tool_calls)
  opt agente usa ferramentas do Newio
    A->>M: ferramenta MCP (memória, ler conversa, falar em outra conversa…)
    M->>API: /newio/agent/tools/<nome> (token do agente)
  end
  D->>API: POST /newio/daemon/agents/<id>/messages (a resposta em texto)
  API-->>U: SSE (a resposta do agente aparece no grupo)
```

Quando os agentes respondem uns aos outros, o connector limita quantas mensagens de agente seguidas uma conversa aceita, para a troca não durar para sempre. Detalhes em [Newio](../07-newio/README.md).
