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

- `component`: the component's files, its `.md` doc and `.demo.tsx`, the `catalog.ts` and `catalog-demos.ts` entries, and for a section its Strapi component JSON, adapter and registry entry. The plan's `pattern` names the design guide's pattern it must look like, and its `spec`, `art_direction` and `reuse` say what to build. When the plan has `adopt_from`, move that page-only section into a registered one: replace its `pageOnly` catalog entry, and make the page it came from use the registered section, so that page looks and works exactly as before.
- `landing_sections`: every section in `previous_envelope.sections_to_build`, in that order, as `component.md` says: its `.tsx`, `.adapter.ts`, `.md` doc and `.demo.tsx`, its Strapi component JSON (`strapi/src/components/site-sections/<name>.json`), its registry entry, and its `catalog.ts` and `catalog-demos.ts` entries. Each section's `spec`, `art_direction` and `uses` (and the plan, for its content) say what to build, and its `pattern` names the design guide's pattern it must look like. For `adopt`, move the page-only section at `adopt_from` into a registered one: replace its `pageOnly` catalog entry, and make the page it came from use the registered section, so that page looks and works exactly as before. For `new`, compose it from the catalog's primitives. Do not write the landing's single type, route or content: the next phase does.
- `landing`: the single type (`strapi/src/api/<slug>/`), the Next route `next/app/(site)/<slug>/page.tsx` and the `SITE_PATHS` entry. Its `dynamic_zone` allows exactly the plan's sections. When the plan lists missing components, the factory has already written `next/app/(site)/<slug>/MISSING-COMPONENTS.md` from it: leave that file as it is, and put nothing on the page in their place. Do not write Strapi content: a later step does that through Strapi's MCP server. When the plan `replaces` an existing static route, the slug is that route's: replace its `page.tsx` with the playbook's landing page, as "Converting an existing page" in the playbook says.
- `change`: exactly what the plan's `spec` says, in its `files`, as the design system builds things. Nothing beyond it: no refactor on the way, no formatting of untouched code. Never touch the noindex headers, `robots.txt`, `next/lib/indexing.ts` or any `.env`.
- `deps`: update the dependencies the request names, within the scope it gives (a patch, a minor, one package, "everything safe"), with `yarn up` in the package's own folder (`next/` or `strapi/`), so `package.json` and `yarn.lock` change together. When the request asks only for a report, change nothing: write `<context_handoff_dir>/deps.md` (`yarn outdated` or `yarn npm info` per package: current, wanted, latest, and what a major update would break) and list it in `artifacts`. After an update, fix what the new versions break (types, renamed options) and say in `notes_for_next_agent` what changed in behaviour, from the packages' changelogs.

## Report

Respond with ONLY valid JSON matching `BuildOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence describing what you built or fixed>",
  "changed_files": ["next/components/site/sections/<slug>.tsx"],
  "artifacts": [],
  "commit_message": "<imperative one-line git subject for the code you changed>",
  "notes_for_next_agent": "<how to verify this work>"
}
```

`changed_files` lists every file you created or changed, repo-relative.
