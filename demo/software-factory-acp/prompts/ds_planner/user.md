# Plan Task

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

Plan the work in `prompt`, following `.factory/playbooks/design-system.md` and the playbook for `workflow`.

1. Write the plan to `<context_handoff_dir>/plan.md`.
2. Copy it into the repo: list `specs/` first, then `mkdir -p specs && cp "<context_handoff_dir>/plan.md" "specs/<adw_id>_<slug>.md"`, where `<adw_id>` is the session directory name inside `context_handoff_dir` (`.../sessions/<adw_id>/context_handoff`). If that name is taken, add `_v2`, `_v3`... Never overwrite a spec, and copy rather than retype.
3. Emit the Report JSON for your `workflow`.

### If `workflow` is `component`

Follow `.factory/playbooks/component.md`.

- `mode` is `adopt` when the component already exists in the codebase and only needs what the playbook lists for adoption (doc, demo, Strapi component, registry entry). Otherwise `create`.
- `kind` is `section` when a page's dynamic zone should hold it, else `primitive`.
- `reuse` lists every existing component you considered, `used: true` for the ones the new component is built from.
- `qa_url` is the page QA opens: `http://localhost:3000/design-system/<component>`.

Respond with ONLY valid JSON matching `ComponentPlanOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence describing the plan>",
  "mode": "create",
  "component": "<kebab-case slug>",
  "kind": "section",
  "reuse": [{ "component": "<catalog slug>", "used": true, "reason": "<why>" }],
  "files": ["next/components/portinari/sections/<slug>.tsx"],
  "strapi_uids": ["portinari-sections.<slug>"],
  "qa_url": "http://localhost:3000/design-system/<slug>",
  "artifacts": ["<context_handoff_dir>/plan.md", "specs/<adw_id>_<slug>.md"],
  "commit_message": "<one-line git subject for committing THIS PLAN DOCUMENT>",
  "notes_for_next_agent": "<what the builder must know>"
}
```

### If `workflow` is `landing`

Follow `.factory/playbooks/landing.md`.

- The page is built **only** from sections registered in `next/components/portinari/sections/registry.tsx`. `sections` lists them in page order, each with the content it carries (written for the page, in the request's language).
- Anything the request or an attachment asks for that no registered section can show goes in `missing_components`, with where it would sit and what it would need. Leave it off the page: no placeholder. The page still gets built from the rest.
- `slug` is kebab-case: it is the URL, the Strapi api id and the single type's name. Check that `strapi/src/api/<slug>/` and `next/app/(portinari)/<slug>/` don't exist yet.

Respond with ONLY valid JSON matching `LandingPlanOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence describing the page>",
  "slug": "<kebab-case>",
  "title": "<page title>",
  "sections": [{ "uid": "portinari-sections.<name>", "purpose": "<why here>", "content": "<the copy and images it carries>" }],
  "missing_components": [
    {
      "name": "<kebab-case component name>",
      "purpose": "<what it shows>",
      "placement": "<after which section>",
      "evidence": "<what in the request or which attachment asked for it>",
      "suggested_props": "<props>",
      "suggested_strapi_fields": "<fields>",
      "closest_existing": "<nearest catalog component, or none>"
    }
  ],
  "artifacts": ["<context_handoff_dir>/plan.md", "specs/<adw_id>_<slug>.md"],
  "commit_message": "<one-line git subject for committing THIS PLAN DOCUMENT>",
  "notes_for_next_agent": "<what the builder must know>"
}
```

Both `artifacts` entries are the paths you actually wrote. Gates open them.
