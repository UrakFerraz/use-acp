# Production Content Task

## Variables

### workflow

{{workflow}}

### prompt

{{prompt}}

### site_url

{{site_url}}

### uploaded

{{uploaded}}

### slug

{{slug}}

### spec_path

{{spec_path}}

### previous_envelope

{{previous_envelope}}

### context_handoff_dir

{{context_handoff_dir}}

## Task

### If `workflow` is `release`

A release put the landing page `slug` in production. Write its content from the spec at `spec_path` (the sections in order, their copy and images), publish it, and read it back. If `previous_envelope` reports problems with this content, fix them.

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

### If `workflow` is `content`

Make the change the request asks for (a text, a banner, an image, a button), publish it, and read it back. Then list the public pages where it shows, as `site_url` URLs with their locale prefix (`<site_url>/en/...`).

Respond with ONLY valid JSON matching `ContentEditOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence: what changed>",
  "changed": [{ "type": "<api id>", "document_id": "<documentId>", "locale": "en", "what": "<field: old → new>", "status": "published" }],
  "pages": ["<site_url>/en"],
  "media": ["<file name or id used>"],
  "artifacts": [],
  "notes_for_next_agent": "<what the browser check should see on each page>"
}
```

`status` per entry is what `get_<type>` reports after you published. When the request is unclear about what to change, change nothing and respond with `"status": "fail"` and the question in `summary`.
