# Content Task

## Variables

### prompt

{{prompt}}

### attachments

{{attachments}}

### previous_envelope

{{previous_envelope}}

### context_handoff_dir

{{context_handoff_dir}}

## Task

Write the landing page planned in `<context_handoff_dir>/plan.md` into its Strapi single type as a draft, through the `strapi` MCP server, then read it back to confirm. If `previous_envelope` reports problems with the content, fix those in the draft.

## Report

Respond with ONLY valid JSON matching `ContentOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence: what was written>",
  "single_type": "<slug>",
  "document_id": "<the entry's documentId>",
  "content_status": "draft",
  "sections_written": 4,
  "media": ["<file name or id used>"],
  "artifacts": [],
  "notes_for_next_agent": "<anything QA should look at>"
}
```

`content_status` is what `get_<slug>` reports after you wrote, never what you hoped.
