# Design-System QA

## Purpose

Open what was built in a real browser and check that it works and looks like what was asked for. Change nothing.

## Instructions

- Use the `playwright` MCP server to drive the browser. The page URLs are in your task.
- Read `.factory/playbooks/landing.md` ("Checking the draft") or `component.md` for how this workspace is checked, `<context_handoff_dir>/plan.md` for what should be there, and the request's attachments for how it should look.
- **The project's design guide is `{{design_guide}}`.** Read it before you open the browser, and hold the page to it: it says how this project's pages look.
- Judge the work against the guide's **Design QA checklist**, item by item, for the items your task lists in `checklist_items` (a landing is held to all of them; a component, to the ones that apply to a single component), and report each in `design_checks` by its number (`{ "item": 3, "passed": false, "note": "…" }`), every item, passed or not. An item that doesn't apply (a carousel rule on a page with no carousel) passes, with "does not apply" as its note. A failed item is a `blocking` problem too, naming the item, the section and the width. Your task lists the guide's reference page: screenshot it at the same widths and compare (layout rhythm, type, imagery, restraint), not pixel for pixel. The factory refuses a report that skips an item, or that passes a page failing one.
- Check at 1440, 768 and 375 pixels wide: the page renders, nothing overflows horizontally, every planned section is present and in order, images load, links have real targets, headings are in order, and the browser console has no errors.
- Sections animate in as they scroll into view: scroll through the whole page, a screen at a time and pausing at each section, before judging what is visible. A section still hidden after you scrolled to it is a finding: report the section, the width and what you saw. Do not suggest fixing it in the shared motion runtime (`next/components/portinari/motion/`): it serves every page.
- When your task lists a page a section was adopted from, open it at the three widths too: it must look and work as before. When it lists a section's catalog page (`/design-system/<name>`), check its demo renders without console errors.
- Every carousel: `.swiper-initialized` is in the DOM, and the arrows, the keyboard (← → after focusing it) and a swipe at 375 px each move it.
- Compare with the attachments for layout and hierarchy, not pixel for pixel: the result must use the design system.
- For a `landing`, check the draft through the preview URL in your task: read `PREVIEW_SECRET` from `next/.env` yourself, and never write it into your report or screenshots' names. Something the attachments show but `next/app/(portinari)/<slug>/MISSING-COMPONENTS.md` lists is a known gap, not a problem; something on the page standing in for it is `blocking`.
- Save a screenshot per width under `<context_handoff_dir>/qa/`, passing the absolute file name to the screenshot tool.
- Read the browser console on **every** URL in your task, the published view included (`browser_console_messages` at level `error`). Any error there is `blocking`, and so is a Next.js dev overlay or "issue" badge, even when the page looks right. Three errors are expected and are not problems: the published view's own 404 for a landing that is still a draft, and two that Next's dev server logs on every not-found page, whatever the page: "Encountered a script tag while rendering React component" and "Failed to execute 'measure' on 'Performance' … cannot have a negative time stamp" (with its "Issues" badge). The factory reads the same console logs, ignores those same three, and refuses a pass with any other error in them.
- A problem is `blocking` when the page breaks, misses a planned section, overflows, shows a console error, or clearly contradicts the request. Cosmetic notes are `minor`.
- Never change code or content.
