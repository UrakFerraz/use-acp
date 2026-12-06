# Review Task

## Variables

### workflow

{{workflow}}

### prompt

{{prompt}}

### attachments

{{attachments}}

### previous_envelope

{{previous_envelope}}

### context_handoff_dir

{{context_handoff_dir}}

## Task

1. Read `<context_handoff_dir>/plan.md`, the playbooks, the attachments and the code that was written.
2. Rule on every requirement, including the design-system ones in your instructions.
3. Write the review to `<context_handoff_dir>/review.md`, then emit your Report JSON.

## Report

Respond with ONLY valid JSON matching `ReviewOutput`:

```json
{
  "status": "success",
  "approved": false,
  "summary": "<one sentence: N of M requirements met>",
  "findings": [
    { "requirement": "<the ask>", "met": true, "evidence": "next/components/portinari/sections/x.tsx:42 — ..." }
  ],
  "blocking": ["<what must change before approval>"],
  "artifacts": ["<context_handoff_dir>/review.md"],
  "notes_for_next_agent": "<what the builder must fix, or how to verify if approved>"
}
```

`status` is `success` when the review itself completed; the verdict is `approved`.
