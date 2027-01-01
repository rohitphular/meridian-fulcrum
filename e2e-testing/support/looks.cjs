// How a screen looks, measured: run on every screen and form of the run, light and dark. Each check answers what is wrong.
'use strict';
const path = require('node:path');

// Runs in the page.
function measure(phone, signedIn) {
  const wrong = [];
  const seen = n => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && n.checkVisibility() && n.closest('[hidden], [inert]') === null; };
  const says = n => `"${(n.getAttribute('aria-label') ?? n.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
  const view = document.getElementById('view');

  // Words that do not fit their box: cut off, or running over its edge.
  for (const n of view.querySelectorAll('button, a, h1, h2, label, .t, .amt, .badge, td, th, .strip b')) {
    if (!seen(n) || n.children.length > 6) continue;
    const s = getComputedStyle(n);
    if (s.display !== 'inline' && s.clipPath === 'none' && n.clientWidth > 1 && n.scrollWidth > n.clientWidth + 2 && n.closest('.sr, .vh') === null && !(n.closest('table') !== null && s.overflowX === 'visible' && n.scrollWidth - n.clientWidth < 4)) wrong.push(`cut off: ${says(n)} needs ${n.scrollWidth}px and has ${n.clientWidth}px`);
  }
  // Two controls on top of each other.
  const controls = [...view.querySelectorAll('button, select, input:not([type="hidden"]), textarea, summary')].filter(n => seen(n) && n.closest('.combo-l, .tx-menu, .combo') === null && !n.matches('.row.tap')).map(n => [n, n.getBoundingClientRect()]);
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length && j < i + 40; j++) {
    const [a, x] = controls[i], [b, y] = controls[j];
    if (a.contains(b) || b.contains(a)) continue;
    const w = Math.min(x.right, y.right) - Math.max(x.left, y.left), h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
    if (w <= 4 || h <= 4 || a.closest('.search, .chart, svg') !== null) continue;
    // A row's menu lies over the page (0.89): what is wrong is the page showing through it.
    const over = [a, b].filter(n => n.closest('.row-acts[data-floating]') !== null);
    if (over.length === 1) {
      const top = document.elementFromPoint((Math.max(x.left, y.left) + Math.min(x.right, y.right)) / 2, (Math.max(x.top, y.top) + Math.min(x.bottom, y.bottom)) / 2);
      if (top === null || top.closest('.row-acts[data-floating]') !== null) continue;
    }
    wrong.push(`one over the other: ${says(a)} and ${says(b)}`);
  }
  // Two controls of different rows with no room between them. (Of those with an edge that is drawn: words alone have their room inside.)
  const edged = n => { const box = n.closest('.search') ?? n; return n.matches('summary') === false && [n, box].some(one => parseFloat(getComputedStyle(one).borderBottomWidth) > 0); };
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length && j < i + 40; j++) {
    const [a, x] = controls[i], [b, y] = controls[j];
    if (a.parentElement === b.parentElement || a.contains(b) || b.contains(a) || a.closest('.row, .chart, svg, table') !== null || !edged(a) || !edged(b)) continue;
    const [over, under] = x.top <= y.top ? [x, y] : [y, x], w = Math.min(x.right, y.right) - Math.max(x.left, y.left), gap = under.top - over.bottom;
    if (w > 4 && gap < 4 && gap > -8) wrong.push(`touching: ${says(a)} and ${says(b)}, ${Math.round(gap)}px between them`);
  }
  // A card cut in two by the columns it stands in.
  for (const card of view.querySelectorAll('.card')) if (seen(card) && card.getClientRects().length > 1) wrong.push(`a card in ${card.getClientRects().length} pieces: ${says(card)}`);
  // Rows of a form that are not full.
  for (const form of view.querySelectorAll('.form')) {
    if (!seen(form)) continue;
    const box = form.getBoundingClientRect(), rows = new Map();
    for (const n of form.children) { const r = n.getBoundingClientRect(); if (r.width > 0) rows.set(Math.round(r.top), Math.max(rows.get(Math.round(r.top)) ?? 0, r.right)); }
    for (const right of rows.values()) if (box.right - right > 2) wrong.push(`a row of the form is not full: ${Math.round(box.right - right)}px left`);
  }
  // The bars of one card are measured on one track.
  for (const list of view.querySelectorAll('.meters')) { const tracks = new Set([...list.querySelectorAll('.bar')].filter(seen).map(bar => Math.round(bar.getBoundingClientRect().width))); if (tracks.size > 1) wrong.push(`bars of different lengths in one card: ${[...tracks].join(', ')}px`); }
  // Every tile of a list has its icon, and every icon is drawn.
  for (const tile of view.querySelectorAll('.chip, .ico')) if (seen(tile) && tile.querySelector('svg') === null && tile.textContent.trim() === '') wrong.push('a tile without its icon');
  for (const svg of view.querySelectorAll('button svg, .chip svg')) if (seen(svg) && svg.childElementCount === 0) wrong.push(`an icon that is not drawn, in ${says(svg.closest('button, .chip'))}`);
  // A date field left to the browser is wider than its place on an iPhone, with its date in the middle (0.80). Chrome does not show it, so the cause is looked for.
  for (const n of view.querySelectorAll('input[type="date"], input[type="datetime-local"]')) if (seen(n) && getComputedStyle(n).appearance !== 'none') wrong.push(`a date field an iPhone would draw its own way: #${n.id}`);
  // A row says a thing once: no line under its title is there again in another.
  for (const row of view.querySelectorAll('.row > .body')) {
    const lines = [...row.querySelectorAll('.m')].filter(seen).map(n => n.textContent.replace(/\s+/g, ' ').trim()).filter(words => words.length > 3);
    const again = lines.find((words, i) => lines.some((other, j) => j !== i && other.includes(words)));
    if (again !== undefined) wrong.push(`said twice in one row: "${again.slice(0, 40)}"`);
  }
  // One entry of the menu is marked as the one in front.
  // The place in front is marked in the menu, and of its tabs (0.94) the screen in front.
  const marked = [...document.querySelectorAll('#tabNav [aria-current], #dock [aria-current]')].filter(n => seen(n) && n.getAttribute('aria-current') !== 'false');
  if (signedIn && marked.length !== 1) wrong.push(`${marked.length} entries of the menu are marked as the one in front`);
  const tabs = [...document.querySelectorAll('#subNav button')].filter(seen);
  if (tabs.length > 0 && tabs.filter(n => (n.getAttribute('aria-current') ?? 'false') !== 'false').length !== 1) wrong.push('not one tab is marked as the screen in front');
  // One main action, and it is the first beside the title.
  const acts = [...view.querySelectorAll('.ph-acts > button')].filter(seen).map(n => n.classList.contains('primary'));
  if (acts.filter(Boolean).length > 1 || acts.indexOf(true) > 0) wrong.push('the main action is not the first beside the title');
  if (phone) {
    const offered = [...view.querySelectorAll('button, a, h2')].filter(n => seen(n) && /\b(import|export)\b/i.test(n.textContent) && n.textContent.trim().length < 40);
    if (offered.length > 0) wrong.push(`a phone offers ${says(offered[0])}`);
  }
  return [...new Set(wrong)];
}

// The connection to the live app's own hosts dropping, as the browser reports it: not something the app did.
// The app has to cope with it, which the step's own checks prove. An answer that says "wrong" (404, 500) is not one of these.
const DROPPED = /^browser: Failed to load resource: net::ERR_(TIMED_OUT|CONNECTION_\w+|NETWORK_CHANGED|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|EMPTY_RESPONSE|CONTENT_LENGTH_MISMATCH|INCOMPLETE_CHUNKED_ENCODING|QUIC_PROTOCOL_ERROR|HTTP2_\w+)( |$)/;

function looks({ app, size, folder, lookOver, ownOutside, drops = false }) {
  const page = app.page;
  let count = 0;
  return {
    // Looks the screen over in both colours, and keeps a picture of each. `sheet`: something over the page, whose heading is behind it.
    async look(name, { heading = true } = {}) {
      count++;
      const found = [];
      await app.idle();
      const was = await page.eval('document.documentElement.dataset.theme ?? ""');
      for (const theme of ['light', 'dark']) {
        await page.eval(`document.documentElement.dataset.theme = '${theme}'; new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => { document.getAnimations().forEach(one => { if (Number.isFinite(one.effect.getComputedTiming().endTime)) one.finish(); }); requestAnimationFrame(() => done(true)); })))`);   // (the colours have changed before the look, not half way)
        // (A column of a chart is pressed over its whole height: a pixel or two less in width is no harder to press.)
        const tall = one => { const found = /^control under 44px: g .* is (\d+)x(\d+)$/.exec(one); return found !== null && Number(found[1]) >= 40 && Number(found[2]) >= 44; };
        const wrong = [...(await page.call(lookOver, heading)).filter(one => !tall(one)), ...await page.call(measure, size === 'phone', heading)];
        found.push(...wrong.map(one => `${name}, ${theme}: ${one}`));
        await page.screenshot(path.join(folder, 'pictures', `${size}-${String(count).padStart(3, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${theme}.png`));
      }
      await page.eval(`(${JSON.stringify(was)} === '' ? delete document.documentElement.dataset.theme : document.documentElement.dataset.theme = ${JSON.stringify(was)})`);
      if (found.length > 0) throw new Error([...new Set(found)].join('\n'));
    },
    // What the page itself complained of since the last time. On the live app a dropped connection goes to `drops` instead.
    drops: [],
    complaints() {
      const all = page.errors.splice(0).map(one => one.replace(/(https?:\/\/[^\s?]*)\?\S*/g, '$1'));   // (an address may carry the session)
      const said = drops ? all.filter(one => !DROPPED.test(one)) : all;
      this.drops = all.filter(one => !said.includes(one));
      const strangers = [...new Set(page.outside.splice(0))].filter(host => !ownOutside.includes(host) && !page.own.includes(host));
      return strangers.length > 0 ? [...said, `the page asked for ${strangers.join(', ')}`] : said;
    },
  };
}

module.exports = { looks, DROPPED };
