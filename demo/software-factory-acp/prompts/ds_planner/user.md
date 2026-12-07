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

First decide the `verdict`. It is the most important field: a wrong page built confidently costs more than a question.

- `build`: the request asks for a page, and you know which one. Build it from registered sections; anything genuinely new goes in `missing_components`.
- `unclear`: the request names no page and no topic, or isn't asking for a page at all (a rule, a preference, a question). Never pick a topic yourself. Set `question` to the one thing the requester must say (which page, which topic), write only `<context_handoff_dir>/plan.md` with your reasoning (no `specs/` copy), and leave `slug`, `title` and `sections` empty. Example: "make every content page use the design system's components" names no page: `unclear`, asking which page or pages it means.
- `needs_adoption`: the page needs sections that already exist in the code but only inside one page (catalog entries with `pageOnly: true`, under `next/app/(portinari)/<route>/_sections/`). They must be adopted as reusable sections first (a `component` run each), so this page is not built now. List each as a missing component with `adopt_from` set to its catalog slug. Example: "convert /lancamentos to a Strapi page" while its hero, gallery and comparison are page-only: `needs_adoption`, never a page with the few sections that happen to be registered.

The factory checks this against the catalog: a page-only section named in `adopt_from` or `closest_existing` stops the run whatever the verdict says.

For a `build`:

- The page is built **only** from sections registered in `next/components/portinari/sections/registry.tsx`. `sections` lists them in page order, each with the content it carries (written for the page, in the request's language).
- Anything the request or an attachment asks for that no registered section can show, and no page-only section already does, goes in `missing_components`, with where it would sit and what it would need. Leave it off the page: no placeholder. The page still gets built from the rest.
- `slug` is kebab-case: it is the URL, the Strapi api id and the single type's name. `strapi/src/api/<slug>/` must not exist. `next/app/(portinari)/<slug>/` must not exist either, unless the request converts that static page: then set `replaces` to the same slug (never invent `<slug>-2026` beside it). A conversion is only a `build` when every section of that page is registered; otherwise it is `needs_adoption`.
- Never duplicate an existing landing: same title, same sections, same copy. If the request is close to one that exists, the request probably means that one: say so in `question` with `unclear`.

Respond with ONLY valid JSON matching `LandingPlanOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence describing the page, or why it can't be built yet>",
  "verdict": "build",
  "question": "",
  "replaces": "",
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
      "closest_existing": "<nearest catalog component, or none>",
      "adopt_from": "<catalog slug of the page-only section that already does this, or empty>"
    }
  ],
  "artifacts": ["<context_handoff_dir>/plan.md", "specs/<adw_id>_<slug>.md"],
  "commit_message": "<one-line git subject for committing THIS PLAN DOCUMENT>",
  "notes_for_next_agent": "<what the builder must know>"
}
```

Both `artifacts` entries are the paths you actually wrote. Gates open them.
