# Commit Message Task

## Variables

### prompt

{{prompt}}

### previous_envelope

{{previous_envelope}}

### context_handoff_dir

{{context_handoff_dir}}

## Task

Write the commit message for the change described in `previous_envelope`, made for the request in `prompt`.

## Report

Respond with ONLY valid JSON matching `CommitMessageOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence>",
  "commit_message": "<subject>\n\n<optional body>",
  "artifacts": [],
  "notes_for_next_agent": ""
}
```
