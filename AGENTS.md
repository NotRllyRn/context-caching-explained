# AGENTS.md

## Purpose
Static, zero-dependency interactive visual essay explaining LLM tokenization, KV prefix caching, provider TTLs, context rot, compaction, frontier agent harnesses, and GPU serving engines.

## Architecture
- `index.html`, `style.css`, `data.js`, `model.js`, `app.js` — plain static files (no bundler, no ES modules required; works from `file://` or any static host).
- `model.js` — pure calculation module with no DOM dependencies so Node tests run directly against the exact numbers rendered in the page.
- `test/math.test.mjs` — zero-dependency Node unit tests.
- `test/browser.mjs` — Playwright checks across desktop (`1280×800`), phone (`390×844`), light, and dark themes.

## Build, Test & Run
- Local preview: `python3 -m http.server 8000` (or open `index.html` directly).
- Syntax + unit tests: `node --check data.js && node --check model.js && node --check app.js && node --test test/math.test.mjs`
- Browser checks (when Playwright is available): `node test/browser.mjs`

## Deploy
- `.github/workflows/pages.yml` runs syntax + unit tests on every push to `main`, and stages & deploys `index.html`, `style.css`, `data.js`, `model.js`, `app.js` to GitHub Pages when the repository is public.

## Done Check
- `node --check data.js && node --check model.js && node --check app.js && node --test test/math.test.mjs` passes with 0 failures.
- `node test/browser.mjs` passes with 0 failures, `0px` horizontal overflow, and 0 console/page/network errors.
