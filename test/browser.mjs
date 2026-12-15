// Real-browser checks for every figure at desktop and phone sizes.
// Run from repo root: node test/browser.mjs   (needs the `playwright` package + Chromium)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.SHOTS_DIR || '';
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });

// WCAG relative luminance contrast of two "rgb(r, g, b)" or "#rrggbb" colors.
function parse(c) {
  c = c.trim();
  if (c.startsWith('#')) return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return c.match(/[\d.]+/g).slice(0, 3).map(Number);
}
function lum(c) {
  const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = parse(c).map(f);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

async function run(browser, label, ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  try {
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
  page.on('response', (r) => r.status() >= 400 && errors.push(`http ${r.status()}: ${r.url()}`));
  await page.goto(url, { waitUntil: 'networkidle' });
  const t = (n) => `[${label}] ${n}`;
  const text = (sel) => page.locator(sel).innerText();
  // Compare against the configured viewport, not innerWidth (mobile innerWidth grows with overflow).
  const VW = ctxOpts.viewport.width;
  const overflow = async () => page.evaluate((vw) => document.documentElement.scrollWidth - vw, VW);
  check(t('innerWidth equals viewport on load'), (await page.evaluate(() => window.innerWidth)) === VW);
  check(t('no horizontal overflow on load'), (await overflow()) <= 0, `overflow ${await overflow()}px`);
  check(t('no TOC chapter active at hero'), (await page.locator('.toc-list a[aria-current="true"]').count()) === 0);
  // Scroll into ch1 via 280px above it, verify ch1 activates, then return to hero and verify it clears
  const scrollToY = (y) =>
    page.evaluate(async (top) => {
      window.scrollTo({ top, behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, y);
  const ch1Top = await page.locator('#ch1').evaluate((el) => el.offsetTop);
  await scrollToY(Math.max(0, ch1Top - 280));
  await scrollToY(ch1Top + 40);
  check(t('scrolling into ch1 activates ch1 in TOC'), (await page.getAttribute('.toc-list a[href="#ch1"]', 'aria-current')) === 'true');
  await scrollToY(0);
  check(t('scrolling back to hero clears TOC highlight'), (await page.locator('.toc-list a[aria-current="true"]').count()) === 0);

  // Figure 1
  const tokBefore = await text('#tok-stats');
  await page.click('#fig1 [data-preset="json"]');
  const tokJson = await text('#tok-stats');
  check(t('fig1 preset changes tokens'), tokBefore !== tokJson);
  await page.fill('#tok-input', 'cache hits need identical prefixes');
  check(t('fig1 typing retokenizes'), (await page.locator('#tok-chips .chip').count()) >= 4);
  const qOf = async () => ((await text('#attn-side')).match(/Query token t\s*(\d+)/) || [])[1];
  await page.locator('#tok-chips .chip[data-i="5"]').click();
  check(t('fig1 chip click selects t5'), (await qOf()) === '5', 'got t' + (await qOf()));
  // first matrix row (y just below the 64px arc band) = query t0
  const cbox = await page.locator('#attn-canvas').boundingBox();
  await page.locator('#attn-canvas').click({ position: { x: cbox.width / 2, y: 64 + 3 } });
  const qAfter = await qOf();
  check(t('fig1 canvas click changes query'), qAfter != null && qAfter !== '5', 'got t' + qAfter);
  await page.locator('#attn-canvas').focus();
  await page.keyboard.press('ArrowRight');
  check(t('fig1 arrow key moves query'), (await qOf()) === String(+qAfter + 1));
  // Allowed vs blocked mask cells >= 3:1 in this theme
  const attn = await page.evaluate(() => Object.fromEntries(['off', 'on', 'row', 'col', 'q'].map((k) => [k, getComputedStyle(document.documentElement).getPropertyValue('--attn-' + k)])));
  const attnWorst = Math.min(...['on', 'row', 'col', 'q'].map((k) => contrast(attn[k], attn.off)));
  check(t('fig1 allowed vs blocked cells >= 3:1'), attnWorst >= 3, attnWorst.toFixed(2));
  await page.click('#fig1 [data-kvmodel="large"]');
  check(t('fig1 70B KV per token'), /320 KiB/.test(await text('#attn-side')));

  // Figure 2
  const usage = () => text('#usage-json');
  check(t('fig2 append reads 27000'), /"cache_read_input_tokens": 27000/.test(await usage()));
  await page.click('#fig2 [data-scn="timestamp"]');
  check(t('fig2 timestamp reads only tools'), /"cache_read_input_tokens": 3000/.test(await usage()));
  await page.click('#fig2 [data-scn="hotadd"]');
  check(t('fig2 hot-add misses from slot 0'), /"cache_read_input_tokens": 0/.test(await usage()));
  await page.click('#fig2 [data-scn="defer"]');
  check(t('fig2 deferred tool keeps prefix'), /"cache_read_input_tokens": 27000/.test(await usage()));
  await page.click('#fig2 [data-prov="openai"]');
  check(t('fig2 openai receipt'), /"cached_tokens": 27000/.test(await usage()));
  await page.click('#fig2 [data-prov="gemini4"]');
  check(t('fig2 gemini receipt'), /cachedContentTokenCount/.test(await usage()));

  // Figure 3: gap slider moves through discrete stops
  const STOPS = [1, 2, 4, 7, 15, 35, 65, 180, 750];
  const gap = (m) => page.fill('#s-gap', String(STOPS.indexOf(m)));
  check(t('fig3 default gap 7m'), (await text('#o-gap')) === '7m');
  check(t('fig3 7m gap -> 1h wins'), /1h pin wins/.test(await text('#ttl-callout')));
  await page.fill('#s-turns', '2');
  check(t('fig3 2 turns at 7m -> uncached wins with surcharge reason'), /Uncached wins\. With only 2 turns at 7m gaps, the cache reads do not pay back the write surcharge\./.test(await text('#ttl-callout')));
  await page.fill('#s-turns', '8');
  await gap(2);
  check(t('fig3 2m gap -> 5m wins'), /5m pin wins/.test(await text('#ttl-callout')));
  await gap(65);
  check(t('fig3 1h 5m gap -> uncached wins'), /Uncached wins/.test(await text('#ttl-callout')) && (await text('#o-gap')) === '1h 5m');
  await page.click('#fig3 [data-p3="openai"]');
  await gap(15);
  check(t('fig3 openai 15m -> 30m wins'), /30m retention wins/.test(await text('#ttl-callout')));
  await gap(35);
  check(t('fig3 openai 35m -> 12h wins'), /12h retention wins/.test(await text('#ttl-callout')));
  await gap(750);
  check(t('fig3 openai 12h 30m -> 12h lapses'), /even 12h retention lapses/.test(await text('#ttl-callout')) && (await text('#o-gap')) === '12h 30m');
  // TTL bar text contrast
  await gap(2);
  const tlBad = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#ttl-timeline i')).map((el) => {
      const cs = getComputedStyle(el);
      return [el.className, cs.color, cs.backgroundColor];
    })
  );
  const tlWorst = Math.min(...tlBad.map(([, c, b]) => contrast(c, b)));
  check(t('fig3 timeline text >= 4.5:1'), tlWorst >= 4.5, tlWorst.toFixed(2));
  await page.click('#fig3 [data-p3="gemini31"]');
  check(t('fig3 gemini timeline rows'), (await page.locator('#ttl-timeline .tl-row').count()) === 3);
  check(t('fig3 chart drawn'), (await page.locator('#cost-chart polyline').count()) === 3);
  // exact tie check: Gemini 27k prefix, 3 turns, 15m gap
  await page.fill('#s-prefix', '27000');
  await page.fill('#s-turns', '3');
  await gap(15);
  const tieTxt = await text('#ttl-callout');
  check(t('fig3 exact tie renders explicitly without 0% less'), /tie at the lowest cost/.test(tieTxt) && !/0% less/.test(tieTxt), tieTxt);
  // tiny sub-0.0001 edge: Gemini 5k prefix, 3 turns, 1m gap, $1.70/M never displays $0.0000
  await page.fill('#s-prefix', '5000');
  await gap(1);
  await page.fill('#s-base', '1.7');
  const tinyTxt = await text('#ttl-callout');
  check(t('fig3 tiny edge avoids $0.0000'), /under \$0\.0001/.test(tinyTxt) && !/\$0\.0000\b/.test(tinyTxt), tinyTxt);
  await page.fill('#s-base', '3.00');
  await page.fill('#s-prefix', '20000');
  await page.fill('#s-turns', '8');
  await gap(7);

  // Figure 4
  await page.click('#fig4 [data-hy="mask"]');
  check(t('fig4 mask status'), /Cleared at turn 4/.test(await text('#vis-status')));
  await page.uncheck('#need-again');
  const maskTxt = await text('#vis-status');
  check(t('fig4 mask copy: turns 2–3 bill the log'), /Turns 2–3 include and bill the full 8,000-token log/.test(maskTxt) && /writes the other 3,150/.test(maskTxt) && !/never pays/.test(maskTxt), maskTxt);
  await page.click('#fig4 [data-hy="stub"]');
  check(t('fig4 stub pointer-blind'), /never sees the value/.test(await text('#vis-status')));
  await page.click('#fig4 [data-hy="raw"]');
  const box = await page.locator('#litm-chart').boundingBox();
  await page.mouse.click(box.x + box.width * 0.08, box.y + box.height / 2);
  check(t('fig4 chart drag sets start'), (await text('#o-pos')) === 'start');
  check(t('fig4 table 4 rows'), (await page.locator('#hy-table tbody tr').count()) === 4);
  const fig4Txt = await page.evaluate(() => {
    const bg = getComputedStyle(document.getElementById('fig4')).backgroundColor;
    return Array.from(document.querySelectorAll('#litm-chart text')).map((el) => [getComputedStyle(el).fill, bg]);
  });
  const fig4Worst = Math.min(...fig4Txt.map(([c, b]) => contrast(c, b)));
  check(t('fig4 SVG text >= 4.5:1'), fig4Worst >= 4.5, fig4Worst.toFixed(2));

  // Figure 5
  await page.click('#fig5 [data-step="2"]');
  check(t('fig5 local rewrite heading reflects unsent local prompt'), (await text('#cmp-kv-head')) === 'Next prompt (local) vs server KV');
  check(t('fig5 local rewrite has no billed write bar'), (await page.locator('#cmp-kv .kv-write').count()) === 0 && (await page.locator('#cmp-kv .kv-pending').count()) === 1);
  check(t('fig5 local rewrite keeps 7k warm when pinned'), (await page.locator('#cmp-kv .kv-hit').count()) === 1 && /153\.5k/.test(await text('#cmp-legend')));
  await page.click('#fig5 [data-pin="0"]');
  check(t('fig5 tail-only local rewrite shows 27k unsent and 160.5k orphaned'), (await page.locator('#cmp-kv .kv-hit').count()) === 0 && /27k \/ 200k/.test(await text('#cmp-legend')) && /160\.5k/.test(await text('#cmp-legend')));
  await page.click('#fig5 [data-pin="1"]');
  await page.click('#fig5 [data-step="3"]');
  check(t('fig5 step 4 heading restores Active window & server KV'), (await text('#cmp-kv-head')) === 'Active window & server KV');
  check(t('fig5 pinned beat 2 reads 7000'), /"cache_read_input_tokens": 7000/.test(await text('#cmp-receipts')));
  await page.click('#fig5 [data-pin="0"]');
  const rc = await text('#cmp-receipts');
  const tailDesc = await text('#cmp-desc');
  check(t('fig5 unpinned beat 2 reads 0'), /"cache_creation_input_tokens": 28000,\s*"cache_read_input_tokens": 0/.test(rc));
  check(t('fig5 unpinned copy matches 28,000 cold receipt'), /all 28,000 tokens/.test(tailDesc) && !/from the summary onward/.test(tailDesc), tailDesc);
  // Keyboard End on focused inactive step activates it; second End stays without scrolling
  await page.locator('#fig5 [data-step="0"]').click();
  await page.locator('#fig5 [data-step="3"]').focus();
  await page.keyboard.press('End');
  check(t('fig5 stepper End activates focused inactive step'), (await page.getAttribute('#fig5 [data-step="3"]', 'aria-current')) === 'step');
  const yAfterEnd1 = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('End');
  const yAfterEnd2 = await page.evaluate(() => window.scrollY);
  check(t('fig5 stepper End twice does not scroll page'), Math.abs(yAfterEnd2 - yAfterEnd1) <= 1 && (await page.getAttribute('#fig5 [data-step="3"]', 'aria-current')) === 'step');
  check(t('fig5 active bar shows 14% without orphan'), (await page.locator('#cmp-kv .kv-orphan').count()) === 0 && /14%/.test(await text('#cmp-legend')));
  check(t('fig5 orphan block shown separately'), (await page.locator('#fig5 .kvbar-sm .kv-orphan').count()) === 1);

  // Figure 6
  const tabIdx = await page.locator('#fig6 [role="tab"]').evaluateAll((bs) => bs.map((b) => b.tabIndex));
  check(t('fig6 roving tabindex on load'), JSON.stringify(tabIdx) === JSON.stringify([0, -1, -1, -1, -1]), JSON.stringify(tabIdx));
  const tabControlsOk = await page.locator('#fig6 [role="tab"]').evaluateAll((bs) => bs.every((b) => b.id && b.getAttribute('aria-controls') === 'harness-panel'));
  check(t('fig6 tabs have id and aria-controls'), tabControlsOk && (await page.getAttribute('#harness-panel', 'aria-labelledby')) === 'tab-claude');
  check(t('fig6 claude snippet matches bar (16000 written)'), /"cache_creation_input_tokens": 16000/.test(await text('#harness-panel')));
  for (const h of ['claude', 'codex', 'pi', 'opencode', 'table']) {
    await page.click(`#fig6 [data-h="${h}"]`);
    const o = await overflow();
    check(t(`fig6 ${h} tab: no horizontal overflow`), o <= 0, `overflow ${o}px`);
  }
  await page.click('#fig6 [data-h="codex"]');
  const codexTxt = await text('#harness-panel');
  check(t('fig6 codex tab'), /encrypted_content/.test(codexTxt) && /compaction_trigger/.test(codexTxt) && /CompactionTrigger/.test(codexTxt));
  const fillBad = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#harness-panel .wirediag div')).map((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor])
  );
  const fillWorst = Math.min(...fillBad.map(([c, b]) => contrast(c, b)));
  check(t('fig6 wire diagram text >= 4.5:1'), fillWorst >= 4.5, fillWorst.toFixed(2));
  await page.click('#fig6 [data-h="pi"]');
  const piTxt = await text('#harness-panel');
  check(t('fig6 pi diagram has no cached block at 0% hit'), (await page.locator('#harness-panel .wirediag .pin').count()) === 0 && /next-turn hit 0%/.test(piTxt));
  check(t('fig6 pi snippet tokensBefore matches 160k session'), /"tokensBefore":160000/.test(piTxt));
  await page.fill('#s-picut', '3');
  check(t('fig6 pi cut snaps to tool_call'), /Snapped/.test(await text('#pi-status')) && (await text('#o-picut')) === 'e42');
  await page.click('#fig6 [data-h="table"]');
  check(t('fig6 panel aria-labelledby tracks active tab'), (await page.getAttribute('#harness-panel', 'aria-labelledby')) === 'tab-table');
  check(t('fig6 side-by-side table'), (await page.locator('#harness-panel table tbody tr').count()) === 5);
  check(t('fig6 prune penalty labeled'), /prune cache-bust penalty/.test(await text('#harness-panel')) && /\$0\.286/.test(await text('#harness-panel')));
  await page.locator('#fig6 [data-h="table"]').focus();
  await page.keyboard.press('ArrowLeft');
  check(t('fig6 arrow keys move tabs'), (await page.getAttribute('#fig6 [data-h="opencode"]', 'aria-selected')) === 'true');

  // Figure 7
  check(t('fig7a sinks off evicts'), /evicted/.test(await text('#sink-status')));
  await page.click('#fig7a [data-sink="1"]');
  check(t('fig7a sinks on stable'), /Stable/.test(await text('#sink-status')));
  check(t('fig7b contiguous ~30%'), /30%/.test(await text('#vram-stats')));
  await page.click('#fig7b [data-alloc="paged"]');
  check(t('fig7b paged ~91%'), /91%/.test(await text('#vram-stats')));
  check(t('fig7b decode button names +48 total'), /\+16 tok each \(\+48 total\)/.test(await text('#decode-step')));
  await page.click('#decode-step');
  check(t('fig7b decode grows'), /338/.test(await text('#vram-stats')));
  for (let i = 0; i < 13; i++) await page.click('#decode-step');
  check(t('fig7b paged stop explains 2 free blocks < 3 needed'), (await page.locator('#decode-step').isDisabled()) && /Need 3 free blocks \(2 left\)/.test(await text('#decode-step')), await text('#decode-step'));
  await page.click('#agent-add');
  await page.click('#agent-add');
  check(t('fig7c max 5 agents'), await page.locator('#agent-add').isDisabled());
  check(t('fig7c saved tokens'), /16,000/.test(await text('#radix-stats')));

  // Chapter 8 + terms
  await page.fill('#term-search', 'cache');
  const cnt = await text('#term-count');
  check(t('ch8 search filters'), /^\d+ of 35 terms$/.test(cnt) && !cnt.startsWith('35'), cnt);
  await page.fill('#term-search', 'x'.repeat(240));
  check(t('ch8 long unmatched query does not widen page'), /No terms match/.test(await text('#glossary')) && (await overflow()) <= 0, `overflow ${await overflow()}px`);
  await page.fill('#term-search', '');
  await page.click('#ch8 [data-tier="Advanced"]');
  check(t('ch8 advanced filter'), (await text('#term-count')) === '10 of 35 terms');
  await page.click('#ch8 [data-tier="All"]');
  const links = await page.locator('#radar a, #papers a').evaluateAll((as) => as.map((a) => [a.target, a.rel, a.href]));
  check(t('radar links open safely'), links.length > 20 && links.every(([tg, rel, h]) => tg === '_blank' && rel.includes('noopener') && h.startsWith('https://')));
  await page.locator('#ch1 .term').first().click();
  check(t('term popover opens'), await page.locator('#popover').isVisible());
  await page.keyboard.press('Escape');
  check(t('term popover closes'), !(await page.locator('#popover').isVisible()));
  // keyboard: Enter opens, focus moves in, Tab reaches the glossary link, Escape restores focus
  const term = page.locator('#ch2 .term').first();
  await term.focus();
  await page.keyboard.press('Enter');
  const inPop = await page.evaluate(() => document.getElementById('popover').contains(document.activeElement));
  check(t('term popover takes focus'), (await page.locator('#popover').isVisible()) && inPop);
  await page.keyboard.press('Tab');
  check(t('term popover Tab reaches glossary link'), (await page.evaluate(() => document.activeElement.id)) === 'pop-link');
  await page.keyboard.press('Escape');
  const back = await page.evaluate(() => document.activeElement.classList.contains('term') && document.activeElement.getAttribute('aria-expanded') === 'false');
  check(t('term popover Escape restores focus to term'), back && !(await page.locator('#popover').isVisible()));
  await term.press('Space');
  await page.click('#pop-close');
  check(t('term popover close button restores focus'), !(await page.locator('#popover').isVisible()) && (await page.evaluate(() => document.activeElement.classList.contains('term'))));
  // Selected token chip text contrast
  const chip = await page.evaluate(() => {
    const el = document.querySelector('#tok-chips .chip.q');
    return el ? [getComputedStyle(el.querySelector('.t')).color, getComputedStyle(el).backgroundColor] : null;
  });
  check(t('fig1 selected chip text >= 4.5:1'), chip && contrast(chip[0], chip[1]) >= 4.5, chip ? contrast(chip[0], chip[1]).toFixed(2) : 'no chip');

  // touch targets on phone
  if (ctxOpts.hasTouch) {
    const small = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.figure button, .figure input:not([type=checkbox]), .figure label.check, .controls button, .toc-toggle, .ft-card, .radar-card a, .deeper summary'))
        .filter((el) => el.offsetParent !== null)
        .map((el) => [el.id || el.className || el.tagName, el.getBoundingClientRect().height])
        .filter(([, h]) => h < 44)
    );
    check(t('touch targets >= 44px'), small.length === 0, JSON.stringify(small.slice(0, 5)));
  }

  check(t('no horizontal overflow after interaction'), (await overflow()) <= 0, `overflow ${await overflow()}px`);
  const wide = await page.evaluate((vw) => Array.from(document.querySelectorAll('body *')).filter((el) => el.getBoundingClientRect().right > vw + 1 && !el.closest('.side-table, .code, .tok-chips')).map((el) => el.tagName + '.' + el.className).slice(0, 5), VW);
  check(t('no element past the right edge'), wide.length === 0, JSON.stringify(wide));
  check(t('zero console/page/network errors'), errors.length === 0, errors.join(' | '));

  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(SHOTS, `${label}-top.png`) });
    for (const id of ['fig1', 'fig2', 'fig3', 'fig4', 'fig5', 'fig6', 'fig7a', 'fig7b', 'fig7c', 'ch8']) {
      await page.locator('#' + id).screenshot({ path: path.join(SHOTS, `${label}-${id}.png`) });
    }
  }
  } finally {
    await ctx.close();
  }
}

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const browser = await chromium.launch();
try {
  await run(browser, 'desktop', { viewport: { width: 1280, height: 800 } });
  await run(browser, 'phone', PHONE);
  await run(browser, 'desktop-dark', { viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  await run(browser, 'phone-dark', { ...PHONE, colorScheme: 'dark' });
  // 320px narrow-phone, 1101px/1181px header breakpoint, and 667x375 landscape menu scroll checks
  for (const [label, vp, mobile] of [
    ['320px', { width: 320, height: 568 }, true],
    ['1101px', { width: 1101, height: 800 }, false],
    ['1181px', { width: 1181, height: 800 }, false],
  ]) {
    const c = await browser.newContext(mobile ? { viewport: vp, isMobile: true, hasTouch: true } : { viewport: vp });
    try {
      const p = await c.newPage();
      await p.goto(url, { waitUntil: 'networkidle' });
      const ov = await p.evaluate((w) => document.documentElement.scrollWidth - w, vp.width);
      const maxR = await p.evaluate(() => Math.max(...Array.from(document.querySelectorAll('.topbar-inner a, .topbar-inner button')).filter((el) => el.offsetParent !== null).map((el) => el.getBoundingClientRect().right)));
      check(`[${label}] header and page fit within ${vp.width}px`, ov <= 0 && maxR <= vp.width + 0.5, `overflow=${ov}px maxRight=${maxR}`);
    } finally {
      await c.close();
    }
  }
  const ctxLand = await browser.newContext({ viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true });
  try {
    const pLand = await ctxLand.newPage();
    await pLand.goto(url, { waitUntil: 'networkidle' });
    await pLand.click('.toc-toggle');
    const lastLink = pLand.locator('.toc-list a[href="#ch8"]');
    await lastLink.scrollIntoViewIfNeeded();
    const box = await lastLink.boundingBox();
    await lastLink.click({ timeout: 3000 });
    check('[667x375] chapters menu scrolls and reaches last link', box != null && box.y + box.height <= 375 && !(await pLand.locator('.toc').evaluate((el) => el.classList.contains('open'))), JSON.stringify(box));
  } finally {
    await ctxLand.close();
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok || !r.detail ? '' : ' — ' + r.detail}`);
console.log(`\n${results.length - failed.length} passed / 0 skipped / ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
