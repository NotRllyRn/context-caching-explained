# Context Caching, Explained

An interactive visual guide to how LLM prompt caching, KV caches, context rot, and agent compaction actually work—built as a zero-dependency static page.

**[Read the interactive guide →](https://notrllyrn.github.io/context-caching-explained/)**

![Context Caching, Explained preview](assets/preview.png)

## What's inside

1. **Tokens, Prefill & Attention** — Live BPE tokenizer, causal attention matrix, and KV-cache memory calculator.
2. **Inside the KV Cache** — Poke a real `tools[] → system → messages[]` request (timestamps, hot-added MCP tools, `defer_loading`) and watch GPU KV blocks and provider `usage` JSON update live.
3. **Provider Caching & TTL Economics** — Interactive cost curves comparing Anthropic (`5m` / `1h`), OpenAI Responses (`30m` / `12h`), and Google Gemini (implicit vs explicit storage rent).
4. **Context Rot & Hygiene** — Explore the *Lost in the Middle* U-curve and compare raw logs, ingestion stubs, observation masking, and subagent isolation.
5. **Compaction on the Wire** — Step through summary-fork compaction, local history rewrites, active-window occupancy vs orphaned server KV, and both API receipts.
6. **Real Frontier Harnesses** — Side-by-side comparison of Claude Code, Codex CLI, `pi`, and OpenCode (including an interactive tool-pair cut guard).
7. **GPU Serving Engines** — Interactive visualizations for Attention Sinks, PagedAttention, and RadixAttention.
8. **Terms & Sources** — Searchable glossary of 35 paper terms with inline popovers and links to primary provider docs, harness changelogs, and papers.

## Run locally

No build step or runtime dependencies—open `index.html` directly in a browser, or serve the folder locally:

```bash
python3 -m http.server 8000
```

## Verify

```bash
# Syntax check + pure-logic math tests (Node 20+, zero dependencies)
node --check data.js && node --check model.js && node --check app.js && node --test test/math.test.mjs

# Full desktop, phone, light & dark browser checks (install Playwright once if needed)
npm install --no-save playwright && npx playwright install chromium
node test/browser.mjs
```
