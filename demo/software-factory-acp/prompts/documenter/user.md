## What this run was for

{{prompt}}

## Handoff from the previous agent

{{previous_envelope}}

## Context

Working directory for this run's handoff artifacts (the diff, if one was captured, is under
`context_handoff/changes.diff`): `{{context_handoff_dir}}`.

## Your task

1. Read the diff/handoff to see what was actually built.
2. Write it up under `app_docs/`, `docs/`, or a root-level markdown file.
3. Reply with what you documented and where.

Your FINAL message must be ONLY a JSON envelope inside a ```json fence — nothing before or
after it. It must match this shape:

```json
{
  "status": "success",
  "summary": "Documented the getUser -> fetchUser rename and its call sites",
  "artifacts": ["app_docs/auth-rename.md"],
  "notes_for_next_agent": "",
  "document_path": "app_docs/auth-rename.md",
  "documented_files": ["app_docs/auth-rename.md"],
  "commit_message": "docs: document the getUser rename"
}
```

Use `"status": "fail"` if there was nothing you could document (e.g. no diff or handoff was
available). `commit_message` is optional; omit it if you have no suggestion.
