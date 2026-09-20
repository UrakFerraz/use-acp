# Project Knowledge Base

## use-acp
The repository provides React hooks for the Agent Client Protocol (ACP) over WebSockets. Published as `use-acp`.

## Key Components
- `src/hooks/use-acp-client.ts` — main client hook
- `src/hooks/use-event-callback.ts` — event callback hook
- `demo/teams-acp/` — LangChain supervisor team demo with shared filesystem memory

## Memory Patterns
- Short-term: `ChatMessageHistory` per session
- Long-term: `FilesystemBackend` and `notePath` under `.teams/<session>/notes/`

### Running a team

Each member is a separate ACP agent on its own port.

```bash
# A "#" here is a shell comment, not a Markdown heading.
npx -y stdio-to-ws "opencode acp" --port 3006
npx -y stdio-to-ws "node demo/teams-acp/index.ts --workspace $PWD" --port 3008
```

The supervisor files every answer under `.teams/<session>/notes/`, which is how members
see each other's findings without sharing a context window.
