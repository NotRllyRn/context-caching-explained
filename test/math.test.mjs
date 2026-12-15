// Pure-logic tests for model.js. Run: node --test test/math.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const dir = new URL('..', import.meta.url);
await import(fileURLToPath(new URL('data.js', dir)));
await import(fileURLToPath(new URL('model.js', dir)));
const M = globalThis.CacheModel;
const D = globalThis.ExplorableData;
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('calcCost applies read, write and output multipliers', () => {
  // 90k read at 0.1x + 10k uncached = 19k-equivalent base tokens
  close(M.calcCost({ read: 90000, uncached: 10000 }, { base: 1, readX: 0.1 }), 0.019);
  // 1,000 tokens written at 1.25x on a $3/M base
  close(M.calcCost({ writes: [{ tokens: 1000, x: 1.25 }] }, { base: 3 }), 0.00375);
  // output at $15/M plus rent
  close(M.calcCost({ output: 1000, rent: 0.5 }, { base: 3, out: 15 }), 0.515);
});

test('BPE training is deterministic and tokenize round-trips text', () => {
  const a = M.trainBPE(D.CORPUS, 600);
  const b = M.trainBPE(D.CORPUS, 600);
  assert.deepEqual(a, b);
  const tk = M.buildTokenizer(a);
  for (const p of Object.values(D.PRESETS)) {
    const toks = M.tokenize(p.text, tk);
    assert.equal(toks.map((t) => t.text).join(''), p.text);
    assert.ok(toks.every((t) => Number.isInteger(t.id) && t.id >= 0 && t.id < tk.size));
  }
  // non-ASCII and leading BOM fall back to bytes and still round-trip
  const s = '\uFEFFnaïve café — 東京';
  assert.equal(M.tokenize(s, tk).map((t) => t.text).join(''), s.normalize());
});

test('BPE merges frequent pairs: prose compresses better than JSON and diffs', () => {
  const tk = M.buildTokenizer(M.trainBPE(D.CORPUS, 600));
  const ratio = (s) => s.length / M.tokenize(s, tk).length;
  const en = ratio(D.PRESETS.english.text);
  assert.ok(en > ratio(D.PRESETS.json.text));
  assert.ok(en > ratio(D.PRESETS.diff.text));
  // " the" is one learned token
  assert.equal(M.tokenize(' the', tk).length, 1);
});

test('attention pairs and KV bytes', () => {
  assert.equal(M.attentionPairs(1), 1);
  assert.equal(M.attentionPairs(79), 3160);
  // 32 layers, 8 KV heads, d=128, BF16, 32,768 tokens = 4 GiB (Kwon et al.)
  assert.equal(M.kvBytes({ layers: 32, kvHeads: 8, headDim: 128, bytes: 2 }, 32768), 4 * 1024 ** 3);
  assert.equal(M.kvBytes({ layers: 80, kvHeads: 8, headDim: 128, bytes: 2 }, 1), 327680);
  assert.equal(M.formatBytes(4 * 1024 ** 3), '4.00 GiB');
});

test('prefixMatch: first changed block invalidates everything to its right', () => {
  const prev = [
    { id: 'tools', key: 't1', tokens: 3000 },
    { id: 'sys', key: 's1', tokens: 2000 },
    { id: 'm1', key: 'm1', tokens: 6000 },
  ];
  const append = prefixOk(prev.concat([{ id: 'm2', key: 'm2', tokens: 1000 }]));
  assert.equal(append.hit, 11000);
  assert.equal(append.miss, 1000);
  assert.equal(append.firstMiss, 3);

  const ts = M.prefixMatch(prev, [prev[0], { id: 'sys', key: 's2', tokens: 2012 }, prev[2]]);
  assert.equal(ts.hit, 3000);
  assert.equal(ts.firstMiss, 1);
  assert.deepEqual(ts.blocks.map((b) => b.status), ['hit', 'miss', 'miss']);

  const tools = M.prefixMatch(prev, [{ id: 'tools', key: 't2', tokens: 4200 }, prev[1], prev[2]]);
  assert.equal(tools.hit, 0);
  assert.equal(tools.firstMiss, 0);

  // minimum cacheable length and 128-token chunking (pre-5.6 OpenAI)
  assert.equal(M.prefixMatch(prev, prev, { minTokens: 20000 }).hit, 0);
  const chunked = M.prefixMatch([{ key: 'a', tokens: 1300 }], [{ key: 'a', tokens: 1300 }, { key: 'b', tokens: 10 }], { chunk: 128 });
  assert.equal(chunked.hit, 1280);
  // Gemini 4: at least the last 2,050 tokens bill at the base rate
  const g = M.prefixMatch([{ key: 'a', tokens: 5000 }], [{ key: 'a', tokens: 5000 }, { key: 'b', tokens: 1000 }], { tailAtBase: 2050 });
  assert.equal(g.hit, 6000 - 2050);

  function prefixOk(next) {
    return M.prefixMatch(prev, next);
  }
});

test('usageFor builds provider-shaped receipts with the right costs', () => {
  const m = { hit: 27000, miss: 3000, total: 30000 };
  const a = M.usageFor('anthropic', m, 0);
  assert.equal(a.usage.cache_read_input_tokens, 27000);
  assert.equal(a.usage.cache_creation_input_tokens, 3000);
  close(a.cost, (27000 * 0.1 + 3000 * 1.25) * 3 / 1e6);
  close(a.hitRate, 0.9);
  const o = M.usageFor('openai', m, 0);
  assert.equal(o.usage.input_tokens, 30000);
  assert.equal(o.usage.input_tokens_details.cached_tokens, 27000);
  close(o.cost, (27000 * 0.05 + 3000 * 1.25) * 3 / 1e6);
  const g = M.usageFor('gemini4', m, 0);
  assert.equal(g.usage.usageMetadata.cachedContentTokenCount, 27000);
  close(g.cost, (27000 * 0.05 + 3000) * 3 / 1e6);
});

test('TTL economics: 5m wins short gaps, 1h wins 5–60 min gaps, uncached wins past 60', () => {
  const base = { provider: 'anthropic', prefix: 20000, turns: 8 };
  const short = M.compareStrategies({ ...base, gapMin: 2 });
  assert.equal(short.winner.id, 'tail5m');
  const mid = M.compareStrategies({ ...base, gapMin: 7 });
  assert.equal(mid.winner.id, 'tail1h');
  const t5 = mid.results.find((r) => r.id === 'tail5m');
  const none = mid.results.find((r) => r.id === 'none');
  assert.ok(t5.totalCost > none.totalCost, 'an expiring 5m cache costs more than no cache');
  assert.ok(t5.rows.slice(1).every((r) => r.state === 'cold'));
  const long = M.compareStrategies({ ...base, gapMin: 90 });
  assert.equal(long.winner.id, 'none');

  // exact turn-by-turn numbers for the 5m pin at a 2-minute gap
  const s = M.simulateSession({ ...base, gapMin: 2, strategy: 'tail5m', base: 3 });
  close(s.rows[0].cost, 21500 * 1.25 * 3 / 1e6);
  close(s.rows[1].cost, (21500 * 0.1 + 1500 * 1.25) * 3 / 1e6);

  // split: between 5 and 60 minutes only the 1h prefix hits
  const split = M.simulateSession({ ...base, gapMin: 20, strategy: 'split' });
  assert.equal(split.rows[1].state, 'partial');
  assert.equal(split.rows[1].usage.read, 20000);
});

test('TTL economics: OpenAI 30m vs 12h and Gemini explicit rent', () => {
  const o = M.compareStrategies({ provider: 'openai', prefix: 20000, turns: 8, gapMin: 20 });
  assert.equal(o.winner.id, 'tail30m');
  assert.equal(M.compareStrategies({ provider: 'openai', prefix: 20000, turns: 8, gapMin: 35 }).winner.id, 'tail12h');
  const g = M.simulateSession({ provider: 'gemini31', strategy: 'explicit', prefix: 100000, turns: 2, gapMin: 60, base: 3 });
  // turn 2: 100k read at 0.1x + 3,000 uncached conversation + 1 hour of rent on 100k at $4.50/M-hr
  close(g.rows[1].cost, (100000 * 0.1 + 3000) * 3 / 1e6 + 0.45);
  const ex = M.explainWinner({ provider: 'anthropic', gapMin: 7, turns: 8 }, M.compareStrategies({ provider: 'anthropic', prefix: 20000, turns: 8, gapMin: 7 }));
  assert.match(ex.text, /1h pin wins/);
  assert.ok(ex.pct > 0 && ex.pct < 100);
  // 2 turns at a 7m Anthropic gap or 35m OpenAI gap: warm read doesn't pay back the 2x/2.5x write surcharge
  const shortA = { provider: 'anthropic', prefix: 20000, turns: 2, gapMin: 7 };
  const exA = M.explainWinner(shortA, M.compareStrategies(shortA));
  assert.equal(exA.winner, 'none');
  assert.match(exA.text, /^Uncached wins\. With only 2 turns at 7m gaps, the cache reads do not pay back the write surcharge\.$/);
  const shortO = { provider: 'openai', prefix: 20000, turns: 2, gapMin: 35 };
  const exO = M.explainWinner(shortO, M.compareStrategies(shortO));
  assert.equal(exO.winner, 'none');
  assert.match(exO.text, /^Uncached wins\. With only 2 turns at 35m gaps, the cache reads do not pay back the write surcharge\.$/);
  // exact tie: Gemini 3.1 Pro, 27k prefix, 3 turns, 15m gaps, $3/M -> Uncached and Explicit tie at $0.11205
  const tieOpts = { provider: 'gemini31', prefix: 27000, turns: 3, gapMin: 15, base: 3 };
  const tieCmp = M.compareStrategies(tieOpts);
  assert.equal(tieCmp.tied.length, 2);
  const exTie = M.explainWinner(tieOpts, tieCmp);
  assert.equal(exTie.tied, true);
  assert.match(exTie.text, /tie at the lowest cost/i);
  assert.ok(!/wins\./.test(exTie.text));
});

test('Lost in the Middle curve passes through the measured points', () => {
  close(M.litmRecall(0), 75.8);
  close(M.litmRecall(9 / 19), 53.8);
  close(M.litmRecall(1), 63.2);
  assert.ok(M.litmRecall(0.5) < M.LITM.closedBook);
});

test('hygiene strategies: stub is cheapest when the fact is never needed; mask breaks the cache', () => {
  const run = (need) => Object.fromEntries(['raw', 'stub', 'mask', 'subagent'].map((s) => [s, M.hygieneTrace(s, { needAgain: need })]));
  const never = run(false);
  const cheapest = Object.values(never).sort((a, b) => a.cost - b.cost)[0];
  assert.equal(cheapest.strategy, 'stub');
  // masking at turn 4 rewrites everything after the log slot
  const turn4 = never.mask.requests[3];
  assert.equal(turn4.hit, 21000);
  assert.equal(turn4.miss, 150 + 3000);
  assert.ok(never.mask.hitRate < never.raw.hitRate);
  // raw keeps the 8k log in every later request
  assert.equal(never.raw.peak, 20000 + 6000 + 8000);
  // needing the fact again costs stub a retrieval turn
  const need = run(true);
  assert.ok(need.stub.retrieval);
  assert.equal(need.stub.requests.length, 7);
  assert.ok(need.stub.cost > never.stub.cost);
  assert.equal(need.subagent.extra[0].total, 11000);
});

test('compactionTrace: two requests, pinned system survives the swap', () => {
  const p = M.compactionTrace({ pinned: true });
  assert.equal(p.before, 160000);
  assert.equal(p.usage1.cache_read_input_tokens, 160000);
  assert.equal(p.usage1.cache_creation_input_tokens, 500);
  assert.equal(p.usage1.output_tokens, 5000);
  assert.equal(p.beat2.input, 4000 + 3000 + 5000 + 15000 + 1000);
  assert.equal(p.usage2.cache_read_input_tokens, 7000);
  assert.equal(p.usage2.cache_creation_input_tokens, 21000);
  close(p.beat1.cost, (160000 * 0.1 + 500 * 1.25) * 3 / 1e6 + 5000 * 15 / 1e6);
  close(p.beat2.cost, (7000 * 0.1 + 21000 * 1.25) * 3 / 1e6);
  assert.equal(p.rewrite.removed, 138000);
  const u = M.compactionTrace({ pinned: false });
  assert.equal(u.usage2.cache_read_input_tokens, 0);
  assert.ok(u.total > p.total);
  // pi-style fork: no cache write on the summary call
  const pi = M.compactionTrace({ forkWrites: false });
  assert.equal(pi.usage1.cache_creation_input_tokens, 0);
  assert.equal(pi.usage1.input_tokens, 500);
});

test('harnessCompare: v1.2 mid-session prune costs extra; Codex reads at 0.05x', () => {
  const h = M.harnessCompare();
  assert.ok(h.opencode1.prune > 0);
  assert.ok(h.opencode1.total > h.opencode2.total);
  assert.ok(h.codex.beat1 < h.claude.beat1);
  assert.equal(h.pi.beat2HitRate, 0);
});

test('piCutGuard never keeps a tool_result without its tool_call', () => {
  const E = D.PI_ENTRIES;
  const at = (id) => E.findIndex((e) => e.id === id);
  const g = M.piCutGuard(E, at('e43'));
  assert.equal(g.snapped, true);
  assert.equal(g.firstKeptEntryId, 'e42');
  assert.equal(E[g.cut].type, 'tool_call');
  const ok = M.piCutGuard(E, at('e44'));
  assert.equal(ok.snapped, false);
  assert.equal(ok.keptTokens + ok.summarizedTokens, E.reduce((a, e) => a + e.tokens, 0));
  // every possible cut is valid
  for (let i = 0; i < E.length; i++) assert.notEqual(E[M.piCutGuard(E, i).cut].type, 'tool_result');
  // default keepRecentTokens = 20,000
  const d = M.piDefaultCut(E, 20000);
  assert.ok(d.keptTokens >= 20000);
  assert.equal(d.firstKeptEntryId, 'e44');
});

test('engine toys: paged utilization, radix savings, sink state', () => {
  const c = M.pagedUtil({ mode: 'contig', lengths: [100, 60, 130] });
  close(c.util, 290 / 960);
  const p = M.pagedUtil({ mode: 'paged', lengths: [100, 60, 130] });
  assert.deepEqual(p.blocks, [7, 4, 9]);
  close(p.util, 290 / 320);
  assert.deepEqual(M.radixSavings({ agents: 3 }), { naive: 18000, shared: 10000, saved: 8000 });
  assert.equal(M.sinkState({ stream: 4096, sinks: false }).stable, false);
  assert.equal(M.sinkState({ stream: 4096, sinks: true }).stable, true);
  assert.equal(M.sinkState({ stream: 1024, sinks: false }).stable, true);
});

test('content: 35 terms, 13 papers, https links only', () => {
  assert.equal(D.TERMS.length, 35);
  assert.equal(D.PAPERS.length, 13);
  const urls = D.PAPERS.map((p) => p.url).concat(D.RADAR.flatMap((g) => g.links.map((l) => l[1])));
  assert.ok(urls.every((u) => u.startsWith('https://')));
  assert.equal(new Set(D.TERMS.map((t) => t.term)).size, 35);
});

test('Gemini explicit turn 1: cached read + uncached new tokens, no creation fee', () => {
  const g = M.simulateSession({ provider: 'gemini31', strategy: 'explicit', prefix: 20000, turns: 1, gapMin: 7, base: 3 });
  const r = g.rows[0];
  // 20k prefix at 0.1x + 1.5k new at 1.0x on $3/M = $0.0105; rent accrues over later gaps
  close(r.cost, 0.0105);
  assert.equal(r.usage.read, 20000);
  assert.equal(r.usage.uncached, 1500);
  assert.equal(r.usage.rent, 0);
  assert.deepEqual(r.usage.writes, []);
});

test('Figure 3 gap stops straddle 5m, 30m, 1h and 12h', () => {
  assert.deepEqual(M.GAP_STOPS, [1, 2, 4, 7, 15, 35, 65, 180, 750]);
  const win = (provider, gapMin) => M.compareStrategies({ provider, prefix: 20000, turns: 8, gapMin }).winner.id;
  assert.equal(win('anthropic', 4), 'tail5m');
  assert.equal(win('anthropic', 7), 'tail1h');
  assert.equal(win('anthropic', 65), 'none');
  assert.equal(win('openai', 15), 'tail30m');
  assert.equal(win('openai', 35), 'tail12h');
  assert.equal(win('openai', 750), 'none');
  assert.equal(M.fmtGap(750), '12h 30m');
  assert.equal(M.fmtGap(65), '1h 5m');
  assert.equal(M.fmtGap(180), '3h');
  const ex = M.explainWinner({ provider: 'openai', gapMin: 750, turns: 8 }, M.compareStrategies({ provider: 'openai', prefix: 20000, turns: 8, gapMin: 750 }));
  assert.match(ex.text, /even 12h retention lapses/);
});

test('OpenCode v1.2.15 prune: incremental cache-bust penalty, not a whole request', () => {
  const h = M.harnessCompare(3);
  // 83k re-rendered tokens written at 1.25x instead of read at 0.1x on $3/M
  close(h.opencode1.prune, 83000 * (1.25 - 0.1) * 3 / 1e6);
  close(h.opencode1.prune, 0.28635);
  close(h.opencode1.total, h.opencode1.beat1 + h.opencode1.beat2 + h.opencode1.prune);
  for (const id of ['claude', 'codex', 'pi', 'opencode2']) assert.equal(h[id].prune, 0);
});

test('Figure 6 snippets and wire diagrams match the model', () => {
  const claude = M.compactionTrace(M.HARNESS_PROFILES.claude);
  const snip = D.HARNESSES.claude.snippet;
  assert.equal(+snip.match(/"cache_read_input_tokens": (\d+)/)[1], claude.usage2.cache_read_input_tokens);
  assert.equal(+snip.match(/"cache_creation_input_tokens": (\d+)/)[1], claude.usage2.cache_creation_input_tokens);
  // a 0% next-turn hit means no block in the next-request diagram can be cached
  const h = M.harnessCompare();
  assert.equal(h.pi.beat2HitRate, 0);
  assert.ok(D.HARNESSES.pi.wire.every(([, cls]) => cls !== 'pin'));
  assert.ok(h.claude.beat2HitRate > 0 && D.HARNESSES.claude.wire.some(([, cls]) => cls === 'pin'));
});

test('piCutGuard keeps parallel tool calls paired by callId', () => {
  const E = [
    { id: 'u', type: 'user', tokens: 100 },
    { id: 'call1', type: 'tool_call', callId: 'a', tokens: 10 },
    { id: 'call2', type: 'tool_call', callId: 'b', tokens: 10 },
    { id: 'res1', type: 'tool_result', callId: 'a', tokens: 500 },
    { id: 'res2', type: 'tool_result', callId: 'b', tokens: 500 },
    { id: 'asst', type: 'assistant', tokens: 50 },
  ];
  for (let i = 0; i < E.length; i++) {
    const g = M.piCutGuard(E, i);
    const kept = E.slice(g.cut);
    const keptCalls = new Set(kept.filter((e) => e.type === 'tool_call').map((e) => e.callId));
    for (const r of kept.filter((e) => e.type === 'tool_result')) assert.ok(keptCalls.has(r.callId), `cut ${i} keeps ${r.id} without its call`);
  }
  // cutting at call2 would keep res1 without call1: snap back to call1
  const g = M.piCutGuard(E, 2);
  assert.equal(g.firstKeptEntryId, 'call1');
  assert.equal(g.snapped, true);
  assert.equal(M.piCutGuard(E, 4).firstKeptEntryId, 'call1');
  assert.equal(M.piCutGuard(E, 5).snapped, false);
});

test('Figure 7a attention shares always sum to exactly 100%', () => {
  for (const cols of [1, 2, 8, 32]) {
    for (const [overflow, sinks] of [[false, false], [false, true], [true, false], [true, true]]) {
      for (const stream of [512, 2048, 4096, 8192]) {
        const { sink, shares } = M.sinkShares({ cols, overflow, sinks, stream });
        assert.equal(shares.length, cols);
        close(sink + shares.reduce((a, b) => a + b, 0), 1, 1e-12);
        assert.ok(shares.every((v) => v > 0));
      }
    }
  }
});
