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

### brief_path

{{brief_path}}

## Task

Plan the work in `prompt`, following `.factory/playbooks/design-system.md` and the playbook for `workflow`. Read `brief_path` first when there is one: it already holds what those playbooks would send you to look up.

1. Write the plan to `<context_handoff_dir>/plan.md`. Write nothing else: the factory copies it into `specs/`.
2. Emit the Report JSON for your `workflow`.

### If `workflow` is `component`

Follow `.factory/playbooks/component.md`.

First decide the `verdict`. A wrong component built confidently costs more than a question.

- `build`: the request asks for a component, and you know which one.
- `unclear`: the request names no component, or isn't asking for one at all (a rule, a preference, a question). Never pick one yourself. Set `question` to the one thing the requester must say, write your reasoning to `<context_handoff_dir>/plan.md`, and leave `component` and `strapi_uids` empty.

For a `build`, design the component from the project's design guide, `{{design_guide}}` (it is in your brief), then say how it is built:

- `pattern` is the guide's section pattern the component follows ("Feature", "Split", "Details"), and `art_direction` is its surface, layout, imagery and motion in the guide's terms. A primitive has no pattern: name the guide rule it serves instead, or leave both empty.
- `spec` is what the builder needs without asking: props, Strapi fields (snake_case, `site.image` and `site.link` for images and links), the catalog primitives it is built from, and the layout at each breakpoint.
- `mode` is `adopt` when the component already exists in the codebase and only needs what the playbook lists for adoption (doc, demo, Strapi component, registry entry). Otherwise `create`. Two kinds of adoption:
  - the component is a page-only catalog entry (`pageOnly: true`, under `app/(site)/<route>/_sections/`): set `adopt_from` to its catalog slug, and `component` to the reusable name it will get. The page it came from must keep working;
  - the component is in the catalog but lacks its doc, Strapi component or registry entry: leave `adopt_from` empty and `component` is its catalog slug.
- `kind` is `section` when a page's dynamic zone should hold it, else `primitive`. A section also lists its Strapi component in `strapi_uids` (`site-sections.<component>`).
- `reuse` lists every existing component you considered, `used: true` for the ones the new component is built from. Before you plan a `create`, check that no registered section already does the job: a duplicate is a finding.
- **Carousels:** a component with a carousel uses the carousel the guide names, listed in `reuse` with `used: true`. Its options are in the Swiper MCP (`swiper`), but the component already applies the brand's settings, so a spec names only its props. Never use the older `carousel`.
- `qa_url` is the page QA opens: `http://localhost:3000/design-system/<component>`.

Respond with ONLY valid JSON matching `ComponentPlanOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence describing the plan>",
  "verdict": "build",
  "question": "",
  "mode": "create",
  "component": "<kebab-case slug>",
  "kind": "section",
  "pattern": "<the guide's pattern>",
  "spec": "<props, Strapi fields, primitives, layout>",
  "art_direction": "<surface, layout, image, motion>",
  "adopt_from": "",
  "reuse": [{ "component": "<catalog slug>", "used": true, "reason": "<why>" }],
  "files": ["next/components/site/sections/<slug>.tsx"],
  "strapi_uids": ["site-sections.<slug>"],
  "qa_url": "http://localhost:3000/design-system/<slug>",
  "artifacts": ["<context_handoff_dir>/plan.md"],
  "commit_message": "<one-line git subject for committing THIS PLAN DOCUMENT>",
  "notes_for_next_agent": "<what the builder must know>"
}
```

### If `workflow` is `landing`

Follow `.factory/playbooks/landing.md`, and design the page from the project's design guide, `{{design_guide}}` (it is in your brief). The guide is what makes the page good: a page assembled from whatever sections happen to exist is not acceptable.

First decide the `verdict`. A wrong page built confidently costs more than a question.

- `build`: the request asks for a page, and you know which one.
- `unclear`: the request names no page and no topic, or isn't asking for a page at all (a rule, a preference, a question). Never pick a topic yourself. Set `question` to the one thing the requester must say (which page, which topic), write your reasoning to `<context_handoff_dir>/plan.md`, and leave `slug`, `title` and `sections` empty. Example: "make every content page use the design system's components" names no page: `unclear`, asking which page or pages it means.

For a `build`, design the page, then resolve each section:

1. **Design it from the guide.** Follow its landing anatomy: the section it opens with, the one it closes with, at least its minimum number of sections, surfaces alternating, image-led sections, an asymmetric editorial layout. Choose a pattern from the guide's section patterns for each part of the request and the attachments, and set `pattern`. Write `art_direction` for every section (surface, layout, which image, motion) in the guide's terms, and `design_notes` for the page as a whole. The factory checks the anatomy against the guide's frontmatter.
2. **Resolve each section,** in this order:
   - `registered`: a section in `next/components/site/sections/registry.tsx` that renders the pattern. Use it with this page's content.
   - `adopt`: the pattern exists, but only inside one page (a catalog entry with `pageOnly: true`, under `next/app/(site)/<route>/_sections/`). Set `adopt_from` to its catalog slug and `uid` to the reusable name it will get (`novidades-hero` → `site-sections.hero`). The run adopts it as a registered section, as `component.md`'s adopt mode says, and the page it came from must keep working.
   - `new`: nothing renders the pattern. The run builds it from the design system's primitives, following `component.md`. Choose a free `site-sections.<name>` uid.
   - For `adopt` and `new`, `spec` is what the builder needs without asking: props, Strapi fields (snake_case, `site.image` and `site.link` for images and links), the catalog primitives it is built from, and the layout at each breakpoint. Before you write one, check that no registered section already does the job: a new section duplicating one is a finding.
3. **Carousels:** a section with a carousel (rooms, products of one collection, a slideshow) uses the carousel the guide names. List it in `uses`, with the cards its slides are (`swiper-carousel`, `ambient-card`). Its options are in the Swiper MCP (`swiper`), but the component already applies the brand's settings, so a spec names only its props (`slides`, `label`, `full`, `effect`, `dots`). Never use the older `carousel`.
4. `content` is the copy and images each section carries, under its Strapi field names, in the request's language and the guide's voice. Images are files the brief lists in the media library.
5. `missing_components` is only for what no run can make: an image the media library lacks, or a figure the request didn't give. A section is never missing: it is adopted or built. Describe each one so someone can supply it without reading the plan: what it is, the section and Strapi field it belongs in, what asked for it, and what the page shows meanwhile. The factory refuses an entry without the first three.

Rules for the page as a whole:

- `slug` is kebab-case: it is the URL, the Strapi api id and the single type's name. `strapi/src/api/<slug>/` must not exist. `next/app/(site)/<slug>/` must not exist either, unless the request converts that static page: then set `replaces` to the same slug (never invent `<slug>-2026` beside it), and adopt that page's page-only sections.
- Never duplicate an existing landing: same title, same sections, same copy. If the request is close to one that exists, it probably means that one: say so in `question` with `unclear`.
- The plan may run past 8 KB when it specifies sections to adopt or build. Keep each spec to what the builder needs.

Respond with ONLY valid JSON matching `LandingPlanOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence describing the page>",
  "verdict": "build",
  "question": "",
  "replaces": "",
  "slug": "<kebab-case>",
  "title": "<page title>",
  "design_notes": "<how the page follows the guide: anatomy, surfaces, imagery, rhythm>",
  "sections": [
    {
      "uid": "site-sections.<name>",
      "source": "registered",
      "adopt_from": "",
      "pattern": "<the guide's pattern>",
      "purpose": "<why here>",
      "content": "<the copy and images it carries, by Strapi field>",
      "spec": "<for adopt and new: props, Strapi fields, primitives, layout>",
      "art_direction": "<surface, layout, image, motion>",
      "uses": ["<catalog slugs it is built from or shows>"]
    }
  ],
  "missing_components": [
    {
      "name": "<kebab-case name: room-photos>",
      "purpose": "<what is missing: two more room photos of the collection, 1920 and portrait crops>",
      "placement": "<the section and Strapi field it fills: site-sections.ambients-carousel, slides[].image>",
      "evidence": "<what asked for it: the request, the guide's imagery rule, an attachment>",
      "closest_existing": "<what the page shows meanwhile, or nothing>"
    }
  ],
  "artifacts": ["<context_handoff_dir>/plan.md"],
  "commit_message": "<one-line git subject for committing THIS PLAN DOCUMENT>",
  "notes_for_next_agent": "<what the builder must know>"
}
```

`artifacts` is the plan you actually wrote. Gates open it.

### If `workflow` is `change`

A fix, a layout adjustment or a feature in a site that already works: follow `.factory/playbooks/design-system.md`, and the project's design guide, `{{design_guide}}`, for anything visible. The change is small and precise; it is not a redesign.

First decide the `verdict`:

- `build`: the request says what is wrong or what to add, and where (a page, a section, a component, a behaviour).
- `unclear`: it doesn't. Set `question` to the one thing the requester must say, write your reasoning to `<context_handoff_dir>/plan.md`, and leave `slug`, `files` and `qa_urls` empty.

For a `build`:

- Find the cause before planning a fix: read the code, name the file and line it comes from in `spec`. A fix treats the cause, never the symptom on one page.
- `kind`: `fix` (something is broken), `layout` (it works, but looks or sits wrong), `feature` (something new).
- `spec` says exactly what changes in which files, so the builder needs to ask nothing. Reuse what the design system has; a change that copies an existing component is a finding.
- `files` lists every file the builder will create or change. Never the Strapi data, `.env` files, the noindex headers, `robots.txt` or `next/lib/indexing.ts`: production must stay out of search engines.
- `qa_urls` are the dev-server pages that show the change (`http://localhost:3000/...`), the locale prefix included where the route has one (`/en/...`): QA opens each one at three widths. The factory checks that each one answers a page (2xx) or a redirect (3xx).
- `expect_404` lists the `qa_urls` that must answer 404 once the change is built, when a not-found page is the change itself (a missing slug that wrongly answers 200). Leave it empty otherwise: a page that should exist never goes here.
- `slug` is a kebab-case name for the change (`hero-overflow-mobile`): the spec's file name.

Respond with ONLY valid JSON matching `ChangePlanOutput`:

```json
{
  "status": "success",
  "summary": "<one sentence describing the change>",
  "verdict": "build",
  "question": "",
  "kind": "fix",
  "slug": "<kebab-case>",
  "spec": "<the cause, and what changes in which files>",
  "files": ["next/components/site/sections/<name>.tsx"],
  "qa_urls": ["http://localhost:3000/en"],
  "expect_404": [],
  "artifacts": ["<context_handoff_dir>/plan.md"],
  "commit_message": "<one-line git subject for committing THIS PLAN DOCUMENT>",
  "notes_for_next_agent": "<what the builder must know>"
}
```
