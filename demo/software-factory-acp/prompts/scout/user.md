## Request

{{prompt}}

## Handoff from the previous agent

{{previous_envelope}}

## Context

Working directory for this run's handoff artifacts: `{{context_handoff_dir}}`.

## Your task

1. Search the codebase for exactly what was asked.
2. List every relevant file with a short note on what's there.
3. Change nothing.

Your FINAL message must be ONLY a JSON envelope inside a ```json fence — nothing before or
after it. It must match this shape:

```json
{
  "status": "success",
  "summary": "Found the auth module's user-lookup path and its three call sites",
  "artifacts": [],
  "notes_for_next_agent": "The legacy path in src/auth/legacy.ts is dead code, not a real call site",
  "findings": [
    { "file": "src/auth/user.ts", "note": "defines getUser, the function to rename" },
    { "file": "src/auth/session.ts", "note": "calls getUser at session start" }
  ]
}
```

Use `"status": "fail"` only if you could not investigate at all (e.g. the codebase wasn't
reachable); an empty or inconclusive result is still `"success"` with that said in `summary`.
