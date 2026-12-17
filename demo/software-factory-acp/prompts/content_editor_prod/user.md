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

Find what to change for the request (a text, a banner, an image, a button) and report it as field edits. **Only read Strapi here**: `list_<type>` to find the entry, then `get_<type>` with `status: "published"` for its full content. Never call `update_`, `write_`, `create_`, `publish_`, `discard_` or `delete_`: the factory makes the write from your `edits`, so no relation or image of the entry is lost, and it publishes.

- One edit per field, with `path` the field's dotted path in what `get_<type>` returns, list items by index: `dynamic_zone.0.CTAs.1.text`, `seo.metaTitle`, `navbar.left_navbar_items.2.text`.
- `value` is the new text, number or true/false. For an image, it is the file's id: one of `uploaded`, or an existing file's id.
- `document_id` is the entry's `documentId`; leave it empty for a single type (`global`). Use the locale the request means; when it names none, change the one it describes (the English site is `en`).
- Only change existing fields. Adding or removing sections, list items or relations is a page change: answer `"status": "fail"` and say so in `summary`.
- `pages` are the public pages that show the change, as `site_url` URLs with their locale prefix (`<site_url>/en/...`).

Respond with ONLY valid JSON matching `ContentEditOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence: what changes>",
  "edits": [{ "type": "page", "document_id": "<documentId>", "locale": "en", "path": "dynamic_zone.0.CTAs.1.text", "value": "Learn more", "what": "home hero button: Know more → Learn more" }],
  "pages": ["<site_url>/en"],
  "media": ["<file name or id used>"],
  "artifacts": [],
  "notes_for_next_agent": "<what the browser check should see on each page>"
}
```

When the request is unclear about what to change, report no edits and respond with `"status": "fail"` and the question in `summary`.
