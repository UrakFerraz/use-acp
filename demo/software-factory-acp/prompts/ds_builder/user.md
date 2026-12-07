# Build Task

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

Implement `<context_handoff_dir>/plan.md` (or fix what `previous_envelope` reports), following `.factory/playbooks/design-system.md` and the playbook for `workflow`.

- `component`: the component's files, its `.md` doc and `.demo.tsx`, the `catalog.ts` and `catalog-demos.ts` entries, and for a section its Strapi component JSON, adapter and registry entry.
- `landing`: the single type (`strapi/src/api/<slug>/`), the Next route `next/app/(portinari)/<slug>/page.tsx` and the `PORTINARI_PATHS` entry. Its `dynamic_zone` allows exactly the plan's sections. When the plan lists missing components, the factory has already written `next/app/(portinari)/<slug>/MISSING-COMPONENTS.md` from it: leave that file as it is, and put nothing on the page in their place. Do not write Strapi content: a later step does that through Strapi's MCP server. When the plan `replaces` an existing static route, the slug is that route's: replace its `page.tsx` with the playbook's landing page, as "Converting an existing page" in the playbook says.

## Report

Respond with ONLY valid JSON matching `BuildOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence describing what you built or fixed>",
  "changed_files": ["next/components/portinari/sections/<slug>.tsx"],
  "artifacts": [],
  "commit_message": "<imperative one-line git subject for the code you changed>",
  "notes_for_next_agent": "<how to verify this work>"
}
```

`changed_files` lists every file you created or changed, repo-relative.
