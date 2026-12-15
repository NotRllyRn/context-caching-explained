// Pure calculation model for the explorable. No DOM access.
// Loaded as a classic <script> (works from file://) and via `import()` in Node tests.
// Every number the figures display comes from a function in this file.
(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Pricing. Multipliers are verified against provider docs (Dec 2026).
  // Base $/1M rates are illustrative inputs the reader can change.
  // ---------------------------------------------------------------------------
  const DEFAULT_BASE = 3.0; // $ per 1M ordinary input tokens (illustrative)
  const DEFAULT_OUT = 15.0; // $ per 1M output tokens (illustrative)

  const PROVIDERS = {
    anthropic: {
      label: 'Anthropic',
      read: 0.1, // most models; 0.05 on Opus/Sonnet 5.5
      write5m: 1.25,
      write1h: 2.0,
    },
    openai: {
      label: 'OpenAI GPT-6.2',
      read: 0.05,
      write30m: 1.25,
      write12h: 2.5,
      minTokens: 1024,
    },
    gemini4: {
      label: 'Gemini 4 (implicit)',
      read: 0.05, // 95% off on Gemini 4
      tailAtBase: 2050, // at least the last 2,050 tokens bill at the standard rate
    },
    gemini31: {
      label: 'Gemini 3.1 Pro Preview',
      read: 0.1, // 90% off on Standard
      rentPerMHour: 4.5, // explicit cachedContents storage, $ per 1M tokens per hour
    },
  };

  /**
   * Dollar cost of one request.
   * usage: { uncached, read, writes: [{ tokens, x }], output, rent }
   * price: { base, out, readX }
   */
  function calcCost(usage, price) {
    const base = (price && price.base != null ? price.base : DEFAULT_BASE) / 1e6;
    const out = (price && price.out != null ? price.out : DEFAULT_OUT) / 1e6;
    const readX = price && price.readX != null ? price.readX : 0;
    let c = (usage.uncached || 0) * base + (usage.read || 0) * base * readX;
    for (const w of usage.writes || []) c += w.tokens * base * w.x;
    c += (usage.output || 0) * out;
    c += usage.rent || 0;
    return c;
  }

  function sumWrites(u) {
    return (u.writes || []).reduce((a, w) => a + w.tokens, 0);
  }

  // ---------------------------------------------------------------------------
  // Byte-level BPE (Sennrich et al. 2016; GPT-2 style pre-tokenization).
  // A real BPE: merges are learned from a corpus, then applied by rank.
  // ---------------------------------------------------------------------------
  const PRE = /'(?:s|t|re|ve|m|ll|d)| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
  const enc = new TextEncoder();

  function pretokenize(text) {
    return text.match(PRE) || [];
  }

  function mergePair(ids, a, b, id) {
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      if (i < ids.length - 1 && ids[i] === a && ids[i + 1] === b) {
        out.push(id);
        i++;
      } else out.push(ids[i]);
    }
    return out;
  }

  /** Learn `nMerges` merges from `corpus`. Deterministic (ties -> smaller pair key). */
  function trainBPE(corpus, nMerges) {
    const freq = new Map();
    for (const w of pretokenize(corpus)) freq.set(w, (freq.get(w) || 0) + 1);
    const words = [...freq].map(([w, c]) => ({ ids: Array.from(enc.encode(w)), c }));
    const merges = [];
    for (let m = 0; m < nMerges; m++) {
      const counts = new Map();
      for (const { ids, c } of words) {
        for (let i = 0; i < ids.length - 1; i++) {
          const k = ids[i] * 65536 + ids[i + 1];
          counts.set(k, (counts.get(k) || 0) + c);
        }
      }
      let best = -1;
      let bestC = 1; // a pair must occur at least twice
      for (const [k, c] of counts) {
        if (c > bestC || (c === bestC && best !== -1 && k < best)) {
          best = k;
          bestC = c;
        }
      }
      if (best < 0) break;
      const a = Math.floor(best / 65536);
      const b = best % 65536;
      const id = 256 + m;
      merges.push([a, b]);
      for (const w of words) w.ids = mergePair(w.ids, a, b, id);
    }
    return merges;
  }

  function buildTokenizer(merges) {
    const ranks = new Map();
    const vocab = [];
    for (let i = 0; i < 256; i++) vocab.push(Uint8Array.of(i));
    merges.forEach(([a, b], m) => {
      ranks.set(a * 65536 + b, 256 + m);
      const v = new Uint8Array(vocab[a].length + vocab[b].length);
      v.set(vocab[a], 0);
      v.set(vocab[b], vocab[a].length);
      vocab.push(v);
    });
    return { ranks, vocab, cache: new Map(), size: vocab.length };
  }

  function encodeWord(word, tk) {
    const hit = tk.cache.get(word);
    if (hit) return hit;
    let ids = Array.from(enc.encode(word));
    while (ids.length > 1) {
      let bestId = Infinity;
      let bi = -1;
      for (let i = 0; i < ids.length - 1; i++) {
        const r = tk.ranks.get(ids[i] * 65536 + ids[i + 1]);
        if (r !== undefined && r < bestId) {
          bestId = r;
          bi = i;
        }
      }
      if (bi < 0) break;
      ids = mergePair(ids, ids[bi], ids[bi + 1], bestId);
    }
    tk.cache.set(word, ids);
    return ids;
  }

  /**
   * Encode text -> [{ id, text }]. Concatenating `text` reproduces the input.
   * A token can hold part of a multi-byte character; its text is then '' and
   * the character appears on the token that completes it (streaming decode).
   */
  function tokenize(text, tk) {
    const out = [];
    const sd = new TextDecoder('utf-8', { ignoreBOM: true });
    for (const w of pretokenize(text)) {
      for (const id of encodeWord(w, tk)) out.push({ id, text: sd.decode(tk.vocab[id], { stream: true }) });
    }
    return out;
  }

  /** Causal attention: token i attends to 0..i, so n tokens => n(n+1)/2 pairs. */
  function attentionPairs(n) {
    return (n * (n + 1)) / 2;
  }

  /** Raw KV bytes for one sequence: 2 x L x n_kv x d_head x n x bytes. */
  function kvBytes({ layers, kvHeads, headDim, bytes = 2 }, n) {
    return 2 * layers * kvHeads * headDim * n * bytes;
  }

  function formatBytes(b) {
    if (b >= 1024 ** 3) return (b / 1024 ** 3).toFixed(2) + ' GiB';
    if (b >= 1024 ** 2) return (b / 1024 ** 2).toFixed(1) + ' MiB';
    if (b >= 1024) return (b / 1024).toFixed(0) + ' KiB';
    return b + ' B';
  }

  // ---------------------------------------------------------------------------
  // Exact-prefix matching over request blocks.
  // blocks: [{ id, key, tokens }]. A block hits only if it and every block
  // before it are byte-identical to the previous request.
  // ---------------------------------------------------------------------------
  function prefixMatch(prev, next, opts) {
    const o = opts || {};
    let i = 0;
    while (i < prev.length && i < next.length && prev[i].key === next[i].key) i++;
    let hit = 0;
    for (let j = 0; j < i; j++) hit += next[j].tokens;
    const total = next.reduce((a, b) => a + b.tokens, 0);
    if (o.minTokens && hit < o.minTokens) hit = 0;
    if (o.chunk) hit = Math.floor(hit / o.chunk) * o.chunk;
    if (o.tailAtBase) hit = Math.max(0, Math.min(hit, total - o.tailAtBase));
    // Per-block status after any rounding.
    let acc = 0;
    const blocks = next.map((b, j) => {
      const start = acc;
      acc += b.tokens;
      let status;
      if (j < i && acc <= hit) status = 'hit';
      else if (j < i && start < hit) status = 'partial';
      else status = j < i ? 'unbilled-match' : 'miss';
      return { id: b.id, tokens: b.tokens, status };
    });
    return { firstMiss: i < next.length ? i : -1, hit, miss: total - hit, total, blocks };
  }

  /** Provider usage receipt + cost for a matched request. */
  function usageFor(provider, match, output, price) {
    const p = PROVIDERS[provider];
    const pr = Object.assign({ base: DEFAULT_BASE, out: DEFAULT_OUT }, price || {}, { readX: p.read });
    let u;
    let usage;
    if (provider === 'anthropic') {
      u = { uncached: 0, read: match.hit, writes: [{ tokens: match.miss, x: p.write5m }], output };
      usage = {
        input_tokens: 0,
        cache_creation_input_tokens: match.miss,
        cache_read_input_tokens: match.hit,
        output_tokens: output,
      };
    } else if (provider === 'openai') {
      u = { uncached: 0, read: match.hit, writes: [{ tokens: match.miss, x: p.write30m }], output };
      usage = {
        input_tokens: match.total,
        input_tokens_details: { cached_tokens: match.hit, cache_write_tokens: match.miss },
        output_tokens: output,
      };
    } else {
      // gemini4 implicit: no write fee, discounted read, tail at base
      u = { uncached: match.miss, read: match.hit, writes: [], output };
      usage = {
        usageMetadata: {
          promptTokenCount: match.total,
          cachedContentTokenCount: match.hit,
          candidatesTokenCount: output,
        },
      };
    }
    return { usage, cost: calcCost(u, pr), hitRate: match.hit / match.total };
  }

  // ---------------------------------------------------------------------------
  // Multi-turn TTL economics (Figure 3).
  // Request k (0-based) = prefix + (k+1)*turnTokens. The previous request's
  // tokens (prefix + k*turnTokens) are cacheable if the TTL has not lapsed.
  // A hit refreshes the TTL, so only the idle gap matters.
  // ---------------------------------------------------------------------------
  const STRATEGIES = {
    anthropic: [
      { id: 'none', label: 'Uncached' },
      { id: 'tail5m', label: '5m pin' },
      { id: 'tail1h', label: '1h pin' },
      { id: 'split', label: '1h system + 5m tail' },
    ],
    openai: [
      { id: 'none', label: 'Uncached' },
      { id: 'tail30m', label: '30m retention' },
      { id: 'tail12h', label: '12h retention' },
    ],
    gemini31: [
      { id: 'none', label: 'Uncached' },
      { id: 'implicit', label: 'Implicit (best case)' },
      { id: 'explicit', label: 'Explicit + rent' },
    ],
  };

  function simulateSession({ provider, strategy, prefix, turns, gapMin, turnTokens = 1500, base = DEFAULT_BASE }) {
    const rows = [];
    const p = PROVIDERS[provider];
    const price = { base, readX: p.read, out: 0 };
    for (let k = 0; k < turns; k++) {
      const total = prefix + (k + 1) * turnTokens;
      const prev = prefix + k * turnTokens;
      const g = k === 0 ? Infinity : gapMin;
      let u;
      let state; // 'cold' | 'hit' | 'partial' | 'none'
      const tail = (ttl, x) => {
        if (g <= ttl) {
          state = 'hit';
          return { read: prev, writes: [{ tokens: total - prev, x }], uncached: 0 };
        }
        state = 'cold';
        return { read: 0, writes: [{ tokens: total, x }], uncached: 0 };
      };
      if (strategy === 'none') {
        state = 'none';
        u = { uncached: total, read: 0, writes: [] };
      } else if (strategy === 'tail5m') u = tail(5, p.write5m);
      else if (strategy === 'tail1h') u = tail(60, p.write1h);
      else if (strategy === 'tail30m') u = tail(30, p.write30m);
      else if (strategy === 'tail12h') u = tail(720, p.write12h);
      else if (strategy === 'split') {
        const conv = total - prefix;
        if (g <= 5) {
          state = 'hit';
          u = { read: prev, writes: [{ tokens: total - prev, x: p.write5m }], uncached: 0 };
        } else if (g <= 60) {
          state = 'partial';
          u = { read: prefix, writes: [{ tokens: conv, x: p.write5m }], uncached: 0 };
        } else {
          state = 'cold';
          u = { read: 0, writes: [{ tokens: prefix, x: p.write1h }, { tokens: conv, x: p.write5m }], uncached: 0 };
        }
      } else if (strategy === 'implicit') {
        // Best case: the request is routed to a warm cache. Not guaranteed.
        if (k === 0) {
          state = 'cold';
          u = { uncached: total, read: 0, writes: [] };
        } else {
          state = 'hit';
          u = { uncached: total - prev, read: prev, writes: [] };
        }
      } else if (strategy === 'explicit') {
        // cachedContents holds the static prefix; the conversation stays uncached.
        // Every generation that references the cache, turn 1 included, bills the
        // cached prefix at the read rate and new tokens at the standard rate.
        // Storage rent ($/1M tokens/hour, prorated) accrues over each idle gap and
        // is attributed to the turn that ends it. No creation fee is modeled.
        const rent = k === 0 ? 0 : (prefix / 1e6) * p.rentPerMHour * (gapMin / 60);
        state = 'partial';
        u = { uncached: total - prefix, read: prefix, writes: [], rent };
      } else throw new Error('unknown strategy ' + strategy);
      rows.push({ k, total, state, usage: u, cost: calcCost(u, price) });
    }
    const totalCost = rows.reduce((a, r) => a + r.cost, 0);
    return { rows, totalCost };
  }

  function compareStrategies(opts) {
    const list = STRATEGIES[opts.provider];
    const results = list.map((s) => Object.assign({ id: s.id, label: s.label }, simulateSession(Object.assign({}, opts, { strategy: s.id }))));
    const sorted = results.slice().sort((a, b) => a.totalCost - b.totalCost);
    const best = sorted[0].totalCost;
    const tied = sorted.filter((r) => Math.abs(r.totalCost - best) < 1e-9);
    return { results, winner: sorted[0], runnerUp: sorted[1], tied };
  }

  /** Idle-gap stops for Figure 3: each pair straddles a TTL (5m, 30m, 1h, 12h). */
  const GAP_STOPS = [1, 2, 4, 7, 15, 35, 65, 180, 750];

  function fmtGap(min) {
    if (min < 60) return min + 'm';
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h + 'h' + (m ? ' ' + m + 'm' : '');
  }

  /** Plain-language reason for the winner. */
  function explainWinner(opts, cmp) {
    const { provider, gapMin, turns } = opts;
    const w = cmp.winner;
    const r = cmp.runnerUp;
    const tied = cmp.tied && cmp.tied.length > 1 ? cmp.tied : null;
    if (tied) {
      const names = tied.map((x) => x.label).join(' and ');
      return {
        text: `${names} tie at the lowest cost. Both bill the same input total over ${turns} turns at ${fmtGap(gapMin)} gaps.`,
        pct: 0,
        tied: true,
        winners: tied.map((x) => x.id),
        winner: w.id,
        runnerUp: r.id,
      };
    }
    const pct = r.totalCost > 0 ? Math.round((1 - w.totalCost / r.totalCost) * 100) : 0;
    const gap = `${fmtGap(gapMin)} gaps`;
    let why = '';
    if (provider === 'anthropic') {
      if (gapMin > 60) why = `At ${gap} every TTL lapses between turns, so each write surcharge buys nothing.`;
      else if (w.id === 'none') why = `With only ${turns} turns at ${gap}, the cache reads do not pay back the write surcharge.`;
      else if (gapMin > 5) why = `At ${gap} the 5m cache expires before every turn; a 1h entry is still warm.`;
      else why = `At ${gap} the 5m cache stays warm, so its cheaper 1.25× write wins over 2×.`;
    } else if (provider === 'openai') {
      if (gapMin > 720) why = `At ${gap} even 12h retention lapses between turns, so each write surcharge buys nothing.`;
      else if (w.id === 'none') why = `With only ${turns} turns at ${gap}, the cache reads do not pay back the write surcharge.`;
      else if (gapMin > 30) why = `At ${gap} 30m retention lapses; 12h keeps the prefix warm.`;
      else why = `At ${gap} 30m retention stays warm, so its 1.25× write beats 2.5×.`;
    } else {
      if (w.id === 'implicit') why = `Implicit caching has no write fee or rent, if your requests land on a warm cache (not guaranteed).`;
      else if (w.id === 'explicit') why = `Explicit rent for ${turns - 1} gaps of ${fmtGap(gapMin)} is cheaper than reprocessing the prefix.`;
      else why = `Rent over ${fmtGap(gapMin)} gaps costs more than reprocessing the prefix each turn.`;
    }
    return { text: `${w.label} wins. ${why}`, pct, tied: false, winners: [w.id], winner: w.id, runnerUp: r.id };
  }

  // ---------------------------------------------------------------------------
  // Context hygiene strategies (Figure 4). Anthropic 5m pricing, warm gaps.
  // 6 requests. The 8k CI log arrives as a tool result before request 2.
  // ---------------------------------------------------------------------------
  const LITM = { start: 75.8, middle: 53.8, end: 63.2, closedBook: 56.1 }; // Liu et al. 2024, 20-doc QA, GPT-3.5-Turbo

  /** Accuracy at relative position f in [0,1], linear between the 3 measured points (docs 1, 10, 20). */
  function litmRecall(f) {
    const idx = 1 + 19 * Math.min(1, Math.max(0, f));
    if (idx <= 10) return LITM.start + ((idx - 1) / 9) * (LITM.middle - LITM.start);
    return LITM.middle + ((idx - 10) / 10) * (LITM.end - LITM.middle);
  }

  function hygieneTrace(strategy, opts) {
    const o = Object.assign({ base: 20000, log: 8000, turn: 1000, stub: 150, finding: 300, childSys: 2000, needAgain: true, price: DEFAULT_BASE }, opts || {});
    const p = PROVIDERS.anthropic;
    const reqs = [];
    // Context as a list of segments; track the previous request for prefix matching.
    let ctx = [{ key: 'base', tokens: o.base }];
    let prev = [{ key: 'base', tokens: o.base }]; // warm before request 1
    const extra = []; // side calls (child agent)
    const send = (label) => {
      const m = prefixMatch(prev, ctx);
      const u = { uncached: 0, read: m.hit, writes: [{ tokens: m.miss, x: p.write5m }] };
      reqs.push({ label, total: m.total, hit: m.hit, miss: m.miss, cost: calcCost(u, { base: o.price, readX: p.read }) });
      prev = ctx.slice();
    };
    const add = (key, tokens) => {
      ctx = ctx.concat([{ key, tokens }]);
    };
    let visibility = '';
    add('t1', o.turn);
    send('Turn 1');
    if (strategy === 'raw') add('log', o.log);
    else if (strategy === 'stub') add('stub', o.stub);
    else if (strategy === 'mask') add('log', o.log);
    else if (strategy === 'subagent') {
      const childTotal = o.childSys + o.turn + o.log;
      const cu = { uncached: childTotal, read: 0, writes: [] };
      extra.push({ label: 'Child agent', total: childTotal, hit: 0, miss: childTotal, cost: calcCost(cu, { base: o.price, readX: p.read }) });
      add('finding', o.finding);
    } else throw new Error('unknown strategy ' + strategy);
    for (let t = 2; t <= 6; t++) {
      if (strategy === 'mask' && t === 4) {
        ctx = ctx.map((s) => (s.key === 'log' ? { key: 'log-masked', tokens: o.stub } : s));
      }
      add('t' + t, o.turn);
      send('Turn ' + t);
    }
    let retrieval = false;
    if (o.needAgain && (strategy === 'stub' || strategy === 'mask')) {
      add('read_file', o.log);
      send(strategy === 'stub' ? 'read_file turn' : 'Re-run tool');
      retrieval = true;
    }
    if (strategy === 'raw') visibility = 'Visible verbatim, wherever it landed';
    else if (strategy === 'stub') visibility = o.needAgain ? 'Pointer only; read_file turn needed' : 'Pointer only (never needed)';
    else if (strategy === 'mask') visibility = o.needAgain ? 'Cleared at turn 4; tool re-run needed' : 'Cleared at turn 4';
    else visibility = 'Child read it; finding is in context';
    const all = reqs.concat(extra);
    const cost = all.reduce((a, r) => a + r.cost, 0);
    const inTok = reqs.reduce((a, r) => a + r.total, 0);
    const hitTok = reqs.reduce((a, r) => a + r.hit, 0);
    const peak = Math.max(...reqs.map((r) => r.total));
    return { strategy, requests: reqs, extra, cost, hitRate: hitTok / inTok, peak, visibility, retrieval, ctx };
  }

  // ---------------------------------------------------------------------------
  // Compaction: two requests plus a local rewrite (Figures 5 and 6).
  // ---------------------------------------------------------------------------
  const COMPACT_DEFAULTS = {
    tools: 4000,
    system: 3000,
    history: 153000,
    instruction: 500,
    summary: 5000,
    tail: 15000,
    newMsg: 1000,
    window: 200000,
  };

  function compactionTrace(opts) {
    const o = Object.assign({}, COMPACT_DEFAULTS, { pinned: true, readX: 0.1, writeX: 1.25, forkWrites: true, base: DEFAULT_BASE, out: DEFAULT_OUT }, opts || {});
    const before = o.tools + o.system + o.history;
    // Beat 1: warm fork. Same tools/system/history + a summarize instruction.
    const b1Read = before;
    const b1Write = o.forkWrites ? o.instruction : 0;
    const b1Uncached = o.forkWrites ? 0 : o.instruction;
    const beat1 = {
      input: before + o.instruction,
      read: b1Read,
      write: b1Write,
      uncached: b1Uncached,
      output: o.summary,
    };
    beat1.cost = calcCost({ uncached: b1Uncached, read: b1Read, writes: [{ tokens: b1Write, x: o.writeX }], output: o.summary }, { base: o.base, out: o.out, readX: o.readX });
    // Local rewrite: history -> summary + verbatim tail.
    const compacted = o.history - o.tail;
    const rewrite = { removed: compacted, added: o.summary, kept: o.tail };
    // Beat 2: next turn on the new, shorter prefix.
    const b2Input = o.tools + o.system + o.summary + o.tail + o.newMsg;
    const b2Read = o.pinned ? o.tools + o.system : 0;
    const b2Write = b2Input - b2Read;
    const beat2 = { input: b2Input, read: b2Read, write: b2Write, uncached: 0, output: 0 };
    beat2.cost = calcCost({ read: b2Read, writes: [{ tokens: b2Write, x: o.writeX }] }, { base: o.base, out: o.out, readX: o.readX });
    // Server-side KV that no future request will match (evicted at TTL; not billed).
    const orphaned = o.history + o.instruction;
    // Counterfactual: next turn without compacting.
    const noCompact = calcCost({ read: before, writes: [{ tokens: o.newMsg, x: o.writeX }] }, { base: o.base, readX: o.readX });
    return {
      before,
      beat1,
      rewrite,
      beat2,
      orphaned,
      total: beat1.cost + beat2.cost,
      beat2HitRate: b2Read / b2Input,
      noCompactNextTurn: noCompact,
      usage1: {
        input_tokens: b1Uncached,
        cache_creation_input_tokens: b1Write,
        cache_read_input_tokens: b1Read,
        output_tokens: o.summary,
      },
      usage2: {
        input_tokens: 0,
        cache_creation_input_tokens: b2Write,
        cache_read_input_tokens: b2Read,
        output_tokens: 0,
      },
    };
  }

  /** Harness profiles: documented defaults mapped onto compactionTrace. Modeled, not measured. */
  const HARNESS_PROFILES = {
    claude: { label: 'Claude Code', readX: 0.1, writeX: 1.25, pinned: true, forkWrites: true, tail: 10000, note: 'summary + 5 recent files reloaded' },
    codex: { label: 'Codex CLI', readX: 0.05, writeX: 1.25, pinned: true, forkWrites: true, tail: 15000, note: 'compact call modeled as a warm fork' },
    pi: { label: 'pi v1.10', readX: 0.1, writeX: 1.25, pinned: false, forkWrites: false, tail: 20000, system: 1000, history: 155000, note: 'summary call writes no cache; keepRecentTokens 20k' },
    opencode2: { label: 'OpenCode v2.5.1', readX: 0.1, writeX: 1.25, pinned: true, forkWrites: true, tail: 15000, note: 'background summary starts 60k early' },
    opencode1: { label: 'OpenCode v1.2.15', readX: 0.1, writeX: 1.25, pinned: true, forkWrites: true, tail: 15000, prune: { rewrite: 83000 }, note: 'an earlier prune() re-renders 83k tokens behind the first placeholder' },
  };

  /**
   * prune() is a local edit, not an API request. Its cost shows up on the next
   * turn: the tokens behind the first placeholder are written (writeX) instead
   * of read (readX). Penalty = that turn's cost minus the same turn fully cached.
   */
  function prunePenalty(rewriteTokens, h, base) {
    const price = { base: base || DEFAULT_BASE, readX: h.readX };
    return calcCost({ writes: [{ tokens: rewriteTokens, x: h.writeX }] }, price) - calcCost({ read: rewriteTokens }, price);
  }

  function harnessCompare(base) {
    const out = {};
    for (const [id, h] of Object.entries(HARNESS_PROFILES)) {
      const t = compactionTrace(Object.assign({ base: base || DEFAULT_BASE }, h));
      const extra = h.prune ? prunePenalty(h.prune.rewrite, h, base) : 0;
      out[id] = { label: h.label, note: h.note, beat1: t.beat1.cost, beat2: t.beat2.cost, prune: extra, total: t.total + extra, beat2HitRate: t.beat2HitRate };
    }
    return out;
  }

  /**
   * pi's cut guard. entries: [{ id, type, tokens, callId? }], type in
   * user | assistant | tool_call | tool_result | compaction.
   * No kept tool_result may lose its tool_call. Results are matched to calls
   * by callId, so parallel calls [call1, call2, res1, res2] work too; the cut
   * snaps back to the earliest call any kept result needs. A result without a
   * callId falls back to "never start the tail on a tool_result".
   */
  function piCutGuard(entries, requestedIndex) {
    let i = Math.max(0, Math.min(entries.length - 1, requestedIndex));
    const requested = i;
    const callAt = new Map();
    entries.forEach((e, k) => {
      if (e.type === 'tool_call' && e.callId != null) callAt.set(e.callId, k);
    });
    for (;;) {
      let j = i;
      for (let k = i; k < entries.length; k++) {
        const e = entries[k];
        const c = e.type === 'tool_result' && e.callId != null ? callAt.get(e.callId) : undefined;
        if (c !== undefined && c < j) j = c;
      }
      while (j > 0 && entries[j].type === 'tool_result' && (entries[j].callId == null || !callAt.has(entries[j].callId))) j--;
      if (j === i) break;
      i = j;
    }
    const kept = entries.slice(i).reduce((a, e) => a + e.tokens, 0);
    const summarized = entries.slice(0, i).reduce((a, e) => a + e.tokens, 0);
    return { requested, cut: i, firstKeptEntryId: entries[i].id, snapped: i !== requested, keptTokens: kept, summarizedTokens: summarized };
  }

  /** Default cut: walk back from the newest entry until keepRecentTokens is reached. */
  function piDefaultCut(entries, keepRecentTokens = 20000) {
    let acc = 0;
    let i = entries.length - 1;
    for (; i > 0; i--) {
      acc += entries[i].tokens;
      if (acc >= keepRecentTokens) break;
    }
    return piCutGuard(entries, i);
  }

  // ---------------------------------------------------------------------------
  // Engine toys (Chapter 7). Schematic, not measured.
  // ---------------------------------------------------------------------------
  function pagedUtil({ mode, lengths, blockTokens = 16, reserveBlocks = 20 }) {
    const used = lengths.reduce((a, b) => a + b, 0);
    const blocks = mode === 'paged' ? lengths.map((l) => Math.ceil(l / blockTokens)) : lengths.map(() => reserveBlocks);
    const allocated = blocks.reduce((a, b) => a + b, 0) * blockTokens;
    return { used, allocated, util: used / allocated, blocks };
  }

  function radixSavings({ agents, trunk = 4000, branch = 2000 }) {
    const naive = agents * (trunk + branch);
    const shared = trunk + agents * branch;
    return { naive, shared, saved: naive - shared };
  }

  /**
   * Schematic attention shares for Figure 7a. Returns { sink, shares } where
   * sink is the separate kept-sink column (0 if none) and sink + sum(shares) = 1.
   */
  function sinkShares({ cols, overflow, sinks, stream = 0 }) {
    const noise = (i) => {
      const v = Math.sin(i * 12.9898 + 4.1) * 43758.5453;
      return v - Math.floor(v);
    };
    const norm = (raw, total) => {
      const s = raw.reduce((a, b) => a + b, 0);
      return raw.map((v) => (v / s) * total);
    };
    const SINK = 0.45;
    if (overflow && !sinks) {
      return { sink: 0, shares: norm(Array.from({ length: cols }, (_, i) => (i === 0 ? 3.2 : 0.4 + 1.6 * noise(i + stream / 256))), 1) };
    }
    if (overflow && sinks) {
      return { sink: SINK, shares: norm(Array.from({ length: cols }, (_, i) => 0.8 + 0.4 * noise(i)), 1 - SINK) };
    }
    // Window not full: slot 0 is the sink itself.
    if (cols <= 1) return { sink: 0, shares: [1] };
    return { sink: 0, shares: [SINK].concat(norm(Array.from({ length: cols - 1 }, (_, i) => 0.8 + 0.4 * noise(i + 1)), 1 - SINK)) };
  }

  function sinkState({ stream, window = 2048, sinks }) {
    const overflow = stream > window;
    const evictedInitial = overflow && !sinks;
    return { overflow, evictedInitial, kept: Math.min(stream, window) + (sinks && overflow ? 4 : 0), stable: !evictedInitial };
  }

  const api = {
    DEFAULT_BASE,
    DEFAULT_OUT,
    PROVIDERS,
    STRATEGIES,
    GAP_STOPS,
    LITM,
    COMPACT_DEFAULTS,
    HARNESS_PROFILES,
    calcCost,
    sumWrites,
    pretokenize,
    trainBPE,
    buildTokenizer,
    tokenize,
    attentionPairs,
    kvBytes,
    formatBytes,
    prefixMatch,
    usageFor,
    simulateSession,
    compareStrategies,
    explainWinner,
    fmtGap,
    litmRecall,
    hygieneTrace,
    compactionTrace,
    harnessCompare,
    prunePenalty,
    piCutGuard,
    piDefaultCut,
    pagedUtil,
    radixSavings,
    sinkState,
    sinkShares,
  };
  globalThis.CacheModel = api;
})();
