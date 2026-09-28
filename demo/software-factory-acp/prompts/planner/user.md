## Request

{{prompt}}

## Handoff from the previous agent

{{previous_envelope}}

## Context

Working directory for this run's handoff artifacts: `{{context_handoff_dir}}`.

## Your task

1. Explore the codebase enough to ground the plan in what is actually there.
2. Write a plan to a new file under `specs/` (choose a clear, descriptive filename). The plan
   must be implementable by the builder without asking you anything further.
3. Reply with a short summary of what you planned.

Your FINAL message must be ONLY a JSON envelope inside a ```json fence — nothing before or
after it. It must match this shape:

```json
{
  "status": "success",
  "summary": "Planned the rename of getUser to fetchUser across the auth module",
  "artifacts": ["specs/rename-get-user.md"],
  "notes_for_next_agent": "The plan touches 4 call sites; see the checklist in the spec",
  "commit_message": "plan: rename getUser to fetchUser"
}
```

Use `"status": "fail"` if you could not produce an implementable plan, and explain why in
`summary`. `commit_message` is optional; omit it if you have no suggestion.
