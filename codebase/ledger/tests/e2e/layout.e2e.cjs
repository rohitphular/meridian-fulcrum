// One head on every screen (0.41), end to end in a real browser against the
// stand-in: the main button shares the title's row, the controls under it are
// one row, the figures are one strip, the list starts near the top, every row
// says its kind, and Insights draws each of its four short periods.
//
// Widths are measured against document.documentElement.clientWidth: the
// width the page can use, without a scrollbar.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

// From a laptop to the owner's 2000px window.
const WIDTHS = [[1280, 800], [1440, 900], [1920, 1080], [2000, 1100]];

let app, bare;
before(async () => {
  [app, bare] = await Promise.all([start(), start({ seed: 'empty' })]);
  await Promise.all([app.signIn(), bare.signIn()]);
});
after(() => Promise.all([app?.stop(), bare?.stop()]));

// What the head of the screen in front measures. Runs in the page.
function headOf() {
  const view = document.getElementById('view');
  const seen = node => { const r = node.getBoundingClientRect(); const s = getComputedStyle(node); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
  const box = node => { const r = node.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height) }; };
  const h1 = view.querySelector('h1'), main = view.querySelector('.ph-acts > button.primary');
  const reach = [...view.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter(node => seen(node) && !node.disabled);
  const list = document.getElementById('payList');
  const first = [...(list !== null && seen(list) && list.children.length > 0 ? list : view).querySelectorAll('.row, .bud, .empty, section.ins, .goals .card')].filter(seen)
    .filter(node => node.closest('.strip, .ph, .tools') === null)[0];
  return {
    width: document.documentElement.clientWidth,
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    viewLeft: Math.round(view.getBoundingClientRect().left),
    viewRight: Math.round(view.getBoundingClientRect().right),
    h1: h1 === null ? null : box(h1),
    main: main === null ? null : { ...box(main), words: main.textContent.trim(), first: reach[0] === main },
    acts: [...view.querySelectorAll('.ph-acts > button')].filter(seen).map(box),
    tools: [...view.querySelectorAll('.tools')].filter(seen).map(node => ({ ...box(node), tops: [...node.querySelectorAll('button, select, .search')].filter(seen).map(part => Math.round(part.getBoundingClientRect().top)) })),
    strips: [...view.querySelectorAll('.strip')].filter(seen).map(node => ({ ...box(node), tops: [...node.querySelectorAll('.strip-i')].map(part => Math.round(part.getBoundingClientRect().top)), items: node.querySelectorAll('.strip-i').length })),
    offset: first === undefined ? null : Math.round(first.getBoundingClientRect().top - view.getBoundingClientRect().top),
  };
}

const spread = list => (list.length === 0 ? 0 : Math.max(...list) - Math.min(...list));

async function at(one, [width, height], key) {
  await one.page.setViewport(width, height);
  await one.open(key);
  await one.idle();
  return one.page.call(headOf);
}

// ── The title row ─────────────────────────────────────────────────────────────

const MAIN = { transactions: 'New transaction', accounts: 'Add account', recurring: 'Add recurring transaction', goals: 'New goal', payees: 'New payee' };

test('from 1280px up the main button shares the title\u2019s row, at its right, and is the first thing the keyboard reaches', attempt(() => app, async () => {
  for (const size of WIDTHS) {
    for (const [key, words] of Object.entries(MAIN)) {
      const head = await at(app, size, key);
      const where = `${key} at ${size[0]}px`;
      assert.ok(head.main !== null, where + ': no main button in the title row');
      assert.equal(head.main.words, words, where);
      // The same row: the button's middle is within the title block, and it starts to the right of the title.
      const middle = (head.main.top + head.main.bottom) / 2;
      assert.ok(middle > head.h1.top - 8 && middle < head.h1.bottom + 30, `${where}: the button (${head.main.top}\u2013${head.main.bottom}) is not on the title's row (${head.h1.top}\u2013${head.h1.bottom})`);
      assert.ok(head.main.left >= head.h1.right, where + ': the button is not to the right of the title');
      assert.ok(head.main.right <= head.viewRight + 1, where + ': the button runs past the body');
      // Every button of the title row is on that one row.
      assert.ok(spread(head.acts.map(box => box.top)) <= 2, where + ': the title row\u2019s buttons are on more than one line');
      assert.equal(head.main.first, true, where + ': the main button is not the first control after the title');
      assert.equal(head.over, 0, where + ': the page is wider than the window');
    }
  }
  await assertSound(app.page, 'Payees at 2000px');
}));

test('on a phone the main button has a line of its own under the title, and nothing is pushed sideways', attempt(() => app, async () => {
  for (const key of Object.keys(MAIN)) {
    const head = await at(app, [PHONE.width, PHONE.height], key);
    assert.ok(head.main.top >= head.h1.bottom, key + ': the button is not under the title');
    assert.equal(head.over, 0, key);
    assert.equal(head.main.first, true, key);
    await assertSound(app.page, key + ' on a phone');
  }
  await app.page.setViewport(DESKTOP.width, DESKTOP.height);
}));

// ── The toolbar and the strip ─────────────────────────────────────────────────

// Since 0.42 the row holds from 1100px (the full side bar) up, not only from 1280px.
test('from 1100px up the toolbar is one row: Transactions, Payees, Categories, Budget and Insights', attempt(() => app, async () => {
  for (const size of [[1100, 800], [1180, 800], ...WIDTHS]) {
    for (const key of ['transactions', 'payees', 'categories', 'budget', 'insights']) {
      const head = await at(app, size, key);
      const where = `${key} at ${size[0]}px`;
      assert.equal(head.tools.length, 1, where + ': one toolbar');
      const bar = head.tools[0];
      assert.ok(bar.tops.length >= 2, where + ': the toolbar holds its controls');
      assert.ok(spread(bar.tops) <= 2, `${where}: the toolbar's controls are on more than one line (${bar.tops.join(', ')})`);
      assert.ok(bar.height <= 48, `${where}: the toolbar is ${bar.height}px tall`);
      assert.ok(bar.right <= head.viewRight + 1, where + ': the toolbar runs past the body');
      assert.equal(head.over, 0, where);
    }
  }
  // Transactions: the kind and the search from the left edge, the four other actions from the right edge.
  await app.page.setViewport(2000, 1100);
  await app.open('transactions');
  const ends = await app.page.eval(`(() => { const v = document.getElementById('view').getBoundingClientRect(); const b = s => document.querySelector(s).getBoundingClientRect();
    return { left: Math.round(b('#txKind').left - v.left), right: Math.round(v.right - b('.tx-act > button:last-of-type, .tx-act > [data-view="deleted"]').right), search: Math.round(b('.tools .search').width),
      words: [...document.querySelectorAll('.tools-r button')].filter(n => n.getBoundingClientRect().width > 0).map(n => n.textContent.trim()) }; })()`);
  assert.deepEqual(ends.words, ['Import statement', 'Export', 'Select', 'Recently deleted']);
  assert.ok(ends.left <= 1 && ends.right <= 1, JSON.stringify(ends));
  assert.ok(ends.search > 300 && ends.search <= 520, 'the search grows with the window, to a readable length: ' + ends.search);
  // Categories: the search at the left edge, every kind at the right edge.
  await app.open('categories');
  const cat = await app.page.eval(`(() => { const v = document.getElementById('view').getBoundingClientRect(); const b = s => document.querySelector(s).getBoundingClientRect();
    return { left: Math.round(b('.tools .search').left - v.left), right: Math.round(v.right - b('#catKinds').right), kinds: document.querySelectorAll('#catKinds button').length }; })()`);
  assert.ok(cat.left <= 1 && cat.right <= 3 && cat.kinds >= 4, JSON.stringify(cat));
  await app.page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('from 1280px up the figures are one strip of one row, no taller than 72px: Accounts, Budget and Recurring', attempt(() => app, async () => {
  for (const size of WIDTHS) {
    for (const [key, items] of [['accounts', 4], ['budget', 1], ['recurring', 3]]) {
      const head = await at(app, size, key);
      const where = `${key} at ${size[0]}px`;
      assert.equal(head.strips.length, 1, where + ': one strip');
      const strip = head.strips[0];
      assert.equal(strip.items, items, where);
      assert.ok(spread(strip.tops) <= 1, where + ': the figures are on more than one row');
      assert.ok(strip.height >= 60 && strip.height <= 72, `${where}: the strip is ${strip.height}px tall`);
      assert.ok(strip.left <= head.viewLeft + 1 && strip.right >= head.viewRight - 1, where + ': the strip does not span the body');
    }
  }
  await assertSound(app.page, 'Recurring at 2000px');
  await app.page.setViewport(DESKTOP.width, DESKTOP.height);
}));

// ── Where the list starts ─────────────────────────────────────────────────────

// The most there may be, in px, between the top of the body and the first row
// of the list. Each is under what the screen took before 0.41 (in brackets).
// Transactions has the words over its columns before the first row since 0.43 (about 36px), from 1280px.
const FILLED = { transactions: 208 /* 228 */, accounts: 195 /* 353 */, budget: 235 /* 289 */, recurring: 170 /* 262 */, payees: 180 /* about 370 */, categories: 180 /* 232 */, insights: 160 /* 158 */ };
const EMPTY = { transactions: 140 /* 181 */, accounts: 160 /* 302 */, budget: 130 /* 152 */, recurring: 170 /* 262 */, goals: 115 /* 171 */, payees: 85 /* 125 */, insights: 126 /* 125 */ };

test('the list starts near the top of the body at 1280px and at 2000px, with rows and with none', attempt(() => app, async () => {
  for (const size of [WIDTHS[0], WIDTHS[3]]) {
    for (const [one, limits, state] of [[app, FILLED, 'with rows'], [bare, EMPTY, 'empty']]) {
      for (const [key, most] of Object.entries(limits)) {
        const head = await at(one, size, key);
        assert.ok(head.offset !== null, `${key} ${state} at ${size[0]}px: nothing is listed`);
        assert.ok(head.offset <= most, `${key} ${state} at ${size[0]}px: the first row is ${head.offset}px down, more than ${most}px`);
      }
    }
  }
  await app.page.setViewport(DESKTOP.width, DESKTOP.height);
  await bare.page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('an empty list is one line with what to do about it beside the words, and the button opens the form', attempt(() => bare, async () => {
  const page = bare.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  for (const [key, words, opens] of [['accounts', 'Add account', '#accForm, .acc-form'], ['goals', 'New goal', '#view form, #view .goal-form'], ['payees', 'New payee', '#payForm']]) {
    await bare.open(key);
    await bare.idle();
    const empty = await page.eval(`(() => { const n = document.querySelector('#view .empty'); if (n === null) return null; const b = n.querySelector('button');
      return { height: Math.round(n.getBoundingClientRect().height), words: b === null ? '' : b.textContent.trim() }; })()`);
    assert.ok(empty !== null, key + ': no empty state');
    assert.equal(empty.words, words, key);
    assert.ok(empty.height <= 60, `${key}: the empty state is ${empty.height}px tall`);
    await assertSound(page, key + ', empty');
    await page.click('#view .empty button');
    await page.locate(opens);
    await bare.idle();
    await assertSound(page, key + ', empty, form open');
    await page.press('Escape');
  }
}));

// ── The kind of a row ─────────────────────────────────────────────────────────

test('every row of Transactions and of Recurring says its kind: a marker on its tile, named for a screen reader', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('transactions');
  await app.idle();
  const marks = () => page.eval(`(() => { const rows = [...document.querySelectorAll('#view .row')].filter(r => r.querySelector('.chip.kinded, .chip') !== null && r.closest('#txList, .rec-all, details') !== null);
    return { rows: rows.length, kinds: [...document.querySelectorAll('#txKind option')].map(o => o.textContent.trim()),
      marks: rows.map(r => { const m = r.querySelector('.kind-mark'); if (m === null) return null; const b = m.getBoundingClientRect();
        return { name: m.getAttribute('aria-label'), role: m.getAttribute('role'), title: m.getAttribute('title'), size: Math.round(b.width) + 'x' + Math.round(b.height), icons: r.querySelectorAll('.chip.kinded > svg').length, inside: m.querySelector('svg') !== null }; }) }; })()`);
  const list = await marks();
  assert.ok(list.rows >= 5, 'the sample month has rows');
  for (const mark of list.marks) {
    assert.ok(mark !== null, 'a row has no kind marker');
    assert.equal(mark.role, 'img');
    assert.ok(list.kinds.includes(mark.name), `"${mark.name}" is not one of the server's kinds (${list.kinds.join(', ')})`);
    assert.equal(mark.title, mark.name);
    assert.equal(mark.size, '20x20');
    // The category's own icon is still there, beside the kind's.
    assert.equal(mark.icons, 1);
    assert.equal(mark.inside, true);
  }
  // The sample month has spending, income and a transfer: three different markers.
  assert.ok(new Set(list.marks.map(mark => mark.name)).size >= 3, [...new Set(list.marks.map(mark => mark.name))].join(', '));
  await assertSound(page, 'Transactions, kind markers');
  await page.setMedia({ dark: true });
  await assertSound(page, 'Transactions, kind markers, dark');
  await page.setMedia({ dark: false });

  await app.open('recurring');
  await app.idle();
  await page.click('#view details > summary');
  const set = await page.eval(`[...document.querySelectorAll('#view details .row')].map(r => r.querySelector('.kind-mark')?.getAttribute('aria-label') ?? null)`);
  assert.ok(set.length >= 3 && set.every(name => typeof name === 'string' && name !== ''), JSON.stringify(set));
}));

// ── Insights over days ────────────────────────────────────────────────────────

// What Insights shows for the period in front. Runs in the page.
function insightsNow() {
  const view = document.getElementById('view');
  const card = key => view.querySelector(`section.ins[data-card="${key}"]`);
  const columns = key => (card(key) === null ? [] : [...card(key).querySelector('.ins-chart')?.querySelectorAll('.ins-col') ?? []]);
  return {
    sub: view.querySelector('.ph .sub')?.textContent.trim() ?? '',
    pressed: [...view.querySelectorAll('.ins-spans button[aria-pressed="true"]')].map(b => b.dataset.span),
    spans: [...view.querySelectorAll('.ins-spans button')].map(b => b.textContent.trim()),
    cards: [...view.querySelectorAll('section.ins')].map(s => s.dataset.card),
    earning: columns('earning').map(c => c.querySelector('.ins-x').textContent.trim()),
    bars: columns('earning').reduce((n, c) => n + [...c.querySelectorAll('.ins-bar')].filter(b => b.getBoundingClientRect().height > 0.5).length, 0),
    earningNeeds: card('earning')?.querySelector('.ins-needs')?.textContent.trim() ?? '',
    worth: columns('worth').length,
    worthBars: columns('worth').reduce((n, c) => n + [...c.querySelectorAll('.ins-bar')].filter(b => b.getBoundingClientRect().height > 0.5).length, 0),
    stack: card('groups') === null ? 0 : card('groups').querySelectorAll('.ins-srow').length,
    groupsNeeds: card('groups')?.querySelector('.ins-needs')?.textContent.trim() ?? '',
    changes: card('changes')?.querySelector('.ins-needs')?.textContent.trim() ?? '',
    changesLists: card('changes') === null ? 0 : card('changes').querySelectorAll('.list, .ins-none').length,
    lines: [...view.querySelectorAll('section.ins .ins-line')].map(p => p.textContent.trim()),
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    words: view.innerText,
  };
}

// The stand-in's today is Tuesday 15 December 2026.
const SHORT = [
  ['7d', 'Last 7 days', 7, '9 Dec to 15 Dec 2026, in GBP, day by day. Today, 15 Dec, is not over.'],
  ['last_week', 'Last week', 7, '7 Dec to 13 Dec 2026, in GBP, day by day.'],
  ['30d', 'Last 30 days', 5, '16 Nov to 15 Dec 2026, in GBP, week by week (Monday to Sunday). Today, 15 Dec, is not over.'],
  ['last_month', 'Last month', 6, '1 Nov to 30 Nov 2026, in GBP, week by week (Monday to Sunday).'],
];

test('Insights offers seven periods, and each of the four short ones draws every card with figures that make sense', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('insights');
  await app.idle();
  const start = await page.call(insightsNow);
  assert.deepEqual(start.spans, ['Last 7 days', 'Last week', 'Last 30 days', 'Last month', 'Last 6 months', 'Last 12 months', 'This year']);
  assert.deepEqual(start.pressed, ['6m']);
  const charted = [];
  for (const [span, label, pieces, sub] of SHORT) {
    await page.click(`.ins-spans [data-span="${span}"]`);
    await page.waitFor(`document.querySelector('.ins-spans [data-span="${span}"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('section.ins').length === 6`, { message: label + ' to be drawn' });
    await app.idle();
    const now = await page.call(insightsNow);
    if (now.earningNeeds === '') charted.push(span);
    assert.deepEqual(now.pressed, [span], label);
    assert.equal(now.sub, sub, label);
    assert.deepEqual(now.cards, ['earning', 'groups', 'changes', 'people', 'worth', 'debt'], label);
    // Net worth: one column for each day, or each week, none missing, and a bar in every one.
    assert.equal(now.worth, pieces, label + ': net worth has a column for each piece');
    assert.equal(now.worthBars, pieces, label + ': net worth has a bar in every column');
    // Income and spending: a named column for each piece with bars in it, or, when the period has
    // neither, a sentence that says so. Never a chart of empty columns.
    if (now.earningNeeds === '') {
      assert.equal(now.earning.length, pieces, `${label}: ${now.earning.join(' | ')}`);
      assert.ok(now.earning.every(name => name !== ''), label);
      assert.ok(now.bars >= 1, `${label}: a chart with no bars`);
      assert.match(now.lines[0], new RegExp(`^Over (${pieces} days|the \\d+ days from \\d+ \\w+( \\d{4})? to \\d+ \\w+ \\d{4}): income \u00a3[\\d,]+, spending \u00a3[\\d,]+, left over \u2212?\u00a3[\\d,]+\\.$`), label);
    } else {
      assert.match(now.earningNeeds, /^(Nothing|No income or spending) was recorded in \d+ \w{3} to \d+ \w{3} 2026\.$/, label);
      assert.equal(now.earning.length, 0, label + ': a chart is drawn beside the sentence that says there is nothing');
    }
    // Spending by category: a bar for each piece, or, when nothing was spent in the period, a sentence that says so.
    if (now.groupsNeeds === '') assert.equal(now.stack, pieces, label + ': spending by category has a bar for each piece');
    else assert.deepEqual([now.groupsNeeds, now.stack], [`No spending has been recorded in these ${pieces === 7 ? 'days' : 'weeks'}.`, 0], label);
    assert.ok(now.lines.some(line => /^Net worth (rose|fell) by \u00a3[\d,]+ between \d+ \w{3} and (today, )?\d+ \w{3}, to \u00a3[\d,]+\.$/.test(line) || /^Net worth is the same as at/.test(line)), `${label}: ${now.lines.join(' / ')}`);
    // The card that compares months says so, and draws no list.
    assert.match(now.changes, /^This compares a month with the average of the months before it, so it needs a period of months\./, label);
    assert.equal(now.changesLists, 0, label);
    assert.equal(/NaN|undefined|Invalid|\[object|Infinity/.test(now.words), false, label);
    assert.equal(now.over, 0, label);
    await assertSound(page, 'Insights, ' + label);
  }
  // Each of them on a phone and in the dark: nothing pushed sideways, every control still 44px.
  await page.setViewport(PHONE.width, PHONE.height);
  await page.setMedia({ dark: true });
  for (const [span, label] of SHORT) {
    await page.click(`.ins-spans [data-span="${span}"]`);
    await page.waitFor(`document.querySelector('.ins-spans [data-span="${span}"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('section.ins').length === 6`, { message: label + ' to be drawn on a phone' });
    await app.idle();
    assert.equal((await page.call(insightsNow)).over, 0, label + ' on a phone');
    // The periods are one row that scrolls sideways there: the one in use is in sight.
    assert.equal(await page.eval(`(() => { const row = document.querySelector('.ins-spans').getBoundingClientRect(), on = document.querySelector('.ins-spans [aria-pressed="true"]').getBoundingClientRect();
      return on.left >= row.left - 1 && on.right <= row.right + 1; })()`), true, label + ': the chosen period is scrolled out of sight');
    await assertSound(page, 'Insights, ' + label + ', phone, dark');
  }
  await page.setMedia({ dark: false });
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  // The sample book has income and spending in three of the four: those draw their charts.
  assert.deepEqual(charted, ['last_week', '30d', 'last_month']);
  // Back to months: the card that compares months compares again.
  await page.click('.ins-spans [data-span="6m"]');
  await page.waitFor(`document.querySelector('.ins-spans [data-span="6m"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('section.ins').length === 6`, { message: 'six months to be drawn again' });
  await app.idle();
  const back = await page.call(insightsNow);
  assert.equal(back.changes.startsWith('This compares a month'), false);
  assert.match(back.sub, /^\w{3} 2026 to Dec 2026, in GBP\. December is up to today, 15 Dec\.$/);
}));

test('a new book shows the empty state for a short period too, with the way to add a transaction beside the words', attempt(() => bare, async () => {
  const page = bare.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await bare.open('insights');
  await bare.idle();
  for (const [span, label] of SHORT) {
    await page.click(`.ins-spans [data-span="${span}"]`);
    await page.waitFor(`document.querySelector('.ins-spans [data-span="${span}"]')?.getAttribute('aria-pressed') === 'true'`, { message: label + ' to be chosen' });
    await bare.idle();
    assert.equal(await page.eval('document.querySelectorAll("section.ins").length'), 0, label);
    assert.equal(await page.eval('document.querySelector("#view .empty button")?.textContent.trim() ?? ""'), 'New transaction', label);
    await assertSound(page, 'Insights, empty, ' + label);
  }
}));

// ── The design review (0.42) ──────────────────────────────────────────────────

test('under 1440px the toolbar\u2019s other actions are their icons alone, each still 44px, named and with its words as a tooltip', attempt(() => app, async () => {
  const page = app.page;
  for (const [width, iconOnly] of [[768, true], [1100, true], [1280, true], [1440, false], [2000, false]]) {
    await page.setViewport(width, 900);
    await app.open('transactions');
    await app.idle();
    const acts = await page.eval(`[...document.querySelectorAll('.tx-act > button')].filter(b => b.getBoundingClientRect().width > 0).map(b => { const r = b.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), name: b.textContent.trim(), title: b.title, size: getComputedStyle(b).fontSize, icon: b.querySelector('svg') !== null }; })`);
    assert.equal(acts.length, 4, width + 'px');
    for (const act of acts) {
      assert.ok(act.name !== '' && act.title === act.name && act.icon, `${width}px: ${JSON.stringify(act)}`);
      assert.ok(act.w >= 44 && act.h >= 44, `${width}px: ${JSON.stringify(act)}`);
      assert.equal(act.size === '0px', iconOnly, `${width}px: ${JSON.stringify(act)}`);
      if (iconOnly) assert.equal(act.w, 44, `${width}px: ${JSON.stringify(act)}`);
    }
    await assertSound(page, 'Transactions at ' + width);
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('every amount is set in tabular figures, and each screen has at most one primary button', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  for (const key of ['home', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'goals', 'insights', 'payees', 'categories', 'settings']) {
    await app.open(key);
    await app.idle();
    const seen = await page.eval(`(() => { const view = document.getElementById('view'); const on = n => n.getBoundingClientRect().width > 0;
      const money = [...view.querySelectorAll('.amt, .big, .stat b, .strip dd b, .hero-side b, .head b, .bud-v, .ins-sv, td.n')].filter(on);
      return { money: money.length, loose: money.filter(n => !getComputedStyle(n).fontVariantNumeric.includes('tabular-nums')).map(n => n.className + ' ' + n.textContent.trim().slice(0, 20)),
        primary: [...view.querySelectorAll('button.primary')].filter(on).map(b => b.textContent.trim()),
        // the hierarchy has four members and no others: primary, secondary (no class), quiet (.link), destructive (.danger)
        odd: [...view.querySelectorAll('button.primary.danger, button.primary.link, button.link.danger')].length }; })()`);
    assert.deepEqual(seen.loose, [], key);
    assert.ok(seen.primary.length <= 1, `${key}: ${seen.primary.join(' | ')}`);
    assert.equal(seen.odd, 0, key);
    if (['home', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'payees'].includes(key)) assert.ok(seen.money > 0, key + ': no figure found');
  }
}));

test('Home leads with the month\u2019s figures; what needs attention stands beside them from 1280px and under them on a phone', attempt(() => app, async () => {
  const page = app.page;
  const boxes = () => page.eval(`(() => { const b = s => { const n = document.querySelector(s); if (n === null) return null; const r = n.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
    return { hero: b('.home-hero'), att: b('.home-att'), where: b('.home-where'), view: b('#view'), over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
  for (const width of [1280, 1440, 2000]) {
    await page.setViewport(width, 900);
    await app.open('home');
    await app.idle();
    const at = await boxes();
    assert.ok(at.hero !== null && at.att !== null && at.where !== null, width + 'px: the three cards are drawn');
    assert.ok(at.hero.top <= at.view.top + 60, `${width}px: the hero is ${at.hero.top - at.view.top}px down`);
    assert.ok(at.att.left >= at.hero.right && Math.abs(at.att.top - at.hero.top) <= 2, `${width}px: ${JSON.stringify(at)}`);
    // From 1500px (0.43) where the money went runs under both, the full width: no column ends long before the other.
    assert.ok(at.att.right <= at.view.right + 1 && (width >= 1500 ? at.where.right <= at.view.right + 1 && at.where.top >= Math.max(at.hero.bottom, at.att.bottom) : at.where.right <= at.hero.right + 1), `${width}px: ${JSON.stringify(at)}`);
    assert.equal(at.over, 0, width + 'px');
  }
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('home');
  await app.idle();
  const phone = await boxes();
  assert.ok(phone.hero.top < phone.att.top && phone.att.top < phone.where.top, JSON.stringify(phone));
  assert.equal(phone.over, 0);
  await assertSound(page, 'Home on a phone');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('Insights is two columns of cards at 2000px and one at 1280px; a chart\u2019s columns are never spread thin, and a week\u2019s label is never drawn over', attempt(() => app, async () => {
  const page = app.page;
  const shape = () => page.eval(`(() => { const cards = [...document.querySelectorAll('section.ins')].map(c => Math.round(c.getBoundingClientRect().left));
    const cols = [...document.querySelectorAll('.ins-col')].map(c => Math.round(c.getBoundingClientRect().width));
    const rows = [...document.querySelectorAll('.ins-srow')].map(r => { const l = r.querySelector('.ins-sl'), b = r.querySelector('.ins-sbar'); return Math.round(b.getBoundingClientRect().left - l.getBoundingClientRect().right); });
    const cut = [...document.querySelectorAll('.ins-sl')].filter(l => l.scrollWidth > l.clientWidth + 1).length;
    return { lefts: [...new Set(cards)].length, widest: Math.max(0, ...cols), gaps: rows, cut, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
  for (const [width, columns] of [[1280, 1], [2000, 2]]) {
    await page.setViewport(width, 1000);
    await app.open('insights');
    for (const span of ['6m', '30d']) {
      await page.click(`.ins-spans [data-span="${span}"]`);
      await page.waitFor(`document.querySelector('.ins-spans [data-span="${span}"]')?.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('section.ins').length === 6`, { message: span + ' to be drawn' });
      await app.idle();
      const now = await shape();
      assert.equal(now.lefts, columns, `${width}px ${span}`);
      assert.ok(now.widest <= 96, `${width}px ${span}: a column is ${now.widest}px wide`);
      assert.ok(now.gaps.length > 0 && now.gaps.every(gap => gap >= 8), `${width}px ${span}: a bar starts ${Math.min(...now.gaps)}px from its label`);
      assert.equal(now.cut, 0, `${width}px ${span}`);
      assert.equal(now.over, 0, `${width}px ${span}`);
    }
    await page.click('.ins-spans [data-span="6m"]');
    await app.idle();
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('on a phone the first payee is in the first screen, with the three summaries after the list', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('payees');
  await app.idle();
  const at = await page.eval(`(() => { const t = s => Math.round(document.querySelector(s).getBoundingClientRect().top); return { row: t('#payList .row'), list: t('#payList'), cards: t('#payTop .pay-cards'), view: t('#view') }; })()`);
  assert.ok(at.row - at.view <= 260, `the first payee is ${at.row - at.view}px down`);
  assert.ok(at.cards > at.list, JSON.stringify(at));
  await assertSound(page, 'Payees on a phone');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('a toast is never over the More sheet\u2019s tiles on a phone', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('home');
  await page.eval(`(async () => { const ui = await import(new URL('core/ui.js', document.baseURI).href + '?v=' + LEDGER_VERSION); ui.showMsg('A toast for the test'); })()`);
  await app.toast('A toast for the test');
  await page.click('#moreToggle');
  await page.locate('#moreGrid [data-section="settings"]');
  const hit = await page.eval(`[...document.querySelectorAll('#moreGrid button')].map(b => { const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return top !== null && (top === b || b.contains(top)); })`);
  assert.ok(hit.length >= 4 && hit.every(Boolean), JSON.stringify(hit));
  await page.press('Escape');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));
