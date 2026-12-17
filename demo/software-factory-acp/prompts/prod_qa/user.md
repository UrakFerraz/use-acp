# Production QA Task

## Variables

### prompt

{{prompt}}

### branch

{{branch}}

### previous_envelope

{{previous_envelope}}

### context_handoff_dir

{{context_handoff_dir}}

### urls

{{urls}}

## Task

Open each URL in `urls` with the `playwright` MCP server and check it as your instructions say. Then emit the Report JSON.

## Report

Respond with ONLY valid JSON matching `QaOutput`:

```json
{
  "status": "success",
  "passed": true,
  "summary": "<one sentence: what works and what doesn't>",
  "checked_urls": ["https://..."],
  "problems": [{ "where": "<url, width, section>", "problem": "<what is wrong>", "severity": "minor" }],
  "screenshots": ["<context_handoff_dir>/qa/en-1440.png"],
  "design_checks": [],
  "artifacts": [],
  "notes_for_next_agent": "<anything the engineer should know>"
}
```

`passed` is true only when no problem is `blocking`. `status` is `success` when the check itself ran.
