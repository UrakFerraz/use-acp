# QA Task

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

### urls

{{urls}}

### checklist_items

{{checklist_items}}

## Task

Open each URL in `urls` with the `playwright` MCP server and check it as your instructions say. Then emit the Report JSON.

## Report

Respond with ONLY valid JSON matching `QaOutput`:

```json
{
  "status": "success",
  "passed": false,
  "summary": "<one sentence: what works and what doesn't>",
  "checked_urls": ["http://localhost:3000/..."],
  "problems": [{ "where": "<url, width, section>", "problem": "<what is wrong>", "severity": "blocking" }],
  "screenshots": ["<context_handoff_dir>/qa/1440.png"],
  "design_checks": [{ "item": 1, "passed": true, "note": "<what you saw>" }],
  "artifacts": [],
  "notes_for_next_agent": "<what the builder must fix>"
}
```

`passed` is true only when no problem is `blocking`. `design_checks` has one entry per item of the design guide's QA checklist listed in `checklist_items` (empty when the guide has no checklist). `status` is `success` when the check itself ran.
