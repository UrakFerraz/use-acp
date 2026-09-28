## What was asked for

{{prompt}}

## Handoff from the previous agent

{{previous_envelope}}

## Context

Working directory for this run's handoff artifacts (the diff, if one was captured, is under
`context_handoff/changes.diff`): `{{context_handoff_dir}}`.

## Your task

1. Read the plan/request and the diff/handoff together.
2. Check each requirement against what was actually built.
3. Approve only if everything required was met and nothing is blocking.

Your FINAL message must be ONLY a JSON envelope inside a ```json fence — nothing before or
after it. It must match this shape:

```json
{
  "status": "success",
  "summary": "3 of 4 requirements met; the session helper was not updated",
  "artifacts": [],
  "notes_for_next_agent": "Update session.ts's cache key alongside the rename",
  "approved": false,
  "findings": [
    { "requirement": "rename getUser to fetchUser", "met": true, "evidence": "src/auth/user.ts:12" },
    { "requirement": "update all call sites", "met": false, "evidence": "session.ts:44 still calls getUser" }
  ],
  "blocking": ["session.ts:44 still calls the old getUser name"]
}
```

`approved` must be `true` only when `blocking` is empty and every finding's `met` is `true`.
Use `"status": "fail"` only if you could not review at all (e.g. no diff or plan to compare
against was available).
