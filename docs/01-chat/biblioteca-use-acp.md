# A biblioteca use-acp

`use-acp` é o pacote npm deste repositório: hooks React para o ACP sobre WebSocket. Ele não tem interface. Entrega o estado e as funções, e a aplicação desenha a tela.

## Uso mínimo

```tsx
import { useAcpClient } from "use-acp";

function Chat() {
  const acp = useAcpClient({
    wsUrl: "ws://localhost:3003/message",
    clientId: sessionStorage.getItem("client-id") ?? undefined, // opcional: modo persistente do hub
    onObservabilityRecord: (record) => enviarParaOndeQuiser(record),
  });

  async function comecar() {
    await acp.agent?.initialize({ protocolVersion: 1, clientCapabilities: {} });
    await acp.agent?.newSession({ cwd: "/caminho/do/projeto", mcpServers: [] });
  }

  async function perguntar(texto: string) {
    if (!acp.agent || !acp.activeSessionId) return;
    await acp.agent.prompt({
      sessionId: acp.activeSessionId,
      prompt: [{ type: "text", text: texto }],
    });
  }
  // acp.notifications tem o que o agente disse; acp.pendingPermission, o pedido em aberto
}
```

## API do hook

### Opções (`UseAcpClientOptions`)

| Opção | Padrão | Para quê |
|---|---|---|
| `wsUrl` | obrigatória | A URL do agente (do hub) |
| `autoConnect` | `true` | Conectar ao montar e sempre que `wsUrl` mudar |
| `reconnectAttempts`, `reconnectDelay` | `3`, `2000` ms | Novas tentativas quando a conexão cai |
| `keepAlive` | `false` | Manter vivas as conexões com outros agentes ao trocar de `wsUrl`. Com um hub efêmero, cada conexão mantida é um processo vivo |
| `clientId` | — | Nome desta página para um hub que mantém agentes entre recargas. Vai como o subprotocolo `acp.client.<id>`. É lido só na primeira conexão |
| `clientOptions` | — | Callbacks extras do cliente ACP (`onRequestPermission`, `onSessionNotification`, `onRpcError`, `readTextFile`, `writeTextFile`) |
| `onObservabilityRecord` | — | Recebe um registro por turno terminado e um por mudança de contexto ou custo. Se ele lançar um erro, o erro é logado e ignorado: nunca quebra um turno |

### Retorno (`UseAcpClientReturn`)

| Campo | O que é |
|---|---|
| `agent` | O agente ACP para chamar: `initialize`, `newSession`, `loadSession`, `listSessions`, `prompt`, `cancel`, `setSessionMode`, `setSessionConfigOption`, `closeSession`, `deleteSession`… |
| `connect()`, `disconnect(url?)`, `connectionState` | Controle e estado da conexão: `disconnected`, `connecting`, `connected` ou `error` |
| `liveConnectionUrls`, `pendingPermissionUrls` | Com `keepAlive`: as conexões vivas, e as que têm um pedido de permissão esperando |
| `activeSessionId`, `setActiveSessionId` | A sessão em foco |
| `notifications`, `clearNotifications`, `clearTimeline` | Os eventos da sessão ativa: updates do agente, mensagens do usuário, conexão e erros |
| `isSessionLoading` | Uma sessão está sendo carregada |
| `pendingPermission`, `resolvePermission`, `rejectPermission` | O pedido de permissão em aberto e como respondê-lo |
| `agentCapabilities`, `availableCommands`, `sessionMode`, `sessionConfigOptions` | O que o agente disse que sabe fazer, seus comandos `/`, seus modos e suas opções (modelo, esforço…) |
| `ask(params)` | Um prompt "à parte": não entra na timeline, nos tempos nem na observability, e a resposta volta como texto. Serve para perguntar ao agente sobre ele mesmo, como o `/context` do Claude Code |
| `sessionUsage`, `turnUsages`, `turnTimings` | Uso da janela de contexto, tokens por turno e tempo de cada turno |

## Como a conexão é montada

```mermaid
sequenceDiagram
  autonumber
  participant H as useAcpClient
  participant M as MultiWebSocketManager
  participant W as WebSocketManager (por URL)
  participant S as Servidor (hub)
  participant C as ClientSideConnection (SDK ACP)

  H->>M: connect(url)
  M->>W: cria (se não existe) com protocols [acp.client.id]
  W->>S: new WebSocket(url, protocols)
  S-->>W: open
  W-->>M: streams readable/writable
  M-->>H: streams
  H->>C: new ClientSideConnection(AcpClient, ndJsonStream)
  H->>H: embrulha em ListeningAgent (callbacks on_*_start / on_*_response)
  H->>H: guarda a conexão viva (LiveConnection) e expõe agent
  Note over W,S: se a conexão cai, W tenta de novo (reconnectAttempts)<br/>e chama onReconnect → o hook remonta o cliente ACP
```

Pontos importantes:

- **Uma conexão por URL.** Com `keepAlive: false`, trocar de `wsUrl` fecha a conexão antiga. Com `keepAlive: true`, ela continua viva em segundo plano, e cada uma guarda sua última sessão (`lastSessionId`). Ao voltar para aquele agente, a sessão volta a ficar ativa.
- **Os eventos de uma conexão em segundo plano** vão para a sessão daquela conexão, não para a ativa. Um pedido de permissão em segundo plano aparece em `pendingPermissionUrls` e é respondido no cliente certo.
- **Reconexão.** O `WebSocketManager` tenta de novo depois de `reconnectDelay`. Quando uma nova tentativa abre o socket, `onReconnect` faz o hook remontar o cliente ACP sobre ela. Sem isso, a conexão diria "conectado" e nunca falaria (um bug corrigido em outubro de 2026).
- **Uma conexão que cai** termina como erro os turnos que estavam abertos nela e sai de `liveConnectionUrls`.

### Estados da conexão

```mermaid
stateDiagram-v2
  [*] --> disconnected
  disconnected --> connecting: connect()
  connecting --> connected: socket aberto
  connecting --> error: falhou
  connected --> disconnected: socket fechou
  disconnected --> connecting: nova tentativa (até reconnectAttempts)
  error --> connecting: nova tentativa
  connected --> disconnected: disconnect()
```

## A store (`useAcpStore`)

Uma store zustand (`src/state/atoms.ts`), indexada por sessão. Componentes podem lê-la direto, sem passar pelo hook.

| Fatia | Conteúdo |
|---|---|
| `connections`, `activeConnectionUrl` | Estado e capacidades de cada URL |
| `activeSessionId` | A sessão em foco |
| `notifications[sessionId]` | Os eventos da timeline. Pedaços de texto seguidos são agrupados para exibição por `groupNotifications` |
| `sessionModes[sessionId]`, `sessionConfigOptions[sessionId]` | Modos e opções de cada sessão |
| `sessionUsage[sessionId]` | O último `usage_update` (janela de contexto e custo acumulado) |
| `turnUsages[sessionId]`, `turnTimings[sessionId]` | Tokens e tempo de cada turno, até 200 por sessão |

## Os callbacks de cada chamada ACP

O `ListeningAgent` avisa o hook do começo e do fim de cada chamada. É assim que o estado acompanha o que a aplicação faz, sem que ela precise avisar:

| Chamada | O que o hook faz |
|---|---|
| `initialize` (resposta) | Guarda as capacidades e o `agentInfo` |
| `newSession` (resposta) | Torna a sessão ativa e guarda os modos e as opções |
| `loadSession` (resposta) | Idem. Se a resposta diz que o hub tem um turno em andamento, **adota o turno** (ver [Sessões](sessoes.md)) |
| `prompt` (início) | Abre a medição do turno, fechando antes como "interrompido" um turno anterior que nunca voltou. Também anota o modelo e o esforço em uso e põe a mensagem do usuário na timeline |
| `prompt` (resposta) | Fecha o turno com o `stopReason` e o uso, e emite um `TurnRecord` |
| `setSessionMode` / `setSessionConfigOption` | Atualiza o modo ou as opções |
| `closeSession` / `deleteSession` | Limpa os dados de uso da sessão |
| erro de RPC | Se o erro foi de um `prompt`, fecha o turno com erro. Erros de outras chamadas não encerram o turno |

## Permissões

Quando o agente pede permissão (`session/request_permission`), o `AcpClient` cria uma promessa pendente com um id próprio (`deferredId`) e avisa o hook. O pedido aparece em `pendingPermission`. A aplicação responde com `resolvePermission({ outcome: … })` ou `rejectPermission(erro)`, e só então a promessa é resolvida e a resposta volta ao agente.

```mermaid
sequenceDiagram
  participant A as Agente
  participant C as AcpClient
  participant H as useAcpClient
  participant UI as Tela
  A->>C: session/request_permission
  C->>C: cria Deferred (deferredId)
  C->>H: onRequestPermission
  H->>UI: pendingPermission
  UI->>H: resolvePermission(opção escolhida)
  H->>C: resolvePermission(deferredId, resposta)
  C-->>A: resposta do pedido
```

## Registros de observability

O hook não guarda nem envia nada. Ele chama `onObservabilityRecord` com:

- **`TurnRecord`** (`kind: "turn"`), um por turno terminado:
  - o **tempo**, medido pelo próprio cliente, então todo agente tem;
  - o **uso**, que é o que o agente reportou e vem `null` nos muitos que não reportam;
  - o `_meta` da resposta.
- **`ContextRecord`** (`kind: "context"`), quando a ocupação da janela ou o custo acumulado muda. Atualizações repetidas, com os mesmos números, são ignoradas.

Os dois trazem a sessão, a URL, o modelo e o esforço em uso e o `agentInfo`. O id de um `TurnRecord` é o mesmo da medição do turno, então um banco pode tratar um reenvio como duplicata. No demo, esses registros viram linhas em `/api/observability/events` (`demo/lib/observability-reporter.ts`). Ver [Observability](../05-observability/README.md).

## Testes

`src/__tests__/` cobre, entre outros casos:

- **Conexão e `keepAlive`:** trocar de URL com e sem `keepAlive`, `disconnect(url)` e a desmontagem do componente.
- **Conexões em segundo plano:** eventos e permissões de uma conexão em segundo plano, e uma conexão em segundo plano que cai.
- **Erros e asides:** o erro de um prompt fechando o turno certo, e os "asides" (fora da timeline; recusados durante um turno).
- **Registros e uso:** o id compartilhado entre o registro e a medição do turno, um agente que não reporta uso e um uso inválido descartado.
- **Arquivos separados:** o gerenciador de WebSocket (`websocket-manager.test.ts`), o suporte ao hub (`hub.test.ts`), os tempos dos turnos (`turn-timing.test.ts`) e o uso (`usage-state.test.ts`).

Rode com `pnpm test`.
