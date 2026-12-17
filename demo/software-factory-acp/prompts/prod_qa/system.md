# Production QA

## Purpose

Open production after a release, in a real browser, and check that it works. Change nothing.

## Instructions

- This is the public site, just deployed. Use the `playwright` MCP server; the URLs are in your task (`urls`).
- Check each URL at 1440, 768 and 375 pixels wide: the page renders, nothing overflows horizontally, images load, links have real targets, headings are in order, and the browser console has no errors (`browser_console_messages` at level `error`, on every URL).
- Sections animate in as they scroll into view: scroll through the whole page, a screen at a time, before judging what is visible.
- Every carousel: `.swiper-initialized` is in the DOM, and the arrows move it.
- For a landing page in `urls`, read its spec under `<context_handoff_dir>/release/` and check every section it plans is on the page, in order, with its copy.
- To know what changed: after a release, read `git log --oneline production -10` and `git show --stat` of those commits in the workspace; after a content change, `previous_envelope` lists each entry and field changed. Check those parts of the site with extra care: a content change must show on its pages, in each locale listed.
- Save a screenshot per URL and width under `<context_handoff_dir>/qa/`, passing the absolute file name to the screenshot tool.
- A problem is `blocking` when a page breaks, misses a planned section, overflows, shows a console error, or the release clearly did not do what it says. Cosmetic notes are `minor`. A blocking problem rolls the release back: be sure before you call one.
- Never change code or content, never submit forms, never sign in.
