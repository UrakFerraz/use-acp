## Task

{{prompt}}

## Handoff from the previous agent

{{previous_envelope}}

## Context

Working directory for this run's handoff artifacts: `{{context_handoff_dir}}`.

## Your task

1. Read the plan (or the fix request above) and implement it exactly.
2. Track every file you touch as you go.
3. Reply with what you built and the complete list of changed files.

Your FINAL message must be ONLY a JSON envelope inside a ```json fence — nothing before or
after it. It must match this shape:

```json
{
  "status": "success",
  "summary": "Renamed getUser to fetchUser in the auth module and updated its 4 call sites",
  "artifacts": [],
  "notes_for_next_agent": "One call site in tests still uses the old alias intentionally",
  "changed_files": ["src/auth/user.ts", "src/auth/session.ts"],
  "commit_message": "build: rename getUser to fetchUser"
}
```

Use `"status": "fail"` if you could not finish, listing in `changed_files` whatever you did
manage to change. `commit_message` is optional; omit it if you have no suggestion.
