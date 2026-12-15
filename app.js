// UI for the explorable. All numbers come from model.js (globalThis.CacheModel).
(function () {
  'use strict';
  const D = globalThis.ExplorableData;
  const M = globalThis.CacheModel;

  // ---------- helpers ----------
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const kTok = (n) => (n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'k' : String(n));
  const usd = (n) => '$' + n.toFixed(n < 0.01 ? 4 : 3);
  const pct = (x) => Math.round(x * 100) + '%';
  const cv = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const ICON_EXT = '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4"/></svg>';
  const ICON_FRACTURE = '<svg class="fracture" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M13 3L7 13h5l-1 8 6-11h-5z"/></svg>';

  /** Wire a group of toggle buttons. mode: 'pressed' (default), 'tab' (aria-selected + roving tabindex), or 'step' (aria-current="step"). */
  function toggles(root, attr, onChange, mode) {
    const btns = $$('[data-' + attr + ']', root);
    const ariaAttr = mode === 'tab' ? 'aria-selected' : 'aria-pressed';
    const set = (val) => {
      btns.forEach((b) => {
        const on = b.dataset[attr] === val;
        if (mode === 'step') {
          if (on) b.setAttribute('aria-current', 'step');
          else b.removeAttribute('aria-current');
        } else {
          b.setAttribute(ariaAttr, String(on));
          if (mode === 'tab') b.tabIndex = on ? 0 : -1;
        }
      });
      onChange(val);
    };
    if (mode === 'tab') btns.forEach((b) => (b.tabIndex = b.getAttribute('aria-selected') === 'true' ? 0 : -1));
    btns.forEach((b, i) => {
      b.addEventListener('click', () => set(b.dataset[attr]));
      if (mode === 'tab' || mode === 'step') {
        b.addEventListener('keydown', (e) => {
          let j = -1;
          if (e.key === 'ArrowRight') j = mode === 'step' ? Math.min(btns.length - 1, i + 1) : (i + 1) % btns.length;
          else if (e.key === 'ArrowLeft') j = mode === 'step' ? Math.max(0, i - 1) : (i - 1 + btns.length) % btns.length;
          else if (e.key === 'Home') j = 0;
          else if (e.key === 'End') j = btns.length - 1;
          if (j >= 0) {
            e.preventDefault();
            const isCurrent = mode === 'step' ? btns[j].getAttribute('aria-current') === 'step' : btns[j].getAttribute(ariaAttr) === 'true';
            if (j !== i) btns[j].focus();
            if (j !== i || !isCurrent) set(btns[j].dataset[attr]);
          }
        });
      }
    });
    return set;
  }

  const statsHTML = (items) => items.map(([dt, dd, cls]) => `<div><dt>${dt}</dt><dd${cls ? ` class="${cls}"` : ''}>${dd}</dd></div>`).join('');

  function svgEl(tag, attrs, text) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (text != null) el.textContent = text;
    return el;
  }

  /** Keep SVG labels legible when a wide viewBox is shown on a narrow screen. */
  function scaleText(svg, vbW, max) {
    const w = svg.getBoundingClientRect().width || vbW;
    const k = Math.min(max || 1.6, Math.max(1, vbW / w / 1.15));
    if (k > 1) svg.querySelectorAll('text').forEach((t) => t.setAttribute('font-size', (parseFloat(t.getAttribute('font-size')) * k).toFixed(1)));
    return k;
  }
  const narrow = (svg) => (svg.getBoundingClientRect().width || 999) < 520;

  // ---------- navigation, progress, popovers ----------
  function initNav() {
    const toc = $('.toc');
    const toggle = $('.toc-toggle');
    const links = $$('.toc-list a');
    toggle.addEventListener('click', () => {
      const open = !toc.classList.contains('open');
      toc.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
    });
    const close = () => {
      toc.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
    };
    links.forEach((a) => a.addEventListener('click', close));
    document.addEventListener('click', (e) => {
      if (!toc.contains(e.target)) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && toc.classList.contains('open')) {
        close();
        toggle.focus();
      }
    });
    const bar = $('#progress-bar');
    const sections = $$('.chapter');
    const onScroll = () => {
      const h = document.documentElement.scrollHeight - innerHeight;
      bar.style.width = (h > 0 ? Math.min(100, (scrollY / h) * 100) : 0) + '%';
      let active = null;
      if (sections.length) {
        if (h > 0 && scrollY >= h - 4) active = sections[sections.length - 1].id;
        else {
          const line = innerHeight * 0.4;
          for (const s of sections) {
            if (s.getBoundingClientRect().top <= line) active = s.id;
            else break;
          }
        }
      }
      links.forEach((a) => {
        if (active && a.getAttribute('href') === '#' + active) a.setAttribute('aria-current', 'true');
        else a.removeAttribute('aria-current');
      });
    };
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll, { passive: true });
    onScroll();
  }

  function initTerms() {
    const pop = $('#popover');
    const byTerm = new Map(D.TERMS.map((t) => [t.term, t]));
    let owner = null;
    // restore: return focus to the term button that opened the popover
    const hide = (restore) => {
      if (pop.hidden) return;
      const o = owner;
      pop.hidden = true;
      if (o) o.setAttribute('aria-expanded', 'false');
      owner = null;
      if (restore && o) o.focus();
    };
    $$('.term').forEach((btn) => {
      const t = byTerm.get(btn.dataset.term);
      if (!t) return;
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-controls', 'popover');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (owner === btn) return hide(true);
        if (owner) owner.setAttribute('aria-expanded', 'false');
        owner = btn;
        btn.setAttribute('aria-expanded', 'true');
        $('#pop-term').textContent = t.term;
        $('#pop-def').textContent = t.def;
        const link = $('#pop-link');
        link.href = '#term-' + slug(t.term);
        link.dataset.term = t.term;
        pop.hidden = false;
        const r = btn.getBoundingClientRect();
        const w = Math.min(320, innerWidth - 32);
        pop.style.maxWidth = w + 'px';
        const left = Math.max(16, Math.min(r.left + scrollX, scrollX + innerWidth - w - 16));
        pop.style.left = left + 'px';
        const ph = pop.offsetHeight || 160;
        const below = r.bottom + 8 + ph <= innerHeight - 12;
        const above = r.top - 8 - ph >= 64;
        let top = below ? r.bottom + scrollY + 8 : above ? r.top + scrollY - ph - 8 : scrollY + Math.max(64, innerHeight - ph - 16);
        top = Math.max(scrollY + 64, Math.min(top, scrollY + innerHeight - ph - 12));
        pop.style.top = top + 'px';
        // Move focus into the dialog; Tab then reaches the glossary link.
        $('#pop-close').focus({ preventScroll: true });
      });
    });
    $('#pop-close').addEventListener('click', () => hide(true));
    $('#pop-link').addEventListener('click', (e) => {
      const term = e.currentTarget.dataset.term;
      hide(false);
      showTerm(term);
    });
    // Tabbing past the last control returns to the term, then closes.
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.shiftKey && document.activeElement === $('#pop-link')) {
        e.preventDefault();
        hide(true);
      } else if (e.key === 'Tab' && e.shiftKey && document.activeElement === $('#pop-close')) {
        e.preventDefault();
        hide(true);
      }
    });
    document.addEventListener('click', (e) => {
      if (!pop.hidden && !pop.contains(e.target)) hide(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !pop.hidden) hide(true);
    });
  }

  // ---------- hero strip ----------
  const FIG2_BASE = [
    { id: 'tools', name: 'tools[]', key: 'tools-v1', tokens: 3000, text: 'read_file, edit_file, run_tests, grep' },
    { id: 'system', name: 'system', key: 'sys-v1', tokens: 2000, text: 'You are a coding agent. Follow AGENTS.md.' },
    { id: 'm1', name: 'msg 1 · user', key: 'm1', tokens: 6000, text: 'Fix the flaky auth test' },
    { id: 'm2', name: 'msg 2 · assistant', key: 'm2', tokens: 9000, text: 'read_file auth.test.ts (412 lines)' },
    { id: 'm3', name: 'msg 3 · tool', key: 'm3', tokens: 7000, text: 'run_tests: 3 failures' },
  ];
  const MSG4 = { id: 'm4', name: 'msg 4 · user', key: 'm4', tokens: 3000, text: 'Use a fake clock instead', added: true };

  function drawHero() {
    const svg = $('#hero-strip');
    svg.innerHTML = '';
    const parts = FIG2_BASE.concat([MSG4]);
    const total = parts.reduce((a, b) => a + b.tokens, 0);
    // viewBox matches the rendered width, so text stays at its real size on phones
    const W = Math.max(300, Math.min(1000, Math.round(svg.getBoundingClientRect().width) || 1000));
    svg.setAttribute('viewBox', `0 0 ${W} 120`);
    const small = W < 600;
    const gap = 4;
    const usable = W - gap * (parts.length - 1);
    let x = 0;
    parts.forEach((p, i) => {
      const w = (p.tokens / total) * usable;
      const cached = i < FIG2_BASE.length;
      svg.appendChild(svgEl('rect', { x, y: 30, width: w, height: 56, rx: 6, fill: cached ? 'var(--amber)' : 'var(--slate)' }));
      // KV block ticks
      for (let t = 1; t < Math.round(p.tokens / 1000); t++) {
        const tx = x + (w * t) / Math.round(p.tokens / 1000);
        svg.appendChild(svgEl('line', { x1: tx, x2: tx, y1: 30, y2: 86, stroke: 'var(--paper)', 'stroke-opacity': 0.35, 'stroke-width': 1 }));
      }
      const label = p.id === 'tools' ? 'tools' : p.id === 'system' ? 'system' : p.id === 'm4' ? 'new' : p.name.split(' ·')[0];
      const fs = small ? 12 : 15;
      if (w > label.length * fs * 0.58 + 6) svg.appendChild(svgEl('text', { x: x + w / 2, y: 63, 'text-anchor': 'middle', 'font-size': fs, 'font-weight': 500, fill: cached ? 'var(--on-amber)' : 'var(--on-slate)', 'font-family': 'var(--sans)' }, label));
      svg.appendChild(svgEl('text', { x: x + w / 2, y: 108, 'text-anchor': 'middle', 'font-size': small ? 11 : 13, fill: 'var(--walnut)', 'font-family': 'var(--mono)' }, kTok(p.tokens)));
      x += w + gap;
    });
    const cachedW = (27000 / total) * usable + gap * 4;
    svg.appendChild(svgEl('path', { d: `M0 20 V14 H${cachedW} V20`, fill: 'none', stroke: 'var(--amber-ink)', 'stroke-width': 1.5 }));
    svg.appendChild(svgEl('text', { x: 0, y: 9, 'font-size': small ? 12 : 13, fill: 'var(--amber-ink)', 'font-family': 'var(--sans)' }, small ? 'read from cache at 0.1×: 27,000 tokens' : 'read from cache at 0.1× price: 27,000 tokens'));
  }

  // ---------- Figure 1: tokenizer + attention ----------
  let redrawFig1 = () => {};
  function initFig1() {
    const tk = M.buildTokenizer(M.trainBPE(D.CORPUS, 600));
    const KV = { small: { layers: 32, kvHeads: 8, headDim: 128, bytes: 2, label: '8B-class' }, large: { layers: 80, kvHeads: 8, headDim: 128, bytes: 2, label: '70B-class' } };
    const input = $('#tok-input');
    const chipsEl = $('#tok-chips');
    const canvas = $('#attn-canvas');
    const side = $('#attn-side');
    const fig = $('#fig1');
    const st = { model: 'small', toks: [], q: 0 };
    const MAXN = 40;
    const ARC_H = 64;

    // '' = a token holding part of a multi-byte character (completed by a later token)
    const showTok = (t) => (t === '' ? '░' : t.replace(/\n/g, '↵').replace(/ /g, '·').replace(/\t/g, '→'));

    function render() {
      st.toks = M.tokenize(input.value, tk);
      const n = st.toks.length;
      if (st.q >= Math.min(n, MAXN)) st.q = Math.max(0, Math.min(n, MAXN) - 1);
      const tints = ['var(--amber-soft)', 'var(--pine-soft)', 'var(--slate-soft)', 'var(--terra-soft)'];
      const shown = st.toks.slice(0, 400);
      chipsEl.innerHTML = shown.map((t, i) => `<span class="chip" data-i="${i}" style="--c:${tints[i % 4]}" title="token ${i}, id ${t.id}"><span class="t">${esc(showTok(t.text))}</span><span class="id">${t.id}</span></span>`).join('') + (n > 400 ? `<span class="chip"><span class="t">+${n - 400} more</span></span>` : '');
      const chars = input.value.length;
      const kv = KV[st.model];
      $('#tok-stats').innerHTML = statsHTML([
        ['Tokens', fmt(n)],
        ['Characters', fmt(chars)],
        ['Characters per token', n ? (chars / n).toFixed(2) : '–'],
        ['Attention pairs, n(n+1)/2', fmt(M.attentionPairs(n))],
        ['KV cache for this text', M.formatBytes(M.kvBytes(kv, n))],
      ]);
      draw();
    }

    function geom() {
      const n = Math.min(st.toks.length, MAXN);
      const W = canvas.clientWidth || 600;
      const cell = Math.max(4, Math.min(22, (W - 8) / Math.max(n, 1)));
      return { n, W, cell, H: ARC_H + cell * n + 6, x0: (W - cell * n) / 2 };
    }

    function draw() {
      const g = geom();
      const dpr = devicePixelRatio || 1;
      canvas.width = Math.round(g.W * dpr);
      canvas.height = Math.round(g.H * dpr);
      canvas.style.height = g.H + 'px';
      const c = canvas.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, g.W, g.H);
      const q = st.q;
      // Dedicated tokens: every allowed cell is >= 3:1 against a blocked cell in both themes.
      const colAmber = cv('--attn-row');
      const colAmberSoft = cv('--attn-col');
      const colSlate = cv('--attn-on');
      const colEmpty = cv('--attn-off');
      const colInk = cv('--attn-q');
      // arcs: query q attends to every j <= q
      c.lineWidth = 1.2;
      for (let j = 0; j <= q && j < g.n; j++) {
        const xq = g.x0 + (q + 0.5) * g.cell;
        const xj = g.x0 + (j + 0.5) * g.cell;
        const h = Math.min(ARC_H - 8, 10 + Math.abs(xq - xj) * 0.35);
        c.strokeStyle = j === q ? colInk : colAmber;
        c.globalAlpha = j === q ? 1 : 0.75;
        c.beginPath();
        if (j === q) c.arc(xq, ARC_H - 6, 4, Math.PI, 0);
        else {
          c.moveTo(xq, ARC_H - 4);
          c.bezierCurveTo(xq, ARC_H - 4 - h, xj, ARC_H - 4 - h, xj, ARC_H - 4);
        }
        c.stroke();
      }
      c.globalAlpha = 1;
      // matrix: rows = queries i, columns = keys j
      for (let i = 0; i < g.n; i++) {
        for (let j = 0; j < g.n; j++) {
          let fill;
          if (j > i) fill = colEmpty;
          else if (i === q) fill = j === q ? colInk : colAmber;
          else if (j === q && i > q) fill = colAmberSoft;
          else fill = colSlate;
          c.fillStyle = fill;
          const pad = g.cell > 8 ? 1 : 0.5;
          c.fillRect(g.x0 + j * g.cell + pad, ARC_H + i * g.cell + pad, g.cell - pad * 2, g.cell - pad * 2);
        }
      }
      // highlight chips
      $$('.chip', chipsEl).forEach((el) => {
        const i = +el.dataset.i;
        el.classList.toggle('q', i === q);
        el.classList.toggle('on', i < q);
        el.classList.toggle('dim', i >= g.n);
      });
      const n = st.toks.length;
      const kv = KV[st.model];
      const tok = st.toks[q];
      side.innerHTML = n
        ? `<p>Query token <strong>t<sub>${q}</sub></strong> = <code>${esc(showTok(tok.text))}</code> (id ${tok.id})</p>
           <p><span class="big">${q + 1}</span><br>keys it attends to: t<sub>0</sub>…t<sub>${q}</sub>. Its row in the matrix; amber arcs above.</p>
           <p>Later queries will read its <var>K</var>, <var>V</var> too (the brown column below it). That is why they are cached.</p>
           <p>${kv.label}: <strong>${M.formatBytes(M.kvBytes(kv, 1))}</strong> of KV per token, <strong>${M.formatBytes(M.kvBytes(kv, 32768))}</strong> at 32K tokens, <strong>${M.formatBytes(M.kvBytes(kv, 131072))}</strong> at 128K.</p>
           ${n > MAXN ? `<p>Matrix shows the first ${MAXN} of ${fmt(n)} tokens.</p>` : ''}`
        : '<p>Type something to see its tokens.</p>';
    }

    const setQ = (q) => {
      const n = Math.min(st.toks.length, MAXN);
      st.q = Math.max(0, Math.min(n - 1, q));
      draw();
    };
    const fromPointer = (e) => {
      const g = geom();
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      if (y > ARC_H) setQ(Math.floor((y - ARC_H) / g.cell));
      else setQ(Math.floor((x - g.x0) / g.cell));
    };
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') fromPointer(e);
    });
    canvas.addEventListener('pointerdown', fromPointer);
    canvas.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        setQ(st.q + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        setQ(st.q - 1);
      }
    });
    chipsEl.addEventListener('pointerover', (e) => {
      const chip = e.target.closest('.chip');
      if (chip && chip.dataset.i != null && +chip.dataset.i < MAXN) setQ(+chip.dataset.i);
    });
    chipsEl.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (chip && chip.dataset.i != null && +chip.dataset.i < MAXN) setQ(+chip.dataset.i);
    });
    toggles(fig, 'preset', (v) => {
      input.value = D.PRESETS[v].text;
      st.q = 12;
      render();
    });
    toggles(fig, 'kvmodel', (v) => {
      st.model = v;
      render();
    });
    input.addEventListener('input', () => {
      $$('[data-preset]', fig).forEach((b) => b.setAttribute('aria-pressed', 'false'));
      render();
    });
    input.value = D.PRESETS.english.text;
    st.q = 12;
    render();
    new ResizeObserver(() => draw()).observe(canvas.parentElement);
    redrawFig1 = draw;
  }

  // ---------- Figure 2: wire + KV inspector ----------
  function initFig2() {
    const fig = $('#fig2');
    const st = { scn: 'append', prov: 'anthropic' };
    const SCN = {
      append: {
        desc: 'Turn 4 is appended at the end. Everything before it is byte-identical to turn 3, so the whole old prefix is read back from cache.',
        build: () => FIG2_BASE.concat([MSG4]),
      },
      timestamp: {
        desc: 'The harness puts the current time in the system prompt. Tools still match, but from the system block onward every token has a new history, so every K, V after it is recomputed.',
        build: () => FIG2_BASE.map((b) => (b.id === 'system' ? Object.assign({}, b, { key: 'sys-ts', tokens: 2012, text: 'You are a coding agent. Follow AGENTS.md. <mark>Now: 12:01:42</mark>', changed: true }) : b)).concat([MSG4]),
      },
      hotadd: {
        desc: 'An MCP server connects mid-session and adds a tool schema. tools[] renders first, so the very first block differs: nothing matches, from slot 0.',
        build: () => FIG2_BASE.map((b) => (b.id === 'tools' ? Object.assign({}, b, { key: 'tools-v2', tokens: 4200, text: 'read_file, edit_file, run_tests, grep, <mark>jira_search</mark>', changed: true }) : b)).concat([MSG4]),
      },
      defer: {
        desc: 'The tool list stays frozen. The model finds the new tool through tool search; with defer_loading its schema arrives at the tail. The prefix survives.',
        build: () => FIG2_BASE.concat([MSG4, { id: 'ref', name: 'tool_search result', key: 'ref', tokens: 1200, text: 'jira_search schema (deferred)', added: true }]),
      },
    };
    const OPTS = { anthropic: { minTokens: 512 }, openai: { minTokens: 1024 }, gemini4: { minTokens: 4096, tailAtBase: 2050 } };
    const HIT_KEYS = ['cache_read_input_tokens', 'cached_tokens', 'cachedContentTokenCount'];
    const MISS_KEYS = ['cache_creation_input_tokens', 'cache_write_tokens'];

    function jsonHTML(obj) {
      let s = esc(JSON.stringify(obj, null, 2));
      HIT_KEYS.forEach((k) => (s = s.replace(new RegExp(`(&quot;${k}&quot;: )(\\d+)`), '$1<span class="hit">$2</span>')));
      MISS_KEYS.forEach((k) => (s = s.replace(new RegExp(`(&quot;${k}&quot;: )(\\d+)`), '$1<span class="miss">$2</span>')));
      return s.replace(/&quot;/g, '"');
    }

    function render() {
      const next = SCN[st.scn].build();
      const m = M.prefixMatch(FIG2_BASE, next, OPTS[st.prov]);
      const u = M.usageFor(st.prov, m, 450);
      const uncachedCost = M.calcCost({ uncached: m.total, output: 450 }, {});
      const baseDesc = SCN[st.scn].desc;
      const belowMin = st.scn === 'timestamp' && st.prov === 'gemini4' && m.hit === 0;
      $('#scn-desc').textContent = belowMin
        ? baseDesc + ' On Gemini 4, the matching 3k tools[] prefix is also recomputed because it falls below the 4,096-token implicit-cache minimum.'
        : baseDesc;
      $('#wire').innerHTML = next
        .map((b, i) => {
          const s = m.blocks[i].status;
          const cls = s === 'hit' ? 'hit' : s === 'partial' ? 'partial' : s === 'unbilled-match' ? 'base' : b.added ? 'new' : 'miss';
          const nb = Math.max(1, Math.round(b.tokens / 1000));
          const label = cls === 'hit' ? 'reused' : cls === 'partial' ? 'partly reused' : cls === 'base' ? 'matched, billed at base' : cls === 'new' ? 'new, computed' : 'invalidated, recomputed';
          return `<li class="${b.changed ? 'changed' : ''} ${b.added ? 'added' : ''}">
            ${i === m.firstMiss && b.changed ? ICON_FRACTURE : ''}
            <div><div class="w-name">${esc(b.name)}</div><div class="w-text">${b.text}</div></div>
            <div class="w-kv"><div class="kvblocks ${cls}" role="img" aria-label="${label}, ${fmt(b.tokens)} tokens">${'<i></i>'.repeat(nb)}</div><span class="w-tok">${kTok(b.tokens)}</span></div>
          </li>`;
        })
        .join('');
      $('#usage-title').textContent = st.prov === 'gemini4' ? 'response.usageMetadata' : 'response.usage';
      $('#usage-json').innerHTML = jsonHTML(st.prov === 'gemini4' ? u.usage.usageMetadata : u.usage);
      $('#usage-stats').innerHTML = statsHTML([
        ['Token hit rate', pct(u.hitRate), u.hitRate > 0.5 ? 'good' : 'bad'],
        ['Cost this turn', usd(u.cost)],
        ['Same turn uncached', usd(uncachedCost)],
        ['Difference', (u.cost <= uncachedCost ? '−' : '+') + usd(Math.abs(uncachedCost - u.cost)), u.cost <= uncachedCost ? 'good' : 'bad'],
      ]);
    }
    toggles(fig, 'scn', (v) => {
      st.scn = v;
      render();
    });
    toggles(fig, 'prov', (v) => {
      st.prov = v;
      render();
    });    render();
  }

  // ---------- Figure 3: TTL economics ----------
  function initFig3() {
    const fig = $('#fig3');
    const st = { provider: 'anthropic' };
    const sP = $('#s-prefix');
    const sT = $('#s-turns');
    const sG = $('#s-gap');
    const sB = $('#s-base');

    function render() {
      const base = Math.min(100, Math.max(0.1, parseFloat(sB.value) || M.DEFAULT_BASE));
      const gapMin = M.GAP_STOPS[Math.max(0, Math.min(M.GAP_STOPS.length - 1, +sG.value))];
      const opts = { provider: st.provider, prefix: +sP.value, turns: +sT.value, gapMin, base };
      $('#o-prefix').textContent = fmt(opts.prefix) + ' tok';
      $('#o-turns').textContent = opts.turns;
      $('#o-gap').textContent = M.fmtGap(gapMin);
      sG.setAttribute('aria-valuetext', M.fmtGap(gapMin));
      const cmp = M.compareStrategies(opts);
      const ex = M.explainWinner(opts, cmp);
      const winIds = new Set(ex.winners);
      const none = cmp.results.find((r) => r.id === 'none');
      const worse = cmp.results.filter((r) => r.id !== 'none' && r.totalCost > none.totalCost + 1e-9);
      let txt = `<strong>${esc(ex.text)}</strong>`;
      if (!ex.tied) {
        const edge = cmp.runnerUp.totalCost - cmp.winner.totalCost;
        txt += ex.pct > 0 ? ` It costs ${ex.pct}% less than ${esc(cmp.runnerUp.label)}.` : ` It edges out ${esc(cmp.runnerUp.label)} by ${edge < 0.0001 ? 'under $0.0001' : usd(edge)}.`;
      }
      if (worse.length) txt += ` ${worse.map((w) => `${esc(w.label)} costs ${Math.round((w.totalCost / none.totalCost - 1) * 100)}% more than not caching at all`).join('; ')}.`;
      $('#ttl-callout').innerHTML = txt;
      drawChart(cmp, opts, winIds);
      $('#cost-table').innerHTML =
        '<thead><tr><th>Strategy</th><th class="n">Input cost</th><th class="n">vs uncached</th></tr></thead><tbody>' +
        cmp.results
          .map((r) => {
            const d = r.totalCost / none.totalCost - 1;
            const rel = r.id === 'none' ? '–' : Math.abs(d) < 1e-9 ? '0%' : (d > 0 ? '+' : '−') + Math.abs(Math.round(d * 100)) + '%';
            return `<tr class="${winIds.has(r.id) ? 'win' : ''}"><td>${esc(r.label)}</td><td class="n">${usd(r.totalCost)}</td><td class="n ${d > 1e-9 && r.id !== 'none' ? 'worse' : ''}">${rel}</td></tr>`;
          })
          .join('') +
        '</tbody>';
      $('#ttl-timeline').innerHTML = cmp.results
        .map((r) => `<div class="tl-row"><span class="tl-name">${esc(r.label)}</span><span class="tl-cells">${r.rows.map((row) => `<i class="${row.state}" title="Turn ${row.k + 1}: ${row.state}, ${usd(row.cost)}">${row.k + 1}</i>`).join('')}</span></div>`)
        .join('');
    }

    function drawChart(cmp, opts, winIds) {
      const svg = $('#cost-chart');
      svg.innerHTML = '';
      const isNarrow = narrow(svg);
      const W = 640;
      const H = 300;
      const L = 56;
      const R = isNarrow ? 16 : 150;
      const T = 14;
      const B = isNarrow ? 50 : 34;
      const series = cmp.results.map((r) => {
        let acc = 0;
        return { r, pts: r.rows.map((row) => (acc += row.cost)) };
      });
      const maxY = Math.max(...series.map((s) => s.pts[s.pts.length - 1])) * 1.08 || 1;
      const n = opts.turns;
      const x = (i) => L + (n === 1 ? 0 : (i / (n - 1)) * (W - L - R));
      const y = (v) => T + (1 - v / maxY) * (H - T - B);
      const muted = 'var(--walnut)';
      for (let t = 0; t <= 4; t++) {
        const v = (maxY / 4) * t;
        svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--rule)', 'stroke-width': 1 }));
        svg.appendChild(svgEl('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: muted }, '$' + v.toFixed(v < 1 ? 2 : 1)));
      }
      const step = n > 10 ? 2 : 1;
      for (let i = 0; i < n; i += step) svg.appendChild(svgEl('text', { x: x(i), y: H - B + 18, 'text-anchor': 'middle', 'font-size': 11, fill: muted }, String(i + 1)));
      svg.appendChild(svgEl('text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle', 'font-size': 11.5, fill: 'var(--walnut)' }, 'Turn (cumulative input cost)'));
      const styles = ['6 4', '2 4', '10 3 2 3', '1 0'];
      const labels = [];
      series.forEach((s, si) => {
        const win = winIds.has(s.r.id);
        const color = win ? 'var(--pine)' : s.r.id === 'none' ? 'var(--slate)' : 'var(--walnut)';
        svg.appendChild(svgEl('polyline', { points: s.pts.map((v, i) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': win ? 2.75 : 1.6, 'stroke-dasharray': win ? '' : styles[si % styles.length], 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        const last = s.pts[s.pts.length - 1];
        svg.appendChild(svgEl('circle', { cx: x(n - 1), cy: y(last), r: win ? 4 : 3, fill: color }));
        labels.push({ y: y(last), text: `${s.r.label} ${usd(last)}`, color, win });
      });
      labels.sort((a, b) => a.y - b.y);
      for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 15) labels[i].y = labels[i - 1].y + 15;
      if (!isNarrow) labels.forEach((lb) => svg.appendChild(svgEl('text', { x: x(n - 1) + 10, y: lb.y + 4, 'font-size': 11.5, fill: lb.color, 'font-weight': lb.win ? 600 : 400 }, lb.text)));
      scaleText(svg, W);
    }

    toggles(fig, 'p3', (v) => {
      st.provider = v;
      render();
    });
    [sP, sT, sG, sB].forEach((el) => el.addEventListener('input', render));
    addEventListener('resize', render);
    render();
  }

  // ---------- Figure 4: lost in the middle + hygiene ----------
  function initFig4() {
    const fig = $('#fig4');
    const st = { hy: 'raw' };
    const sPos = $('#s-pos');
    const need = $('#need-again');
    const NAMES = { raw: 'Keep raw', stub: 'Stub at ingestion', mask: 'Mask at turn 4', subagent: 'Subagent' };
    // [fill, label, text color with >= 4.5:1 on that fill]
    const SEG = {
      base: ['var(--slate)', 'base 20k', 'var(--on-slate)'],
      log: ['var(--amber-ink)', 'CI log 8k', 'var(--on-amber-ink)'],
      stub: ['var(--pine)', 'ptr', 'var(--on-pine)'],
      'log-masked': ['var(--pine)', 'mask', 'var(--on-pine)'],
      finding: ['var(--pine)', 'finding', 'var(--on-pine)'],
      read_file: ['var(--amber)', 'read_file 8k', 'var(--on-amber)'],
    };

    function render() {
      const f = +sPos.value / 100;
      $('#o-pos').textContent = f < 0.2 ? 'start' : f > 0.8 ? 'end' : f > 0.35 && f < 0.65 ? 'middle' : Math.round(f * 100) + '%';
      const traces = ['raw', 'stub', 'mask', 'subagent'].map((s) => M.hygieneTrace(s, { needAgain: need.checked }));
      const cur = traces.find((t) => t.strategy === st.hy);
      // Where is the fact when the model needs it?
      let factF = null;
      let where = '';
      if (st.hy === 'raw' || st.hy === 'subagent') {
        factF = f;
        where = st.hy === 'raw' ? 'verbatim at the position you chose' : 'as a 300-token finding at the position you chose';
      } else if (cur.retrieval) {
        factF = 1;
        where = 'at the tail, after the retrieval turn';
      }
      const acc = factF == null ? null : M.litmRecall(factF);
      let gone = '';
      if (acc == null && st.hy === 'mask') {
        const t4 = cur.requests[3];
        gone = `Turns 2–3 include and bill the full ${fmt(8000)}-token log. At turn 4 it becomes a ${fmt(150)}-token placeholder for turns 4–6. That reclaims context, but the cached prefix breaks at the log’s slot: turn 4 reads only the first ${fmt(t4.hit)} tokens and writes the other ${fmt(t4.miss)} (placeholder, turns 2–3 and the new turn). The value itself is no longer visible.`;
      } else if (acc == null) {
        gone = 'The model never sees the value, and never pays for it either: only the 150-token pointer enters the context.';
      }
      $('#vis-status').innerHTML =
        `<strong>${esc(cur.visibility)}.</strong> ` +
        (acc == null ? gone : `The fact sits ${where}. Positional accuracy proxy: <strong>${acc.toFixed(1)}%</strong>${acc < M.LITM.closedBook ? ', below the 56.1% closed-book baseline' : ''}.`);
      drawCurve(f, factF);
      const tot = cur.ctx.reduce((a, s) => a + s.tokens, 0);
      $('#ctx-strip').innerHTML = cur.ctx
        .map((s) => {
          const [color, label, ink] = SEG[s.key] || ['var(--slate-soft)', '', 'var(--ink)'];
          const w = (s.tokens / tot) * 100;
          const bg = s.key.startsWith('t') ? 'var(--slate-soft)' : color;
          return `<span style="width:${w}%;background:${bg};color:${ink}" title="${esc(s.key)}: ${fmt(s.tokens)} tokens">${w > 9 ? esc(label) : ''}</span>`;
        })
        .join('');
      $('#ctx-strip').setAttribute('aria-label', `Context at the last request: ${fmt(tot)} tokens`);
      $('#hy-table').innerHTML =
        '<thead><tr><th>Strategy</th><th class="n">Cost</th><th class="n">Hit</th><th class="n">Peak</th></tr></thead><tbody>' +
        traces
          .map((t) => {
            const best = Math.min(...traces.map((x) => x.cost));
            return `<tr class="${t.strategy === st.hy ? 'sel' : ''} ${t.cost === best ? 'win' : ''}"><td>${NAMES[t.strategy]}</td><td class="n">${usd(t.cost)}</td><td class="n">${(t.hitRate * 100).toFixed(1)}%</td><td class="n">${kTok(t.peak)}</td></tr>`;
          })
          .join('') +
        '</tbody>';
    }

    function drawCurve(f, factF) {
      const svg = $('#litm-chart');
      svg.innerHTML = '';
      const W = 520;
      const H = 260;
      const L = 44;
      const R = 16;
      const T = 16;
      const B = 40;
      const x = (p) => L + p * (W - L - R);
      const y = (v) => T + (1 - (v - 45) / 35) * (H - T - B);
      [50, 60, 70, 80].forEach((v) => {
        svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--rule)' }));
        svg.appendChild(svgEl('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--walnut)' }, v + '%'));
      });
      [['Start', 0], ['Middle', 9 / 19], ['End', 1]].forEach(([t, p], i) => svg.appendChild(svgEl('text', { x: x(p), y: H - B + 18, 'text-anchor': i === 0 ? 'start' : i === 2 ? 'end' : 'middle', 'font-size': 11.5, fill: 'var(--walnut)' }, t)));
      svg.appendChild(svgEl('text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--walnut)' }, 'Position of the relevant document (1 to 20)'));
      // closed-book baseline
      svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: y(M.LITM.closedBook), y2: y(M.LITM.closedBook), stroke: 'var(--terra)', 'stroke-dasharray': '3 4', 'stroke-width': 1.2 }));
      svg.appendChild(svgEl('text', { x: W - R, y: y(M.LITM.closedBook) - 6, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--terra)' }, 'closed-book 56.1%'));
      // interpolated curve
      const pts = [];
      for (let i = 0; i <= 40; i++) pts.push(`${x(i / 40)},${y(M.litmRecall(i / 40))}`);
      svg.appendChild(svgEl('polyline', { points: pts.join(' '), fill: 'none', stroke: 'var(--walnut)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }));
      // measured points
      [[0, M.LITM.start], [9 / 19, M.LITM.middle], [1, M.LITM.end]].forEach(([p, v]) => {
        svg.appendChild(svgEl('circle', { cx: x(p), cy: y(v), r: 4.5, fill: 'var(--ink)' }));
        svg.appendChild(svgEl('text', { x: x(p) + (p === 1 ? -8 : 8), y: y(v) - 8, 'text-anchor': p === 1 ? 'end' : 'start', 'font-size': 11.5, fill: 'var(--ink)' }, v + '%'));
      });
      // drag handle: where the content landed
      svg.appendChild(svgEl('line', { x1: x(f), x2: x(f), y1: T, y2: H - B, stroke: 'var(--amber)', 'stroke-width': 1.2 }));
      if (factF != null) {
        svg.appendChild(svgEl('circle', { cx: x(factF), cy: y(M.litmRecall(factF)), r: 8, fill: 'var(--amber)', stroke: 'var(--surface)', 'stroke-width': 2 }));
      } else {
        svg.appendChild(svgEl('circle', { cx: x(f), cy: y(47.5), r: 7, fill: 'none', stroke: 'var(--walnut)', 'stroke-width': 1.5, 'stroke-dasharray': '2 2' }));
        svg.appendChild(svgEl('text', { x: x(f) + (f > 0.6 ? -12 : 12), y: y(47.5) + 4, 'text-anchor': f > 0.6 ? 'end' : 'start', 'font-size': 11, fill: 'var(--walnut)' }, 'not in context'));
      }
      scaleText(svg, W);
    }

    const svg = $('#litm-chart');
    let dragging = false;
    const setFromPointer = (e) => {
      const r = svg.getBoundingClientRect();
      const p = ((e.clientX - r.left) / r.width) * 520;
      sPos.value = Math.round(Math.max(0, Math.min(1, (p - 44) / (520 - 60))) * 100);
      render();
    };
    svg.addEventListener('pointerdown', (e) => {
      dragging = true;
      svg.setPointerCapture(e.pointerId);
      setFromPointer(e);
    });
    svg.addEventListener('pointermove', (e) => dragging && setFromPointer(e));
    svg.addEventListener('pointerup', () => (dragging = false));
    svg.addEventListener('pointercancel', () => (dragging = false));
    toggles(fig, 'hy', (v) => {
      st.hy = v;
      render();
    });
    sPos.addEventListener('input', render);
    need.addEventListener('change', render);
    render();
  }

  // ---------- Figure 5: compaction stepper ----------
  function initFig5() {
    const fig = $('#fig5');
    const st = { step: 0, pinned: true };
    const C = M.COMPACT_DEFAULTS;
    const DESC = [
      'The context holds 160,000 of 200,000 tokens and the harness’s threshold fires. Every block is warm on the server from the last turn.',
      'Request 1. Same tools, system and history, plus a summarize instruction. The whole 160k prefix is read from cache; the model writes a 5k summary as output.',
      'No request. The harness edits its own messages[] array: old history out, summary in, last 15k kept verbatim. The server still holds the old KV blocks.',
      'Request 2. A much shorter prompt, but from the summary onward it has never been seen, so it is written cold. The old history’s blocks match nothing and wait for their TTL.',
    ];

    function render() {
      const t = M.compactionTrace({ pinned: st.pinned });
      const step3Desc = st.pinned
        ? `Request 2. A much shorter prompt: ${fmt(t.beat2.read)} tokens of tools[] and system hit cache, while the remaining ${fmt(t.beat2.write)} from the summary onward are written cold. The old history’s ${kTok(t.orphaned)} blocks match nothing and wait for their TTL.`
        : `Request 2. A much shorter prompt, but with no breakpoint after the system prompt nothing hits cache: all ${fmt(t.beat2.write)} tokens (tools[], system, summary, tail and new turn) are written cold, and the entire ${kTok(t.orphaned + C.tools + C.system)} prior prefix waits for its TTL.`;
      $('#cmp-desc').textContent = st.step === 3 ? step3Desc : DESC[st.step];
      $('#cmp-kv-head').textContent = st.step === 2 ? 'Next prompt (local) vs server KV' : 'Active window & server KV';
      const old = C.history - C.tail;
      const rows = [];
      const R = (cls, name, tok) => rows.push(`<li class="${cls}"><span>${name}</span><span class="tk">${kTok(tok)}</span></li>`);
      R('kept', 'tools[]', C.tools);
      R('kept', 'system', C.system);
      if (st.step <= 1) {
        R('kept', 'history: turns 1–21', old);
        R('kept', 'recent: turns 22–24', C.tail);
        if (st.step === 1) R('added instr', 'user: “Summarize the conversation so far”', C.instruction);
      } else {
        R('gone', 'history: turns 1–21', old);
        R('added', 'summary (from request 1 output)', C.summary);
        R('kept', 'recent: turns 22–24 (verbatim)', C.tail);
        if (st.step === 3) R('added', 'user: next message', C.newMsg);
      }
      $('#cmp-msgs').innerHTML = rows.join('');
      // Active context window bar (scaled strictly to the 200k window; orphaned server KV shown separately)
      const scale = (n) => Math.min(100, (n / C.window) * 100) + '%';
      const seg = (cls, n, label) => `<span class="${cls}" style="width:${scale(n)}" title="${label}: ${fmt(n)} tokens"></span>`;
      let kv = '';
      let activeTok = t.before;
      let orphanTok = 0;
      const prefix = C.tools + C.system;
      if (st.step === 0) {
        activeTok = t.before;
        kv = seg('kv-hit', t.before, 'warm prefix');
      } else if (st.step === 1) {
        activeTok = t.beat1.read + t.beat1.write + t.beat1.uncached;
        kv = seg('kv-hit', t.beat1.read, 'read from cache') + seg('kv-write', t.beat1.write + t.beat1.uncached, 'instruction');
      } else if (st.step === 2) {
        activeTok = C.tools + C.system + C.summary + C.tail;
        orphanTok = t.orphaned + (st.pinned ? 0 : prefix);
        kv = (st.pinned ? seg('kv-hit', prefix, 'tools + system still warm on server') : '') + seg('kv-pending', st.pinned ? C.summary + C.tail : activeTok, 'unsent local prompt (no request yet)');
      } else {
        activeTok = t.beat2.input;
        orphanTok = t.orphaned + (st.pinned ? 0 : prefix);
        kv = (st.pinned ? seg('kv-hit', prefix, 'tools + system read') : '') + seg('kv-write', t.beat2.write, 'written cold');
      }
      $('#cmp-kv').innerHTML = kv;
      const occPct = Math.round((activeTok / C.window) * 100);
      const orphanRow = orphanTok
        ? `<div class="kv-sub-head">Retained old server KV (orphaned until TTL — outside active window): <strong>${kTok(orphanTok)}</strong></div><div class="kvbar kvbar-sm">${seg('kv-orphan', orphanTok, 'orphaned server KV')}</div>`
        : '';
      const pendingSwatch = st.step === 2 ? '<span><i class="kv-pending"></i>unsent local ($0)</span>' : '';
      const legend = `<div class="kv-sub-note">Active context window: <strong>${kTok(activeTok)} / ${kTok(C.window)} (${occPct}%)</strong></div>${orphanRow}<div class="kv-legend"><span><i class="kv-hit"></i>read / warm in cache</span><span><i class="kv-write"></i>written (1.25×)</span>${pendingSwatch}<span><i class="kv-orphan"></i>orphaned server KV</span></div>`;
      const rc = (on, title, usage, cost, note) => `<div class="rc ${on ? '' : 'off'}"><h4>${title}</h4><pre class="code">${esc(JSON.stringify(usage, null, 2))}</pre><p class="cost">${note}: <strong>${usd(cost)}</strong></p></div>`;
      $('#cmp-legend').innerHTML = legend;
      $('#cmp-receipts').innerHTML =
        `<div class="receipts">${rc(st.step >= 1, 'Request 1: summary fork', t.usage1, t.beat1.cost, 'incl. 5k output')}${rc(st.step >= 3, 'Request 2: next turn', t.usage2, t.beat2.cost, st.pinned ? 'tools + system hit' : 'nothing hit')}</div>` +
        (st.step === 3
          ? `<p class="callout">Compaction total <strong>${usd(t.total)}</strong>. The next turn without compacting would cost ${usd(t.noCompactNextTurn)}, but every later turn would carry 160k tokens and the window would run out. From here on, each turn reads ~${kTok(t.beat2.input)} instead of ~${kTok(t.before)}.</p>`
          : '');
    }
    toggles(
      fig,
      'step',
      (v) => {
        st.step = +v;
        render();
      },
      'step'
    );
    toggles(fig, 'pin', (v) => {
      st.pinned = v === '1';
      render();
    });
    render();
  }

  // ---------- Figure 6: harnesses ----------
  function initFig6() {
    const fig = $('#fig6');
    const panel = $('#harness-panel');
    const cmp = M.harnessCompare();
    const ORDER = ['claude', 'codex', 'pi', 'opencode2', 'opencode1'];
    const max = Math.max(...ORDER.map((id) => cmp[id].total));
    const tabFor = { claude: ['claude'], codex: ['codex'], pi: ['pi'], opencode: ['opencode2', 'opencode1'] };
    const piDef = M.piDefaultCut(D.PI_ENTRIES, 20000);
    let piCut = piDef.cut;

    const bars = (cur) =>
      `<div class="bars">${ORDER.map((id) => {
        const h = cmp[id];
        const w = (v) => (v / max) * 100 + '%';
        return `<div class="bar-row ${cur.includes(id) ? 'cur' : ''}"><span class="bar-name">${esc(h.label)}</span><span class="bar-track" role="img" aria-label="${esc(h.label)}: summary ${usd(h.beat1)}, next turn ${usd(h.beat2)}${h.prune ? ', prune cache-bust penalty ' + usd(h.prune) : ''}"><span class="bp" style="width:${w(h.prune)}"></span><span class="b1" style="width:${w(h.beat1)}"></span><span class="b2" style="width:${w(h.beat2)}"></span></span><span class="bar-val">${usd(h.total)}</span></div>`;
      }).join('')}</div>
      <div class="legend"><span><i class="sw sw-c"></i>mid-session prune cache-bust penalty</span><span><i class="sw sw-a"></i>summary request</span><span><i class="sw sw-cold"></i>next turn</span></div>
      <ul class="assume">${ORDER.map((id) => `<li>${esc(cmp[id].label)}: ${esc(cmp[id].note)}; next-turn hit ${pct(cmp[id].beat2HitRate)}.</li>`).join('')}</ul>`;

    function piBlock() {
      const E = D.PI_ENTRIES;
      return `<div class="pi-cut"><h4>Drag the compaction cut</h4>
        <label class="slider"><span class="sl-top"><span>First kept entry</span><output id="o-picut"></output></span>
        <input type="range" id="s-picut" min="1" max="${E.length - 1}" step="1" value="${piCut}"></label>
        <p class="vis-status" id="pi-status" aria-live="polite"></p>
        <ol class="pi-list" id="pi-list"></ol></div>`;
    }

    function renderPi() {
      const E = D.PI_ENTRIES;
      const s = $('#s-picut');
      if (!s) return;
      const g = M.piCutGuard(E, +s.value);
      $('#o-picut').textContent = g.firstKeptEntryId;
      const reqE = E[g.requested];
      $('#pi-status').innerHTML = g.snapped
        ? `<span class="snap">Snapped.</span> A cut at <code>${reqE.id}</code> would keep a <code>tool_result</code> without its <code>tool_call</code>. pi moves the cut back to <code>${g.firstKeptEntryId}</code> so the pair stays together. Kept ${fmt(g.keptTokens)} tokens, summarized ${fmt(g.summarizedTokens)}.`
        : `<code>firstKeptEntryId: "${g.firstKeptEntryId}"</code>. Kept ${fmt(g.keptTokens)} tokens verbatim, summarized ${fmt(g.summarizedTokens)}. Default keepRecentTokens (20,000) puts the cut at <code>${piDef.firstKeptEntryId}</code>.`;
      const pairIdx = new Set();
      if (g.snapped) for (let i = g.cut; i <= g.requested; i++) pairIdx.add(i);
      $('#pi-list').innerHTML = E.map((e, i) => (i === g.cut ? `<li class="cutline" aria-hidden="true"><span>cut: summary above, verbatim below</span></li>` : '') + `<li class="${i < g.cut ? 'sum' : ''} ${pairIdx.has(i) ? 'pair' : ''}"><span class="eid">${e.id}</span><span class="ty">${e.type}</span><span>${esc(e.text)}</span><span class="tk">${kTok(e.tokens)}</span></li>`).join('');
    }

    function table() {
      const rows = [
        ['claude', 'Readable summary + 5 recent files', 'cache_control, up to 4'],
        ['codex', 'Opaque encrypted_content item', 'automatic + 30m/12h'],
        ['pi', 'JSONL compaction entry + tail', 'no write on summary call'],
        ['opencode2', 'Rolling checkpoint, ~15k tail', 'last tool, system, tail'],
        ['opencode1', 'prune() placeholders, then summary', 'first 2 system + last 2'],
      ];
      return `<div class="side-table"><table class="totals"><thead><tr><th>Harness</th><th>What replaces history</th><th>Breakpoints</th><th class="n">Prune penalty</th><th class="n">Summary</th><th class="n">Next turn</th><th class="n">Total</th><th class="n">Next-turn hit</th></tr></thead><tbody>${rows
        .map(([id, what, bp]) => {
          const h = cmp[id];
          return `<tr><td>${esc(h.label)}</td><td>${esc(what)}</td><td>${esc(bp)}</td><td class="n">${h.prune ? usd(h.prune) : '–'}</td><td class="n">${usd(h.beat1)}</td><td class="n">${usd(h.beat2)}</td><td class="n">${usd(h.total)}</td><td class="n">${pct(h.beat2HitRate)}</td></tr>`;
        })
        .join('')}</tbody></table></div><div class="pi-cut">${bars([])}</div>`;
    }

    function render(id) {
      panel.setAttribute('aria-labelledby', 'tab-' + id);
      if (id === 'table') {
        panel.innerHTML = table();
        return;
      }
      const h = D.HARNESSES[id];
      panel.innerHTML = `<div><h4>${esc(h.name)}</h4><ul>${h.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>
        <div><h4>Next request after compaction</h4><div class="wirediag">${h.wire.map(([n, cls, bp]) => `<div class="${cls}"><span>${esc(n)}</span><small>${esc(bp || (cls === 'pin' ? 'cached' : cls === 'opaque' ? 'opaque' : 'written'))}</small></div>`).join('')}</div>
        <pre class="code">${esc(h.snippet)}</pre></div>
        ${id === 'pi' ? piBlock() : ''}
        <div class="pi-cut"><h4>Compaction event on the same 160k session, modeled</h4>${bars(tabFor[id])}</div>`;
      if (id === 'pi') {
        $('#s-picut').addEventListener('input', (e) => {
          piCut = +e.target.value;
          renderPi();
        });
        renderPi();
      }
    }
    toggles(fig, 'h', render, 'tab');
    render('claude');
  }

  // ---------- Figure 7: engine toys ----------
  function initFig7a() {
    const fig = $('#fig7a');
    const st = { sinks: false };
    const s = $('#s-stream');
    const WIN = 2048;
    const COLS = 32;
    function render() {
      const S = +s.value;
      $('#o-stream').textContent = fmt(S);
      const state = M.sinkState({ stream: S, window: WIN, sinks: st.sinks });
      const svg = $('#sink-svg');
      svg.innerHTML = '';
      const W = 640;
      const H = 220;
      const base = 180;
      const sinkCol = st.sinks && state.overflow;
      const cols = Math.min(COLS, Math.ceil(Math.min(S, WIN) / (WIN / COLS)));
      const x0 = sinkCol ? 64 : 16;
      const cw = (W - x0 - 16) / COLS;
      // shares (schematic): sink column + slots sum to exactly 100%
      const { sink, shares } = M.sinkShares({ cols, overflow: state.overflow, sinks: st.sinks, stream: S });
      const scale = 300;
      const tank = base - 0.06 * scale;
      svg.appendChild(svgEl('line', { x1: 8, x2: W - 8, y1: base, y2: base, stroke: 'var(--rule-strong)' }));
      svg.appendChild(svgEl('line', { x1: x0, x2: W - 16, y1: tank, y2: tank, stroke: 'var(--walnut)', 'stroke-dasharray': '3 4' }));
      svg.appendChild(svgEl('text', { x: W - 16, y: tank - 6, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--walnut)' }, 'typical share per slot'));
      if (sinkCol) {
        const h = Math.min(150, sink * scale);
        svg.appendChild(svgEl('rect', { x: 16, y: base - h, width: 36, height: h, rx: 3, fill: 'var(--amber)' }));
        svg.appendChild(svgEl('text', { x: 34, y: base + 16, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--amber-ink)' }, 'tok 0–3'));
      }
      shares.forEach((v, i) => {
        const h = Math.min(150, v * scale);
        const over = state.evictedInitial && v > 0.06;
        const isSink = !state.overflow && i === 0;
        svg.appendChild(svgEl('rect', { x: x0 + i * cw + 1, y: base - h, width: cw - 2, height: h, rx: 2, fill: isSink ? 'var(--amber)' : over ? 'var(--terra)' : state.evictedInitial ? 'var(--terra-soft)' : 'var(--pine)' }));
      });
      const first = state.overflow ? S - WIN : 0;
      svg.appendChild(svgEl('text', { x: x0, y: base + 16, 'font-size': 11, fill: 'var(--walnut)' }, `tok ${fmt(first)}`));
      svg.appendChild(svgEl('text', { x: W - 16, y: base + 16, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--walnut)' }, `tok ${fmt(S)}`));
      svg.appendChild(svgEl('text', { x: 16, y: 16, 'font-size': 11.5, fill: 'var(--walnut)' }, 'Attention share per slot (schematic, sums to 100%)'));
      scaleText(svg, W, 1.4);
      let msg;
      if (!state.overflow) msg = `<strong>Window not full.</strong> Token 0 is still present and soaks up the spare attention (amber). Stream past 2,048 tokens to start evicting.`;
      else if (state.evictedInitial) msg = `<strong>Initial tokens evicted.</strong> The window starts at token ${fmt(first)}. The softmax mass that parked on tokens 0–3 now lands on arbitrary recent tokens (terracotta). StreamingLLM reports perplexity blowing up at this point.`;
      else msg = `<strong>Stable.</strong> Tokens 0–3 are kept as sinks next to the recent 2,048-token window, so the spare mass has its usual place. Same memory, plus 4 tokens.`;
      $('#sink-status').innerHTML = msg;
    }
    toggles(fig, 'sink', (v) => {
      st.sinks = v === '1';
      render();
    });
    s.addEventListener('input', render);
    render();
  }

  function initFig7b() {
    const fig = $('#fig7b');
    const START = [100, 60, 130];
    const BLK = 16;
    const RES = 20;
    const TOTAL = 64;
    const names = ['a', 'b', 'c'];
    const baseBlocks = START.map((l) => Math.ceil(l / BLK));
    const initTotal = baseBlocks.reduce((a, b) => a + b, 0);
    const st = { mode: 'contig', steps: 0 };

    const lengths = () => START.map((l) => l + st.steps * BLK);
    const canStep = () =>
      st.mode === 'contig'
        ? baseBlocks.every((b) => b + st.steps + 1 <= RES)
        : initTotal + (st.steps + 1) * START.length <= TOTAL;

    function render() {
      const lens = lengths();
      const cells = [];
      if (st.mode === 'contig') {
        baseBlocks.forEach((b, r) => {
          for (let i = 0; i < RES; i++) cells.push(i < b + st.steps ? names[r] : 'w');
        });
      } else {
        baseBlocks.forEach((b, r) => {
          for (let i = 0; i < b; i++) cells.push(names[r]);
        });
        for (let s = 0; s < st.steps; s++) names.forEach((n) => cells.push(n));
      }
      while (cells.length < TOTAL) cells.push('');
      $('#vram').innerHTML = cells.map((c) => `<i class="${c}">${c && c !== 'w' ? c.toUpperCase() : ''}</i>`).join('');
      const u = M.pagedUtil({ mode: st.mode, lengths: lens, blockTokens: BLK, reserveBlocks: RES });
      const free = TOTAL - u.allocated / BLK;
      const room = free >= (st.mode === 'paged' ? 4 : RES);
      $('#vram-stats').innerHTML = statsHTML([
        ['Tokens stored', fmt(u.used)],
        ['Memory allocated', fmt(u.allocated) + ' tok'],
        ['Utilization', pct(u.util), u.util > 0.8 ? 'good' : 'bad'],
        ['Free blocks', fmt(free)],
        ['Room for request D?', room ? 'Yes' : 'No', room ? 'good' : 'bad'],
      ]);
      const btn = $('#decode-step');
      btn.disabled = !canStep();
      btn.textContent = canStep()
        ? 'Decode +16 tok each (+48 total)'
        : st.mode === 'contig'
          ? 'A reservation is full'
          : free > 0
            ? `Need ${START.length} free blocks (${free} left)`
            : 'Memory full';
    }
    toggles(fig, 'alloc', (v) => {
      st.mode = v;
      st.steps = 0;
      render();
    });
    $('#decode-step').addEventListener('click', () => {
      if (canStep()) {
        st.steps++;
        render();
      }
    });
    $('#decode-reset').addEventListener('click', () => {
      st.steps = 0;
      render();
    });
    render();
  }

  function initFig7c() {
    const st = { agents: 3 };
    const kv = { layers: 32, kvHeads: 8, headDim: 128, bytes: 2 };
    function render() {
      const svg = $('#radix-svg');
      svg.innerHTML = '';
      const n = st.agents;
      const W = 640;
      const H = 240;
      const rootX = 16;
      const rootW = 236;
      const rootY = H / 2 - 26;
      const leafX = 380;
      const leafW = 244;
      const lh = 34;
      const gap = Math.min(12, (H - n * lh) / (n + 1));
      const top = (H - (n * lh + (n - 1) * gap)) / 2;
      for (let i = 0; i < n; i++) {
        const ly = top + i * (lh + gap);
        svg.appendChild(svgEl('path', { d: `M${rootX + rootW} ${H / 2} C ${rootX + rootW + 70} ${H / 2}, ${leafX - 70} ${ly + lh / 2}, ${leafX} ${ly + lh / 2}`, fill: 'none', stroke: 'var(--amber)', 'stroke-width': 2 }));
        svg.appendChild(svgEl('rect', { x: leafX, y: ly, width: leafW, height: lh, rx: 6, fill: 'var(--surface)', stroke: 'var(--slate)', 'stroke-width': 1.2 }));
        svg.appendChild(svgEl('text', { x: leafX + 12, y: ly + lh / 2 + 4, 'font-size': 12.5, fill: 'var(--ink)' }, narrow(svg) ? `Agent ${i + 1}, 2k task` : `Agent ${i + 1}: own task, 2,000 tok`));
      }
      svg.appendChild(svgEl('rect', { x: rootX, y: rootY, width: rootW, height: 52, rx: 8, fill: 'var(--amber)' }));
      svg.appendChild(svgEl('text', { x: rootX + 14, y: rootY + 22, 'font-size': 13, 'font-weight': 600, fill: 'var(--on-amber)' }, 'System + repo docs'));
      svg.appendChild(svgEl('text', { x: rootX + 14, y: rootY + 40, 'font-size': 12, fill: 'var(--on-amber)' }, narrow(svg) ? `4k tok, shared by ${n}` : `4,000 tok, stored once, ${n} readers`));
      scaleText(svg, W, 1.5);
      const r = M.radixSavings({ agents: n });
      $('#radix-stats').innerHTML = statsHTML([
        ['Without sharing', fmt(r.naive) + ' tok'],
        ['With a radix tree', fmt(r.shared) + ' tok'],
        ['Tokens not recomputed', fmt(r.saved), 'good'],
        ['KV memory saved (8B-class)', M.formatBytes(M.kvBytes(kv, r.saved)), 'good'],
      ]);
      $('#agent-add').disabled = n >= 5;
      $('#agent-remove').disabled = n <= 1;
    }
    $('#agent-add').addEventListener('click', () => {
      st.agents = Math.min(5, st.agents + 1);
      render();
    });
    $('#agent-remove').addEventListener('click', () => {
      st.agents = Math.max(1, st.agents - 1);
      render();
    });
    $('#agent-reset').addEventListener('click', () => {
      st.agents = 3;
      render();
    });
    render();
  }

  // ---------- Chapter 8 ----------
  const gl = { tier: 'All', q: '' };
  let renderGlossary = () => {};
  let setTier = () => {};
  function showTerm(term) {
    gl.q = '';
    $('#term-search').value = '';
    setTier('All');
    const el = document.getElementById('term-' + slug(term));
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1600);
    }
  }
  function initCh8() {
    const ch = $('#ch8');
    renderGlossary = () => {
      const q = gl.q.trim().toLowerCase();
      const list = D.TERMS.filter((t) => (gl.tier === 'All' || t.tier === gl.tier) && (!q || t.term.toLowerCase().includes(q) || t.def.toLowerCase().includes(q)));
      $('#glossary').innerHTML = list.length
        ? list.map((t) => `<div id="term-${slug(t.term)}"><dt>${esc(t.term)} <small>${t.tier}, ch ${t.ch}</small></dt><dd>${esc(t.def)}</dd></div>`).join('')
        : `<p class="empty">No terms match “${esc(gl.q)}”. Try a shorter word, or switch the filter to All.</p>`;
      $('#term-count').textContent = `${list.length} of ${D.TERMS.length} terms`;
    };
    setTier = toggles(ch, 'tier', (v) => {
      gl.tier = v;
      renderGlossary();
    });
    $('#term-search').addEventListener('input', (e) => {
      gl.q = e.target.value;
      renderGlossary();
    });
    renderGlossary();
    $('#papers').innerHTML = D.PAPERS.map((p) => `<li><a href="${p.url}" target="_blank" rel="noopener noreferrer">${esc(p.title)}${ICON_EXT}</a><div class="who">${esc(p.who)}</div><p class="st">${esc(p.stat)}</p></li>`).join('');
    $('#radar').innerHTML = D.RADAR.map((g) => `<section class="radar-card" aria-label="${esc(g.group)}"><h4>${esc(g.group)}</h4><p>${esc(g.why)}</p><ul>${g.links.map(([n, u]) => `<li><a href="${u}" target="_blank" rel="noopener noreferrer"><span>${esc(n)}</span>${ICON_EXT}</a></li>`).join('')}</ul></section>`).join('');
  }

  // ---------- boot ----------
  function boot() {
    initNav();
    drawHero();
    new ResizeObserver(() => drawHero()).observe($('.hero-fig'));
    initFig1();
    initFig2();
    initFig3();
    initFig4();
    initFig5();
    initFig6();
    initFig7a();
    initFig7b();
    initFig7c();
    initCh8();
    initTerms();
    // redraw theme-dependent canvas on scheme change
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => redrawFig1());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
