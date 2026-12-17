# Production Content Task

## Variables

### prompt

{{prompt}}

### slug

{{slug}}

### spec_path

{{spec_path}}

### site_url

{{site_url}}

### previous_envelope

{{previous_envelope}}

### context_handoff_dir

{{context_handoff_dir}}

## Task

Write the landing page `slug` into production's Strapi from the spec at `spec_path`, through the `strapi` MCP server, publish it, and read it back. If `previous_envelope` reports problems with this content, fix them.

## Report

Respond with ONLY valid JSON matching `ContentOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence: what was published>",
  "single_type": "<slug>",
  "document_id": "<the entry's documentId>",
  "content_status": "published",
  "sections_written": 4,
  "media": ["<file name or id used>"],
  "artifacts": [],
  "notes_for_next_agent": "<anything the browser check should look at>"
}
```

`content_status` is what `get_<slug>` reports after you published, never what you hoped.
