# Chat

O chat é a tela em que você conversa direto com **um** agente ACP: Claude Code, Codex, OpenCode, Antigravity, ou também o Agents Teams e o Software Factory, que para o chat são agentes como os outros.

Ele tem duas metades:

| Metade | Onde | Papel |
|---|---|---|
| **Biblioteca `use-acp`** | `src/` (publicada no npm) | O hook `useAcpClient`: conecta por WebSocket, fala ACP, mantém o estado das sessões numa store zustand, trata permissões e emite registros de observability. **Não tem interface nenhuma.** |
| **Tela do demo** | `demo/acp-demo.tsx` e `demo/components/` | Barra lateral com os agentes, lista de sessões, pasta de trabalho, timeline, composer, painéis de teammates, uso e contexto |

```mermaid
flowchart LR
  subgraph demo["Demo (React)"]
    tela["acp-demo.tsx<br/>sessões, pasta, prompts"]
    comp["components/<br/>timeline, composer, cards"]
  end
  subgraph lib["Biblioteca use-acp (src/)"]
    hook["useAcpClient"]
    store[("useAcpStore<br/>(zustand)")]
    mgr["MultiWebSocketManager"]
    cli["AcpClient + ListeningAgent"]
  end
  tela --> hook
  comp --> store
  hook --> store
  hook --> mgr
  hook --> cli
  mgr -- "WebSocket<br/>acp.client.&lt;id&gt;" --> hub["Hub do agente"]
  hook -- "onObservabilityRecord" --> rep["observability-reporter<br/>→ POST /api/observability/events"]
```

## Páginas

| Página | Conteúdo |
|---|---|
| [A biblioteca use-acp](biblioteca-use-acp.md) | A API do hook, como a conexão é montada, a store, os callbacks das sessões, as várias conexões vivas, a reconexão, as permissões, os "asides" e os registros de observability |
| [Sessões](sessoes.md) | Criar, listar, retomar, fechar e apagar sessões, a pasta de cada sessão, a volta à sessão certa ao trocar de agente e o que acontece quando a página recarrega no meio de um turno |
| [A tela de chat](tela-de-chat.md) | O que cada parte da tela mostra: cards dos agentes, timeline, tool calls e diffs, plano, pensamentos, permissões, comandos `/`, modos, modelo e esforço, uso, contexto e teammates |

## Em uma frase por peça

- **`useAcpClient`** (`src/hooks/use-acp-client.ts`) é o ponto de entrada. Recebe a URL do agente e devolve o `agent` para chamar ACP, mais o estado: sessão ativa, notificações, permissão pendente, opções, uso e tempos.
- **`MultiWebSocketManager`** (`src/connection/websocket-manager.ts`) abre um WebSocket por URL e reconecta quando a conexão cai.
- **`AcpClient`** (`src/client/acp-client.ts`) é o lado "cliente" do ACP: recebe os `session/update` e os pedidos de permissão do agente.
- **`ListeningAgent`** embrulha o agente para que cada chamada (`newSession`, `prompt`, `loadSession`…) avise a store de que começou e terminou.
- **`useAcpStore`** (`src/state/atoms.ts`) é o estado por sessão: notificações, modos, opções, uso, tempos dos turnos.
- **`src/client/hub.ts`** entende o que o hub do demo acrescenta ao ACP: o método `_use-acp/await_turn` e o `_meta["use-acp/hub"]` do `session/load`.
- **`src/observability.ts`** tem os tipos dos registros que o hook emite (`TurnRecord`, `ContextRecord`). A biblioteca não guarda nem envia nada: quem decide para onde vão é a aplicação.
