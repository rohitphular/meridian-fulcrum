// One head on every screen (0.41), end to end in a real browser against the
// stand-in: the main button shares the title's row, the controls under it are
// one row, the figures are one strip, the list starts near the top, every row
// says its kind, and Insights draws each of its insights over each of its four short periods.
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
  const reach = [...view.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter(node => seen(node) && !node.disabled && node.closest('.how-i') === null);   // (the "i" is a part of the title, 0.99)
  const list = document.getElementById('payList');
  const first = [...(list !== null && seen(list) && list.children.length > 0 ? list : view).querySelectorAll('.row, .cat-h, .bud, .empty, .ins-head, .goals .card')].filter(seen)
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

const MAIN = { transactions: 'New transaction', accounts: 'New account', recurring: 'New recurring transaction', goals: 'New goal', payees: 'New payee', beneficiaries: 'New beneficiary', projects: 'New project' };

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

test('on a phone the main button is an icon beside the title (New transaction is the dock\u2019s), and nothing is pushed sideways', attempt(() => app, async () => {
  for (const key of Object.keys(MAIN)) {
    const head = await at(app, [PHONE.width, PHONE.height], key);
    assert.equal(head.over, 0, key);
    // (An empty screen keeps the button with its words, beside the sentence that says so: goals has none here.)
    if (key === 'goals') assert.ok(head.main === null || head.main.right - head.main.left === 0 || head.main.right <= head.viewRight + 1);
    else if (key === 'transactions') assert.ok(head.main === null || head.main.right - head.main.left === 0, 'the dock has it');
    else {
      assert.ok(head.main.top < head.h1.bottom && head.main.left >= head.h1.left && head.main.right <= head.viewRight + 1, key + ': the button is not beside the title');
      assert.equal(head.main.first, true, key);
    }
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
      assert.ok(bar.right <= head.viewRight + 1, where + ': the toolbar runs past the body');
      assert.equal(head.over, 0, where);
      // (Insights has two dropdowns since 0.46, which insight and over which period, so it keeps the one rule too.)
      assert.ok(spread(bar.tops) <= 2, `${where}: the toolbar's controls are on more than one line (${bar.tops.join(', ')})`);
      assert.ok(bar.height <= 48, `${where}: the toolbar is ${bar.height}px tall`);
    }
  }
  // Transactions: the kind and the search from the left edge, the three other actions from the right edge.
  await app.page.setViewport(2000, 1100);
  await app.open('transactions');
  const ends = await app.page.eval(`(() => { const v = document.getElementById('view').getBoundingClientRect(); const b = s => document.querySelector(s).getBoundingClientRect();
    return { left: Math.round(b('#txKind').left - v.left), right: Math.round(v.right - b('.tx-act [data-mode="select"]').right), search: Math.round(b('.tools .search').width),
      words: [...document.querySelectorAll('.tools-r button')].filter(n => n.getBoundingClientRect().width > 0).map(n => n.textContent.trim()) }; })()`);
  assert.deepEqual(ends.words, ['Import statement', 'Export', 'Select']);
  assert.ok(ends.left <= 1 && ends.right <= 1, JSON.stringify(ends));
  assert.ok(ends.search > 300 && ends.search <= 520, 'the search grows with the window, to a readable length: ' + ends.search);
  // Categories: the types from the left edge, then the search; the button that folds every category at the right edge (0.55).
  await app.open('categories');
  const cat = await app.page.eval(`(() => { const v = document.getElementById('view').getBoundingClientRect(); const b = s => document.querySelector(s).getBoundingClientRect();
    return { left: Math.round(b('#catKinds').left - v.left), search: Math.round(b('.tools .search').left - b('#catKinds').right), right: Math.round(v.right - b('#catFold').right), kinds: document.querySelectorAll('#catKinds button').length }; })()`);
  assert.ok(cat.left <= 1 && cat.search > 0 && cat.right <= 3 && cat.kinds >= 4, JSON.stringify(cat));
  await app.page.setViewport(DESKTOP.width, DESKTOP.height);
}));

// Insights' two dropdowns are one row at every width, a phone included, and stay one row when a scrollbar takes
// 15px of the window (0.46): the seven period pills that wrapped under 1500px are gone.
test('Insights: Show and Period are one row at 375, 768, 1100, 1280, 1500 and 2000px, with or without a scrollbar’s 15px', attempt(() => app, async () => {
  const page = app.page;
  for (const width of [375, 768, 1100, 1280, 1500, 2000]) {
    for (const less of [0, 15]) {
      await page.setViewport(width - less, 900);
      await app.open('insights');
      await app.idle();
      const now = await page.eval(`(() => { const box = s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) }; };
        const bar = document.querySelector('.tools.ins-tools');
        return { wide: document.documentElement.clientWidth, over: document.documentElement.scrollWidth - document.documentElement.clientWidth, show: box('#insView'), period: box('#insSpan'), bar: box('.tools.ins-tools'),
          selects: bar.querySelectorAll('select').length, buttons: bar.querySelectorAll('button').length, labels: [...bar.querySelectorAll('label > span')].map(n => n.textContent.trim()),
          periods: [...document.querySelectorAll('#insSpan option')].map(o => o.textContent.trim()), view: Math.round(document.getElementById('view').getBoundingClientRect().right) }; })()`);
      const where = `Insights at ${width - less}px`;
      assert.deepEqual([now.selects, now.buttons, now.labels], [2, 0, ['Show', 'Period']], where);
      assert.deepEqual(now.periods, ['Last 7 days', 'Last week', 'Last 30 days', 'Last month', 'Last 6 months', 'Last 12 months', 'This year'], where);
      // Round 5: under 480px the two stand one over the other, each as wide as the screen, so what each shows is read whole.
      if (now.wide < 480) assert.ok(now.period.top >= now.show.top + now.show.height && Math.abs(now.show.width - now.period.width) <= 1, `${where}: the two dropdowns are not one over the other (${now.show.top}, ${now.period.top})`);
      else {
        assert.ok(Math.abs(now.show.top - now.period.top) <= 1, `${where}: the two dropdowns are on two rows (${now.show.top}, ${now.period.top})`);
        assert.ok(now.show.right <= now.period.left, `${where}: the dropdowns overlap`);
      }
      assert.ok(now.period.right <= Math.min(now.wide, now.view) + 1 && now.over === 0, `${where}: the row runs past the screen (${now.period.right} of ${now.wide})`);
      assert.ok(now.show.height >= 44 && now.period.height >= 44, `${where}: a dropdown is under 44px tall`);
      assert.ok(now.show.width >= 120 && now.period.width >= 120, `${where}: a dropdown is too narrow to read (${now.show.width}, ${now.period.width})`);
      assert.ok(now.bar.height <= (now.wide < 480 ? 100 : width < 720 ? 76 : 48), `${where}: the toolbar is ${now.bar.height}px tall`);
    }
  }
  // How the keyboard moves in a chart is for a screen reader only: tied to the chart, and not on the page.
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('insights');
  await app.idle();
  const keys = await page.eval(`(() => { const p = document.getElementById('insKeys'), r = p.getBoundingClientRect(); return { words: p.textContent.trim(), width: Math.round(r.width), height: Math.round(r.height),
    tied: document.querySelector('#insChart svg').getAttribute('aria-describedby'), clipped: getComputedStyle(p).clipPath, hint: document.querySelectorAll('.ins-keys').length }; })()`);
  assert.deepEqual(keys, { words: 'Arrow keys move between the marks, Enter opens one, Escape goes back.', width: 1, height: 1, tied: 'insKeys', clipped: 'inset(50%)', hint: 0 });
}));

// A figure is its label, its value and at most one short note under it (0.46), so a strip with notes is three lines: 84px at most.
test('from 1280px up the figures are one strip of one row, no taller than 84px: Accounts, Budget, Recurring and Debts', attempt(() => app, async () => {
  for (const size of WIDTHS) {
    for (const [key, items] of [['accounts', 4], ['budget', 4], ['recurring', 3], ['debts', 4]]) {
      const head = await at(app, size, key);
      const where = `${key} at ${size[0]}px`;
      assert.equal(head.strips.length, 1, where + ': one strip');
      const strip = head.strips[0];
      assert.equal(strip.items, items, where);
      assert.ok(spread(strip.tops) <= 1, where + ': the figures are on more than one row');
      assert.ok(strip.height >= 60 && strip.height <= 84, `${where}: the strip is ${strip.height}px tall`);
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
// Since 0.46 Budget, Recurring and Payees have that row of headings too, and the disclosure ("How this is worked out",
// one 44px line) stands between the figures and the list in place of the paragraphs that used to.
const FILLED = { transactions: 208 /* 228 */, accounts: 230 /* since 1.0 a group's title is a 44px button that opens it, 228; 353 before 0.41; a group's title is the shared card header since 0.46; since 0.48 the strip is the 82px of every other screen's (it was 66px), so 218 */, budget: 306 /* since 0.99 the list has a title with Open all; 289 before 0.41; since 0.46 the strip has a note line, the disclosure follows it and the list has its row of headings */, recurring: 262 /* the title of its first group, 0.99 */, payees: 225 /* about 370 */, categories: 230 /* 232; every column starts at the same height since 0.46; since 0.55 the first subcategory stands under its category's heading, which is the first line of the list, 56px above it */, insights: 190 };
const EMPTY = { transactions: 140 /* 181 */, accounts: 180 /* 302; 169 since the strip is 82px on every screen (0.48) */, budget: 135 /* 152; since 0.62 the title row has its two 44px buttons, 131 */, recurring: 170 /* 262 */, goals: 115 /* 171 */, payees: 85 /* 125 */, insights: 190 };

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

test('an empty list is one line of words; what to do about it is the main button beside the title, said once, and it opens the form', attempt(() => bare, async () => {
  const page = bare.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  for (const [key, words, opens] of [['accounts', 'New account', '#accForm, .acc-form'], ['goals', 'New goal', '#view form, #view .goal-form'], ['payees', 'New payee', '#payForm']]) {
    await bare.open(key);
    await bare.idle();
    // Round 5: the head's main button is the one next action; the empty line does not show a second one with the same words.
    const empty = await page.eval(`(() => { const n = document.querySelector('#view .empty'); if (n === null) return null; const b = document.querySelector('#view .ph-acts button.primary');
      return { height: Math.round(n.getBoundingClientRect().height), words: b === null ? '' : b.textContent.trim(), shown: [...n.querySelectorAll('button')].filter(x => x.getBoundingClientRect().width > 0).length }; })()`);
    assert.ok(empty !== null, key + ': no empty state');
    assert.equal(empty.words, words, key);
    assert.equal(empty.shown, 0, key + ': the empty line repeats the main button');
    assert.ok(empty.height <= 60, `${key}: the empty state is ${empty.height}px tall`);
    await assertSound(page, key + ', empty');
    await page.click('#view .ph-acts button.primary');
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

// What Insights shows for the insight and the period in front. Runs in the page.
function insightsNow() {
  const view = document.getElementById('view');
  const host = document.getElementById('insChart');
  const svg = host === null ? null : host.querySelector('svg');
  const card = view.querySelector('.ins-chart');
  return {
    pressed: [...view.querySelectorAll('#insSpan')].map(select => select.value),
    spans: [...view.querySelectorAll('#insSpan option')].map(o => o.textContent.trim()),
    views: [...view.querySelectorAll('#insView option')].map(o => o.textContent.trim()),
    sub: view.querySelector('.ph .sub')?.textContent.trim() ?? '',
    finding: view.querySelector('#insTitle')?.textContent.trim() ?? '',
    kind: svg === null ? '' : [...svg.classList].find(name => /^ch-(xy|hbar|donut)$/.test(name)) ?? '',
    marks: svg === null ? 0 : svg.querySelectorAll('.ch-mark').length,
    drawn: svg === null ? 0 : [...svg.querySelectorAll('.ch-bar, .ch-dot')].filter(b => b.getBoundingClientRect().height > 0.5).length,
    chartHeight: svg === null ? 0 : Math.round(svg.getBoundingClientRect().height),
    chartOver: svg === null || card === null ? 0 : Math.max(0, Math.round(svg.getBoundingClientRect().right - card.getBoundingClientRect().right)),
    none: view.querySelector('.ins-chart .empty')?.textContent.trim() ?? '',
    rows: view.querySelectorAll('#insTable tbody tr').length,
    strip: view.querySelectorAll('.ins-strip .strip-i').length,
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    words: view.innerText,
  };
}

// The insight called `label` is chosen in the dropdown and drawn.
async function showInsight(one, label) {
  if (await one.page.eval(`document.querySelector('#insView').selectedOptions[0].textContent.trim() !== ${JSON.stringify(label)}`)) await one.page.choose('#insView', label);
  await one.page.waitFor(`document.querySelector('#insView')?.selectedOptions[0].textContent.trim() === ${JSON.stringify(label)} && document.querySelector('#insChart svg, #insBody .empty, #view .empty') !== null`, { message: label + ' to be drawn' });
  await one.idle();
}

// The period `span` is pressed and drawn.
async function showSpan(one, span, label) {
  if (await one.page.eval(`document.querySelector('#insSpan').value !== '${span}'`)) await one.page.choose('#insSpan', span);
  await one.page.waitFor(`document.querySelector('#insSpan')?.value === '${span}' && document.querySelector('.ins-wait') === null && document.querySelector('#insChart svg, #insBody .empty, #view .empty') !== null`, { message: label + ' to be drawn' });
  await one.idle();
}

// The stand-in's today is Tuesday 15 December 2026.
const SHORT = [
  ['7d', 'Last 7 days', 7, '9 Dec to 15 Dec 2026, in GBP, day by day. Today, 15 Dec, is not over.'],
  ['last_week', 'Last week', 7, '7 Dec to 13 Dec 2026, in GBP, day by day.'],
  ['30d', 'Last 30 days', 5, '16 Nov to 15 Dec 2026, in GBP, week by week (Monday to Sunday). Today, 15 Dec, is not over.'],
  ['last_month', 'Last month', 6, '1 Nov to 30 Nov 2026, in GBP, week by week (Monday to Sunday).'],
];
const INSIGHTS = ['Spending by category', 'Income and spending over time', 'Where the money went', 'By beneficiary', 'Top payees', 'Net worth over time', 'Debt', 'What changed'];

test('Insights offers nine insights and seven periods, and each of the four short periods draws every insight with figures that make sense', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('insights');
  await showInsight(app, INSIGHTS[0]);
  await showSpan(app, '6m', 'six months');
  const start = await page.call(insightsNow);
  assert.deepEqual(start.spans, ['Last 7 days', 'Last week', 'Last 30 days', 'Last month', 'Last 6 months', 'Last 12 months', 'This year']);
  assert.deepEqual(start.views, [...INSIGHTS.slice(0, 2), 'Year in review', ...INSIGHTS.slice(2)]);   // the review has years only (0.87)
  assert.deepEqual(start.pressed, ['6m']);
  for (const [span, label, pieces, sub] of SHORT) {
    await showSpan(app, span, label);
    for (const name of INSIGHTS) {
      await showInsight(app, name);
      const now = await page.call(insightsNow);
      const where = `${name}, ${label}`;
      assert.deepEqual(now.pressed, [span], where);
      assert.equal(now.sub, sub, where);
      // One finding, and either its chart with its table or a sentence that says why there is none. Never an empty chart.
      assert.ok(now.finding !== '', where + ': no heading');
      if (now.none === '') {
        assert.ok(now.finding.length > 10 && /\d/.test(now.finding), `${where}: no finding with a number in it: ${now.finding}`);
        assert.ok(now.marks >= 1 && now.drawn >= 1, `${where}: a chart with nothing in it (${now.marks} marks, ${now.drawn} drawn)`);
        assert.ok(now.rows >= 1, where + ': no table under the chart');
        assert.ok(now.strip >= 2 && now.strip <= 4, `${where}: ${now.strip} figures in the strip`);
        assert.ok(now.chartHeight >= 220, `${where}: the chart is ${now.chartHeight}px tall`);
        assert.equal(now.chartOver, 0, where + ': the chart is wider than its card');
        // Over time, there is a mark for each day or each week of the period, none missing.
        if (now.kind === 'ch-xy') assert.equal(now.marks, pieces, where + ': a mark for each piece of the period');
      } else assert.ok(now.none.length > 20 && now.rows === 0, `${where}: ${now.none}`);
      assert.equal(/NaN|undefined|Invalid|\[object|Infinity|null/.test(now.words), false, where);
      assert.equal(now.over, 0, where);
    }
    await assertSound(page, 'Insights, ' + label);
  }
  // Each of them on a phone and in the dark: nothing pushed sideways, every control still 44px, the chart never cut.
  await page.setViewport(PHONE.width, PHONE.height);
  await page.setMedia({ dark: true });
  for (const [span, label] of SHORT) {
    await showSpan(app, span, label + ' on a phone');
    for (const name of [INSIGHTS[1], INSIGHTS[5], INSIGHTS[3], INSIGHTS[0]]) {
      await showInsight(app, name);
      const now = await page.call(insightsNow);
      assert.equal(now.over, 0, `${name}, ${label} on a phone`);
      assert.equal(now.chartOver, 0, `${name}, ${label} on a phone: the chart is wider than its card`);
      if (now.none === '') assert.ok(now.chartHeight >= 220, `${name}, ${label} on a phone: the chart is ${now.chartHeight}px tall`);
    }
    // The period is a dropdown beside the first there too (0.46): both in one row, both inside the screen, both 44px.
    assert.equal(await page.eval(`(() => { const a = document.querySelector('#insView').getBoundingClientRect(), b = document.querySelector('#insSpan').getBoundingClientRect();
      return (document.documentElement.clientWidth < 480 ? b.top >= a.bottom : Math.abs(a.top - b.top) <= 1 && a.right <= b.left) && b.right <= document.documentElement.clientWidth && a.height >= 44 && b.height >= 44 && document.querySelector('#insSpan').value === ${JSON.stringify(span)}; })()`), true, label + ': the two dropdowns are not one row');
    await assertSound(page, 'Insights, ' + label + ', phone, dark');
  }
  await page.setMedia({ dark: false });
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  // Back to months.
  await showSpan(app, '6m', 'six months again');
  await showInsight(app, INSIGHTS[0]);
  const back = await page.call(insightsNow);
  assert.match(back.sub, /^\w{3} 2026 to Dec 2026, in GBP\. December is up to today, 15 Dec\.$/);
  assert.equal(back.kind, 'ch-hbar');
}));

test('a new book shows the empty state for every insight and a short period too, with the way to add a transaction beside the words', attempt(() => bare, async () => {
  const page = bare.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await bare.open('insights');
  await bare.idle();
  for (const [span, label] of SHORT) {
    await showSpan(bare, span, label);
    assert.equal(await page.eval('document.querySelectorAll("#insChart, #insTable").length'), 0, label);
    assert.equal(await page.eval('document.querySelector("#view .empty button")?.textContent.trim() ?? ""'), 'New transaction', label);
    await assertSound(page, 'Insights, empty, ' + label);
  }
  for (const name of INSIGHTS) {
    await showInsight(bare, name);
    assert.equal(await page.eval('document.querySelectorAll("#insChart, #insTable").length'), 0, name);
    assert.ok((await page.eval('document.querySelector("#view .empty").textContent')).includes('Nothing to show yet.'), name);
    assert.equal(await page.eval('document.querySelectorAll("#insView option").length'), 9, name);
  }
  await showInsight(bare, INSIGHTS[0]);
  await showSpan(bare, '6m', 'six months');
}));

// ── The design review (0.42) ──────────────────────────────────────────────────

test('under 1440px the toolbar\u2019s other actions are their icons alone, each still 44px, named and with its words as a tooltip', attempt(() => app, async () => {
  const page = app.page;
  for (const [width, iconOnly] of [[768, true], [1100, true], [1280, true], [1440, false], [2000, false]]) {
    await page.setViewport(width, 900);
    await app.open('transactions');
    await app.idle();
    const acts = await page.eval(`[...document.querySelectorAll('.tx-act button')].filter(b => b.getBoundingClientRect().width > 0).map(b => { const r = b.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), name: b.textContent.trim(), title: b.title, size: getComputedStyle(b).fontSize, icon: b.querySelector('svg') !== null }; })`);
    assert.equal(acts.length, 3, width + 'px');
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
  await app.visit(['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings'], async (name, key) => {
    await app.idle();
    const seen = await page.eval(`(() => { const view = document.getElementById('view'); const on = n => n.getBoundingClientRect().width > 0;
      const money = [...view.querySelectorAll('.amt, .big, .stat b, .strip dd b, .hero-side b, .head b, .bud-v, .ins-sv, td.n')].filter(on);
      return { money: money.length, loose: money.filter(n => !getComputedStyle(n).fontVariantNumeric.includes('tabular-nums')).map(n => n.className + ' ' + n.textContent.trim().slice(0, 20)),
        primary: [...view.querySelectorAll('button.primary')].filter(on).map(b => b.textContent.trim()),
        // the hierarchy has four members and no others: primary, secondary (no class), quiet (.link), destructive (.danger)
        odd: [...view.querySelectorAll('button.primary.danger, button.primary.link, button.link.danger')].length }; })()`);
    assert.deepEqual(seen.loose, [], name);
    assert.ok(seen.primary.length <= 1, `${name}: ${seen.primary.join(' | ')}`);
    assert.equal(seen.odd, 0, name);
    if (['home', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'payees'].includes(key)) assert.ok(seen.money > 0, name + ': no figure found');
  });
}));

test('Home leads with two boxes of one size, side by side from 1100px and one under the other below that; the cards follow under both', attempt(() => app, async () => {
  const page = app.page;
  const boxes = () => page.eval(`(() => { const b = s => { const n = document.querySelector(s); if (n === null) return null; const r = n.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
    return { head: b('#view .ph') ?? b('#view h1'), safe: b('.home-safe'), debt: b('.home-debt'), hero: b('.home-hero'), tiles: b('.home-tiles'), low: b('.home-low'), view: b('#view'), over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      cut: [...document.querySelectorAll('.home-safe b, .home-safe small, .home-debt b, .home-top b, .home-top small, .ht-l')].filter(n => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline').map(n => n.textContent) }; })()`);
  for (const width of [1100, 1280, 1440, 1600, 2000]) {
    await page.setViewport(width, 900);
    await app.open('home');
    await app.idle();
    const at = await boxes(), where = `${width}px: ${JSON.stringify(at)}`;
    // Safe to spend and debt progress stand over them on this month (0.92), in the same two columns.
    assert.ok(at.safe.top <= at.head.top + 60 && at.hero.top >= at.safe.bottom && at.hero.top <= at.safe.bottom + 20 && at.safe.left === at.hero.left && Math.abs(at.safe.right - at.hero.right) <= 1 && Math.abs(at.debt.left - at.tiles.left) <= 1 && Math.abs(at.debt.right - at.view.right) <= 1, where);
    assert.ok(Math.abs(at.hero.top - at.tiles.top) <= 1 && Math.abs(at.hero.bottom - at.tiles.bottom) <= 1 && Math.abs((at.hero.right - at.hero.left) - (at.tiles.right - at.tiles.left)) <= 1, where);
    assert.ok(at.tiles.left > at.hero.right && Math.abs(at.tiles.right - at.view.right) <= 1 && at.low.top >= at.hero.bottom && Math.abs(at.low.right - at.view.right) <= 1, where);
    assert.deepEqual([at.over, at.cut], [0, []], where);
  }
  for (const width of [768, PHONE.width, 320]) {
    await page.setViewport(width, PHONE.height);
    await app.open('home');
    await app.idle();
    const at = await boxes(), where = `${width}px: ${JSON.stringify(at)}`;
    assert.ok(at.hero.bottom < at.tiles.top && at.tiles.bottom < at.low.top, where);
    assert.deepEqual([at.over, at.cut], [0, []], where);
    await assertSound(page, `Home at ${width}px`);
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('Insights: a breakdown has its table beside its chart from 1280px and under it below that; a chart over time always has the width to itself', attempt(() => app, async () => {
  const page = app.page;
  const shape = () => page.eval(`(() => { const box = s => { const n = document.querySelector(s); if (n === null) return null; const r = n.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width) }; };
    const svg = box('#insChart svg'), host = box('#insChart');
    const labels = [...document.querySelectorAll('#insChart svg .ch-x')].map(t => t.getBoundingClientRect()).sort((a, b) => a.left - b.left);
    return { chart: box('.ins-chart'), figs: box('.ins-figs'), svg, host, view: box('#view'),
      touching: labels.filter((r, i) => i > 0 && r.left < labels[i - 1].right - 0.5).length,
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
  await app.open('insights');
  await showSpan(app, '6m', 'six months');
  for (const [width, beside] of [[1024, false], [1280, true], [2000, true]]) {
    await page.setViewport(width, 1000);
    await showInsight(app, 'Spending by category');
    const split = await shape();
    const where = `${width}px`;
    if (beside) {
      assert.ok(split.figs.left >= split.chart.right && Math.abs(split.figs.top - split.chart.top) <= 1, `${where}: the table is not beside the chart ${JSON.stringify(split)}`);
      assert.ok(split.chart.width > split.figs.width, where + ': the chart is the wider of the two');
    } else assert.ok(split.figs.top >= split.chart.bottom && split.figs.left === split.chart.left, `${where}: the table is not under the chart`);
    assert.ok(split.figs.right <= split.view.right + 1 && split.svg.width <= split.host.width + 1, where);
    assert.equal(split.over, 0, where);
    for (const span of ['6m', '30d']) {
      await showSpan(app, span, span);
      await showInsight(app, 'Income and spending over time');
      const time = await shape();
      assert.ok(time.figs.top >= time.chart.bottom && time.figs.left === time.chart.left && time.figs.width === time.chart.width, `${where} ${span}: the table is not under the chart, as wide as it`);
      // The chart is drawn at the width its card has: its words are never stretched, and no two names under the axis touch.
      assert.ok(time.svg.width <= time.host.width + 1 && time.svg.width >= time.host.width - 2, `${where} ${span}: the chart is ${time.svg.width}px in a place of ${time.host.width}px`);
      assert.equal(time.touching, 0, `${where} ${span}: names under the axis run into each other`);
      assert.equal(time.over, 0, `${where} ${span}`);
    }
    await showSpan(app, '6m', 'six months');
  }
  await showInsight(app, 'Spending by category');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('on a phone the first payee is in the first screen, under the Show dropdown: the sums are views of their own, not cards over the list (0.55)', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('payees');
  await app.idle();
  const at = await page.eval(`(() => { const t = s => Math.round(document.querySelector(s).getBoundingClientRect().top); return { row: t('#payList .row'), list: t('#payList'), show: t('#payShow'), cards: document.querySelector('#view .pay-cards'), view: t('#view') }; })()`);
  assert.ok(at.row - at.view <= 280, `the first payee is ${at.row - at.view}px down`);   // (260 until 0.55: Show has a line of its own over the search)
  assert.ok(at.show < at.list && at.cards === null, JSON.stringify(at));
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
