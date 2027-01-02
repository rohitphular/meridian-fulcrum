// What the Insights e2e files share: reading the insight in front, choosing an
// insight and a period the way a person does, and comparing a figure on screen
// with one worked out from the sample files.
'use strict';
const assert = require('node:assert/strict');

const INSIGHTS = { categories: 'Spending by category', flow: 'Income and spending over time', year: 'Year in review', split: 'Where the money went', beneficiaries: 'By beneficiary', payees: 'Top payees', worth: 'Net worth over time', debt: 'Debt', changes: 'What changed' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = key => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

// A figure as the screen writes it ("£1,376", "−£887", "+£50") as a number.
const amount = text => { const digits = String(text).replace(/[^\d.\u2212-]/g, ''); return Number(digits.replace('\u2212', '-')); };
// The screen shows whole pounds: `text` is `value` to the nearest pound (a half may go either way).
function assertMoney(text, value, where) {
  assert.match(String(text), /^[+\u2212]?[\u00a3\u20b9][\d,]+$/, `${where}: "${text}" is not a figure in whole pounds`);
  assert.ok(Math.abs(amount(text) - value) <= 0.5 + 1e-6, `${where}: the screen says ${text}, the sample files come to ${value.toFixed(2)}`);
}
const sum = list => list.reduce((total, value) => total + value, 0);
const by = (rows, key) => { const out = new Map(); for (const row of rows) out.set(row[key], (out.get(row[key]) ?? 0) + row.amount); return out; };

// The levels below Insights that the page's trail names (0.55): none at the top of a view.
const LEVELS = "(l => (l.length < 3 ? [] : l.slice(1)))([...document.querySelectorAll('#view .ph .crumbs li')])";

// What the insight in front shows. Runs in the page.
function screen() {
  const view = document.getElementById('view');
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const svg = document.querySelector('#insChart svg');
  return {
    view: document.querySelector('#insView')?.value ?? '',
    span: document.querySelector('#insSpan')?.value ?? '',
    sub: text(view.querySelector('.ph .sub')),
    finding: text(document.getElementById('insTitle')),
    crumbs: (l => (l.length < 3 ? [] : l.slice(1)))([...view.querySelectorAll('.ph .crumbs li')]).map(text),   // the levels below Insights, as the page's trail names them (0.55)
    stats: Object.fromEntries([...view.querySelectorAll('.ins-strip .strip-i')].map(item => [text(item.querySelector('dt').firstChild), text(item.querySelector('dd b'))])),
    tabs: [...view.querySelectorAll('.ins-tabs button')].map(b => [text(b), b.getAttribute('aria-pressed')]),
    kind: svg === null ? '' : [...svg.classList].find(name => /^ch-(xy|hbar|donut)$/.test(name)).slice(3),
    marks: svg === null ? [] : [...svg.querySelectorAll('.ch-mark')].map(m => ({ key: m.dataset.mark, drill: m.dataset.drill, label: m.getAttribute('aria-label'), sel: m.classList.contains('sel'), stop: m.getAttribute('tabindex') })),
    head: [...view.querySelectorAll('#insTable thead th')].map(th => [text(th), th.getAttribute('aria-sort')]),
    rows: [...view.querySelectorAll('#insTable tbody tr')].map(tr => [...tr.children].map(text)),
    foot: [...view.querySelectorAll('#insTable tfoot tr > *')].map(text),
    selected: [...view.querySelectorAll('#insTable tbody tr.sel')].map(tr => tr.dataset.mark),
    none: text(view.querySelector('.ins-chart .empty p')),
    notes: [...view.querySelectorAll('.ph .how p')].map(node => node.textContent.replace(/\s+/g, ' ').trim()),
    tip: (() => { const tip = document.querySelector('.ch-tip'); return tip === null || tip.hidden ? '' : text(tip); })(),
    focus: document.activeElement === null ? '' : document.activeElement.id !== '' ? '#' + document.activeElement.id : document.activeElement.dataset?.mark !== undefined ? 'mark:' + document.activeElement.dataset.mark : document.activeElement.tagName,
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    wide: document.documentElement.clientWidth,
  };
}
// The helpers for one app: `front` gives the app the file is testing (it is started in the file's `before`).
function insightsScreen(front) {
  const now = (one = front()) => one.page.call(screen);
  // Drawn: the answer is on screen, and its chart is the width of its place (it is drawn again when the window changes).
  const drawn = `document.querySelector('#insChart svg, #view .empty') !== null && document.querySelector('.ins-wait') === null
    && (document.querySelector('#insChart svg') === null || Number(document.querySelector('#insChart svg').getAttribute('width')) === Math.floor(document.querySelector('#insChart').clientWidth))`;

  async function show(key, one = front()) {
    if (await one.page.eval(`document.querySelector('#insView').value !== '${key}'`)) await one.page.choose('#insView', INSIGHTS[key]);
    await one.page.waitFor(`document.querySelector('#insView')?.value === '${key}' && ${drawn}`, { message: INSIGHTS[key] + ' to be drawn' });
    await one.idle();
  }
  async function over(span, one = front()) {
    // The period is the second dropdown (0.46).
    if (await one.page.eval(`document.querySelector('#insSpan').value !== '${span}'`)) await one.page.choose('#insSpan', span);
    await one.page.waitFor(`document.querySelector('#insSpan')?.value === '${span}' && ${drawn}`, { message: span + ' to be drawn' });
    await one.idle();
  }
  // Up to the top of the insight in front, whatever was opened in it.
  async function top(one = front()) {
    for (let n = 0; n < 4 && await one.page.eval(`${LEVELS}.length > 0`); n++) {
      const depth = await one.page.eval(`${LEVELS}.length`);
      await one.page.click('#view .ph .crumbs li:nth-last-child(2) a');
      await one.page.waitFor(`${LEVELS}.length < ${depth}`, { message: 'a level to be left' });
    }
  }
  const opened = depth => front().page.waitFor(`${LEVELS}.length === ${depth} && document.querySelector('#insChart svg, #insBody .empty') !== null`, { message: `level ${depth} to be drawn` });
  // The middle of a mark of the chart, in the window.
  const markAt = key => front().page.eval(`(() => { const hit = document.querySelector('#insChart .ch-mark[data-mark=${JSON.stringify(key)}] .ch-hit'); hit.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = hit.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  // How often the screen itself asked for an insight. Since 0.52 the other insights of the period on screen are
  // asked for behind it, several in one request (core/prefetch.js): those are not the screen's own and are not counted.
  const asked = () => {
    const calls = front().calls('view_insight');
    return calls.filter(call => calls.filter(other => other.batch === call.batch && other.services === call.services).length === 1).length;
  };
  return { now, show, over, top, opened, markAt, asked };
}

module.exports = { INSIGHTS, short, amount, assertMoney, sum, by, insightsScreen };
