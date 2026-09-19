# use-acp

React hooks for [Agent Client Protocol](https://agentclientprotocol.com/) (ACP) over WebSockets.

## Features

- WebSocket connection management
- Reactive state management
- Notifications timeline for ACP events
- Permission request/response handling
- Full TypeScript support

## Installation

```bash
npm install use-acp
# or
pnpm add use-acp
```

## Usage

### Basic Usage

```tsx
import { useAcpClient } from 'use-acp';

function App() {
  const {
    connect,
    disconnect,
    connectionState,
    notifications,
    pendingPermission,
    resolvePermission,
  } = useAcpClient({
    wsUrl: 'ws://localhost:8080',
    autoConnect: true
  });

  return (
    <div>
      <div>Status: {connectionState.status}</div>
      <button onClick={connectionState.status === 'connected' ? disconnect : connect}>
        {connectionState.status === 'connected' ? 'Disconnect' : 'Connect'}
      </button>

      {pendingPermission && (
        <div>
          <h3>Permission Request</h3>
          {pendingPermission.options.map((option) => (
            <button key={option.optionId} onClick={() => resolvePermission(option)}>
              {option.name}
            </button>
          ))}
        </div>
      )}

      <div>Notifications: {notifications.length}</div>
      <ul>
        {notifications.map((notification) => (
          <li key={notification.id}>{JSON.stringify(notification)}</li>
        ))}
      </ul>
    </div>
  );
}
```

## API Reference

### `useAcpClient({ wsUrl, autoConnect?, reconnectAttempts?, reconnectDelay? })`

**Returns:** `{ connect(), disconnect(), connectionState, notifications, clearNotifications(), pendingPermission, resolvePermission(), rejectPermission(), agent }`

### Utils

```tsx
import { groupNotifications, mergeToolCalls } from 'use-acp';

// Group notifications by their type
// This helps when displaying notifications in a timeline
const groupedNotifications = groupNotifications(notifications);

// Merge tool calls with the same toolCallId
const mergedToolCalls = mergeToolCalls(toolCalls);
```

## Development

```bash
pnpm install
pnpm test      # run tests
pnpm build     # build library
pnpm dev       # run demo, http://localhost:5173
```

### Example Agents

```bash
# Gemini ACP
npx -y stdio-to-ws "npx @google/gemini-cli --experimental-acp"

# Claude Code ACP
npx -y stdio-to-ws "npx @agentclientprotocol/claude-agent-acp"

# OpenCode ACP
npx -y stdio-to-ws "opencode acp"

# Codex ACP
npx -y stdio-to-ws "npx @zed-industries/codex-acp"

# Antigravity through the agy CLI (port 3007 in the demo; run from the repo root)
npx -y stdio-to-ws "node demo/agy-acp/index.ts --workspace $PWD" --port 3007
```

The `agy` CLI has no ACP mode, so `demo/agy-acp` bridges ACP to its headless stream-json mode (`agy -p= --input-format stream-json --output-format stream-json`). It uses the login you already have in `agy`, so there's no Google Cloud project or API key to set up; run `agy` once in a terminal first if you haven't signed in. It needs Node 22.18 or later, which runs the `.ts` files directly.

- **Workspace:** agy runs its tools in `--workspace` (passed to agy as `--add-dir`). Without that flag it works in the `cwd` the client sends.
- **Models:** the bridge lists `agy models`. They encode effort in the model id (`gemini-3.1-pro-high`), and the demo shows them as a model select plus an effort slider.
- **Permissions:** headless agy can't prompt. It skips any action its rules don't allow and reports it when the turn ends. In the default Ask mode, the bridge then shows a permission request, and if you allow it, retries the turn once with permissions skipped. So you approve per turn, not per tool call. The Accept edits and Bypass permissions modes avoid the round trip, and Plan mode never edits.
- **Cancel:** stream-json has no cancel message, so cancel stops the agy process. The next prompt resumes the same conversation.
- **Sessions:** a session's id is its agy conversation id. The bridge lists the workspace's conversations from agy's history (`~/.gemini/antigravity-cli`), and loading one replays its transcript, so sessions survive a page reload or reconnect.

## License

Apache 2.0
