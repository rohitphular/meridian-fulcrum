// Task 14, browser side: Budget draws what view_budget sends and works
// nothing out. It is a month screen between Accounts and Debts, its
// set-target list comes from get_options, and Categories opens it on a
// subcategory with the amount ready to type.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));

// A seeded server on 19 November 2026 with a bank account and (unless empty)
// three targets and some spending, one of it over its target.
function server({ empty = false, targets = true } = {}) {
  const clock = { now: Date.parse('2026-11-19T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const bank = post({ action: 'create_account', name: 'Example Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '5000' }).id;
  const spend = (key, amount, fields = {}) => post({ action: 'create_transaction', subcategory_key: key, from_account_id: bank, from_amount: amount, occurred_at: '2026-11-10T12:00', ...fields });
  if (!empty) {
    if (targets) {
      post({ action: 'set_budget', subcategory_key: 'groceries', amount: '250', month: '2026-11' });
      post({ action: 'set_budget', subcategory_key: 'takeaway-delivery', amount: '0', month: '2026-11' });
      post({ action: 'set_budget', subcategory_key: 'coffee-snacks', amount: '20', month: '2026-11' });
    }
    spend('groceries', '180', { beneficiaries: ['rohit', 'reena', 'aryan'] });
    spend('takeaway-delivery', '12');
    spend('eating-out', '31.50', { beneficiaries: ['reena'] });
    spend('alcohol', '18');
  }
  return { runtime, post, view: (month = '2026-11') => runtime.get({ action: 'view_budget', month }).data, options: () => ({ status: 'ok', data: runtime.get({ action: 'get_options' }).data, message: '' }) };
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const screen = (data, more = {}) => ({ status: 'ok', data, message: '', sub: '', amount: '', notes: '', error: '', focus: false, ...more });

test('the api has viewBudget, a GET carrying the month, and setBudget, a POST with the subcategory, the amount as typed and the month', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    await LedgerAPI.viewBudget('2026-10');
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'view_budget', month: '2026-10', token: 'tok' }]);
    await LedgerAPI.viewBudget('');
    assert.deepEqual(query(), { action: 'view_budget', token: 'tok' });
    await LedgerAPI.setBudget('groceries', '', '2026-12');
    assert.equal(seen.at(-1).options.method, 'POST');
    assert.deepEqual(JSON.parse(seen.at(-1).options.body), { action: 'set_budget', subcategory_key: 'groceries', amount: '', month: '2026-12', token: 'tok' });
    await LedgerAPI.copyBudget('2026-12');
    assert.deepEqual([seen.at(-1).options.method, JSON.parse(seen.at(-1).options.body)], ['POST', { action: 'copy_budget', month: '2026-12', token: 'tok' }]);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('Budget is a section between Accounts and Debts, a month screen, with an icon that exists', async () => {
  const { hasIcon } = await load('_shared/icons.js');
  const { SECTIONS } = await load('app/sections/sections.js');
  const keys = SECTIONS.map(section => section.key);
  assert.deepEqual(keys, ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']);
  const entry = SECTIONS.find(section => section.key === 'budget');
  assert.deepEqual([entry.label, entry.month, entry.icon, hasIcon(entry.icon), typeof entry.render], ['Budget', 'ahead', 'target', true, 'function']);
});

// Every category opened, as Open all leaves them; and the page without the "i" beside its title.
const opened = data => Object.fromEntries(data.groups.map(group => [group.key, true]));
const noInfo = html => html.replace(/<details class="how how-i">[\s\S]*?<\/details>/, '');

test('a category is one closed line: its name, what is left and its bar; pressed, its subcategories are under it; what is over inside is said on it (0.99)', async () => {
  const { budgetPage, groupOpen } = await load('app/sections/budget.js');
  const s = server(), data = s.view(), options = s.options();
  const list = more => budgetPage(screen(data, more), options).split('id="budAll"')[1].split('<div class="bud-side">')[0];
  const shut = list();
  assert.deepEqual([shut.includes('bud-sub'), shut.startsWith(' aria-pressed="false">Open all<'), (shut.match(/aria-expanded="false" data-group=/g) || []).length], [false, true, data.groups.length]);
  // Takeaway is over while Food is not: a closed Food says so, an open one shows the line itself.
  assert.deepEqual([data.groups[0].over, data.groups[0].alert], [false, { label: '1 over', tone: 'danger' }]);
  assert.ok(shut.includes('<span class="badge b-danger">1 over</span>') && shut.includes('<div class="bud-end">\u00a378 left</div>') && !shut.includes('<div class="m">'));
  const food = list({ groups: { [data.groups[0].key]: true } });
  assert.deepEqual([(food.match(/bud-sub/g) || []).length, food.includes('1 over')], [data.groups[0].rows.length, false]);
  // One category alone is open; an answer kept from before the groups shows all of them, with its own line.
  assert.equal(groupOpen({}, { ...data, fold: null }, data.groups[0]), true);
  const old = { ...data, fold: undefined, groups: data.groups.map(({ short, end_text, alert, ...group }) => ({ ...group, rows: group.rows.map(({ short: a, end_text: b, ...row }) => row) })) };
  assert.ok(text(budgetPage(screen(old), options)).includes('Groceries \u00a3180.00 of \u00a3250.00 \u00b7 \u00a370.00 left'));
});

test('the page from a real answer: the title and its line, the set-target row, categories with their subcategories, bars with the pace line, and By beneficiary', async () => {
  const { budgetPage, budgetReadable, budgetGroupsReadable } = await load('app/sections/budget.js');
  const s = server();
  const data = s.view(), options = s.options();
  assert.equal(budgetReadable(data), true);
  assert.equal(budgetGroupsReadable(options), true);
  // Every category opened (0.99): they start closed, which is a test of its own below.
  const html = budgetPage(screen(data, { groups: opened(data) }), options);
  // One line of facts under the title (0.46); the line about the bars is behind the disclosure.
  assert.ok(noInfo(html).startsWith('<div class="ph ph-row"><div class="ph-t"><div class="ph-h"><h1>Budget</h1></div><p class="sub">5 subcategories · 3 targets</p></div><div class="ph-acts"><button type="button" class="primary phone-only" id="budOpen" aria-expanded="'), html.slice(0, 300));
  assert.ok(data.how.lines.includes('The line on each bar is how far through the month you are.') && html.includes('<p>The line on each bar is how far through the month you are.</p>'));
  // The set-target row: the server's list grouped by category, the amount on the decimal keypad, one primary button, the hint.
  assert.ok(html.includes('<div class="tools bud-set"><div class="tools-l"><select id="budSub" aria-label="Subcategory"><optgroup label="'));
  assert.ok(html.includes('<optgroup label="Food"><option value="groceries">Groceries</option><option value="eating-out">Eating out</option>'));
  assert.equal(html.includes('monthly-pay'), false);
  assert.ok(html.includes('<input id="budAmount" inputmode="decimal" autocomplete="off" aria-label="Monthly target in GBP" aria-describedby="budHint" enterkeyhint="done" placeholder="Monthly target in GBP" value="">'));
  assert.ok(/<button type="button" id="budSet" class="primary"><svg[\s\S]*?<\/svg>Set target<\/button><\/div><\/div>/.test(html));
  assert.equal(data.copy_action, null, 'nothing to copy: Copy is not offered (0.67)');
  const offered = budgetPage(screen({ ...data, copy_action: { label: 'Copy Oct 2026', icon: 'calendar' } }), options);
  assert.ok(/<button type="button" id="budCopy"><svg[\s\S]*?<\/svg>Copy Oct 2026<\/button><button type="button" data-go="import:budget"><svg[\s\S]*?<\/svg>Import budget<\/button><\/div>/.test(offered));
  // Since 0.62 Copy and Import end the title's row, and the hint is in the disclosure, and read out with the amount.
  assert.ok(html.includes('<p class="vh" id="budHint">Applies from November 2026. Leave the amount empty to remove a target.</p>'));
  assert.ok(html.includes('<p>A target you set applies from November 2026 on. To remove one, leave its amount empty.</p>'));
  assert.equal((html.match(/class="primary"/g) || []).length, 1);
  // A category line, then its subcategories indented: one table of records (0.46), every row amount to two decimals.
  const list = html.split('<div class="two bud-two"><div class="card">')[1].split('<div class="bud-side">')[0];
  assert.match(list, /^<div class="card-h"><h2>By category<\/h2><button type="button" class="link" id="budAll" aria-pressed="true">Close all<\/button><\/div>/);
  assert.ok(list.replace(/^<div class="card-h">.*?<\/div>/, '').startsWith('<div class="list bud-list rt rt-budget"><div class="rt-head" aria-hidden="true"><span class="rt-head-b"><span>Category</span><span class="n">Budget</span><span class="n">Spent</span><span class="n">Left</span></span><span class="rt-head-a"><span>Progress</span></span></div>'), list.slice(0, 400));
  const phone = text(list.replace(/^<div class="card-h">.*?<\/div>/, '').replace(/<div class="rt-head[\s\S]*?<\/div>/, '').replace(/<div class="rt-c[^"]*">[\s\S]*?<\/div>/g, ''));
  assert.equal(phone, 'Food £192.00 of £270.00 Another £31.50 was spent here on subcategories with no target: £223.50 in all. £78 left Groceries £180.00 of £250.00 £70 left Eating out Discretionary 13% of spending £32 '
    + 'Takeaway &amp; delivery Discretionary £12.00 of £0.00 £12 over Coffee &amp; snacks Discretionary £0.00 of £20.00 £20 left Alcohol &amp; tobacco 7% of spending £18 Alcohol Discretionary 7% of spending £18');
  assert.equal((list.match(/<div class="row compact bud tap" role="button" tabindex="0" aria-expanded="true" data-group="/g) || []).length, 2);
  assert.equal((list.match(/<div class="row compact bud bud-sub">/g) || []).length, 5);
  // With a target: its cells in the server's columns, then the bar from the server's percentage with the pace line at the server's place.
  const groceries = data.groups[0].rows[0];
  assert.deepEqual([groceries.cells, groceries.line, groceries.bar], [{ detail: '', target: '£250.00', spent: '£180.00', left: '£70.00' }, '£180.00 of £250.00 · £70.00 left',
    { percent: '72.00', tone: '', label: 'Share of the target spent; the line is how much of the month has gone', mark: '63.33' }]);
  assert.ok(list.includes('<div class="row compact bud bud-sub"><div class="body"><div class="t">Groceries</div><div class="m">£180.00 of £250.00</div><div class="m rt-d"></div>'
    + '<div class="rt-c n">£250.00</div><div class="rt-c n">£180.00</div><div class="rt-c n">£70.00</div></div><div class="bud-end">£70 left</div>'
    + '<div class="amt"><div class="bar" role="img" aria-label="Share of the target spent; the line is how much of the month has gone"><i style="width:72.00%"></i><u style="left:63.33%"></u></div></div></div>'), list);
  // Over: the bar is red, and nothing else is.
  assert.ok(list.includes('<i class="over" style="width:100.00%"></i><u style="left:63.33%"></u></div>'));
  assert.equal((html.match(/class="over"/g) || []).length, 1);
  // Without a target: spending only, and a bar that is its share of the month's spending, with no pace line.
  const eating = data.groups[0].rows[1];
  assert.deepEqual([eating.cells.target, eating.cells.spent, eating.cells.left, eating.bar.tone, eating.bar.mark], ['—', '£31.50', '—', 'share', '']);
  assert.ok(list.includes('<div class="t">Eating out <span class="badge b-neutral">Discretionary</span></div><div class="m">13% of spending</div>'));
  // Beside the list: the month's spending by necessity, and how far the month and its targets have gone.
  const side = noInfo(html.split('<div class="bud-side">')[1]);
  assert.ok(text(side).startsWith('Essential and discretionary Essential £180.00 75% Discretionary £61.50 25% The month so far Month gone 63% day 19 of 30 Budget spent'), text(side).slice(0, 300));
  // By beneficiary: a two-line row each, largest first, then the note with the two totals.
  const people = html.split('<div class="card bud-people">')[1];
  assert.ok(people.startsWith('<div class="card-h"><h2>By beneficiary</h2></div><div class="list"><div class="row"><span class="chip ">'));
  assert.deepEqual(data.beneficiaries.rows.map(row => [row.name, row.text, row.percent_text]), [['Rohit', '£91.20', '38%'], ['Reena', '£90.90', '38%'], ['Aryan', '£59.40', '25%']]);
  assert.ok(text(people).includes('Rohit Self £91.20 38% Reena Relationship not set £90.90 38% Aryan Relationship not set £59.40 25%'));
  // Where the split comes from is behind the disclosure; the two totals are the card beside the list.
  assert.ok(data.how.lines.includes('By beneficiary comes from the beneficiary split on each spending transaction.'));
  // Money is ink: nothing is tinted but the one line that is over.
  assert.equal(/class="[^"]*\bpos\b/.test(html), false);
});

test('what was chosen and typed is drawn back in, and a refusal shows above the row', async () => {
  const { budgetPage } = await load('app/sections/budget.js');
  const s = server();
  const html = budgetPage(screen(s.view(), { sub: 'coffee-snacks', amount: '-5 <x>', error: 'A target is a number, <zero> or more.' }), s.options());
  assert.ok(html.includes('<option value="coffee-snacks" selected>Coffee &amp; snacks</option>'));
  assert.equal((html.match(/ selected>/g) || []).length, 1);
  assert.ok(html.includes('value="-5 &lt;x&gt;"'));
  assert.ok(html.includes('A target is a number, &lt;zero&gt; or more.'));
  assert.ok(html.indexOf('class="msg err" role="alert"') < html.indexOf('id="budSub"'));
  // Nothing chosen: no option is marked, so the first in the list shows.
  assert.equal(budgetPage(screen(s.view()), s.options()).includes(' selected>'), false);
});

test('with no targets the list still shows the spending, with the server\u2019s invitation and no line about bars', async () => {
  const { budgetPage, budgetReadable } = await load('app/sections/budget.js');
  const s = server({ targets: false });
  const data = s.view();
  assert.equal(budgetReadable(data), true);
  const html = budgetPage(screen(data, { groups: opened(data) }), s.options());
  assert.ok(noInfo(html).startsWith('<div class="ph ph-row"><div class="ph-t"><div class="ph-h"><h1>Budget</h1></div><p class="sub">4 subcategories · no targets yet</p></div><div class="ph-acts"><button type="button" class="primary phone-only" id="budOpen" aria-expanded="'), html.slice(0, 300));
  // The strip says there are none and where to set the first (0.46); the invitation is no longer a paragraph over the list.
  assert.match(html, /<dt>Targets<\/dt><dd><b>None<\/b><small>set the first one above<\/small><\/dd>/);
  assert.equal(html.includes('bud-invite'), false);
  // With no target a bar is the line's share of the month's spending: no pace line, never red, and the disclosure says what it is.
  assert.equal(html.includes('<u style="left:'), false);
  assert.equal(html.includes('class="over"'), false);
  assert.ok(data.how.lines.includes('With no target, a bar is the line\u2019s share of the month\u2019s spending.') && !data.how.lines.includes('The line on each bar is how far through the month you are.'));
  const phone = text(html.split('<div class="two bud-two">')[1].split('<div class="bud-side">')[0].replace(/<div class="card-h">.*?<\/div>/, '').replace(/<div class="rt-head[\s\S]*?<\/div>/, '').replace(/<div class="(m rt-d|rt-c[^"]*)">[\s\S]*?<\/div>/g, ''));
  assert.ok(phone.startsWith('Food 93% of spending £224 Groceries 75% of spending £180 Eating out Discretionary 13% of spending £32'), phone);
});

test('with nothing spent and no targets there is a sentence with an icon in the list, and one in By beneficiary; the set-target row is still there', async () => {
  const { budgetPage, budgetReadable } = await load('app/sections/budget.js');
  const s = server({ empty: true });
  const data = s.view();
  assert.equal(budgetReadable(data), true);
  const html = budgetPage(screen(data), s.options());
  assert.ok(html.includes('<div class="card"><div class="empty">') && text(html).includes('Nothing spent in November 2026 and no targets yet. Choose a subcategory above and set the first one.'));
  assert.ok(html.includes('<p class="mut bud-none">No spending in November 2026 yet.</p>'));
  assert.ok(html.includes('id="budSet"'));
  assert.equal(html.includes('bud-list'), false);
});

test('loading, a failure with Try again, a note about a missing rate, and answers that cannot be read', async () => {
  const { budgetPage, budgetReadable, budgetGroupsReadable } = await load('app/sections/budget.js');
  const s = server();
  const data = s.view(), options = s.options();
  assert.ok(text(budgetPage({ status: 'loading', data: null, message: '' }, options)).includes('Loading the budget'));
  // The view has arrived and the lists have not: still loading, nothing half drawn.
  assert.ok(text(budgetPage(screen(data), { status: 'loading', data: null, message: '' })).includes('Loading the budget'));
  const failed = budgetPage({ status: 'failed', data: null, message: 'Something <went> wrong.' }, options);
  assert.ok(failed.includes('Something &lt;went&gt; wrong.') && failed.includes('id="budRetry" class="primary"'));
  const noted = budgetPage(screen({ ...data, note: 'No rate for <INR>.' }), options);
  assert.ok(noted.includes('<div class="msg warn" role="status">') && noted.includes('No rate for &lt;INR&gt;.'));
  for (const broken of [null, {}, { ...data, groups: null }, { ...data, groups: [{}] }, { ...data, beneficiaries: null }, { ...data, beneficiaries: {} }, { ...data, form: null }, { ...data, sub: undefined },
    { ...data, pace_percent: 63.3 }, { ...data, month: undefined }, { ...data, invite: undefined }]) assert.equal(budgetReadable(broken), false);
  for (const broken of [null, {}, { data: {} }, { data: { budget_form: {} } }, { data: { budget_form: { groups: [{}] } } }]) assert.equal(budgetGroupsReadable(broken), false);
});

test('Set target sends what is chosen and typed for the month on screen; then the server\u2019s message and lg:reload, never a loader of its own', () => {
  const source = read('app/sections/budget.js');
  const set = source.split('async function _set()')[1].split('\n}')[0];
  assert.ok(set.includes("const sub = el('budSub').value;"));
  assert.ok(set.includes('LedgerAPI.setBudget(sub, state.budget.amount, state.budget.data.month, '));
  assert.ok(/if \(response\.ok === true\) \{\s*state\.budget = \{ \.\.\.state\.budget, sub, amount: '', filled: '', notes: '', notesFilled: '', error: '', show: sub \};\s*showMsg\(response\.data\.message\);\s*(?:\/\/[^\n]*\s*)?focusNext\([^;]*\);\s*document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\);\s*return;/.test(set));
  // A refusal shows the server's sentence and keeps what was typed.
  assert.ok(/state\.budget\.error = response\.message;\s*_repaint\(\);/.test(set));
  assert.equal(/_load\(\)|amount: ''[^}]*\}[^;]*;\s*_repaint/.test(set.split('return;')[1]), false);
  // The amount is not judged here: empty, zero and a wrong one all go to the server.
  assert.equal(/trim\(\)|=== ''|Number\(|isNaN|parse/.test(set), false);
  // Typing and choosing are remembered without drawing the screen again; Enter in the amount sets.
  // (Choosing also shows the target that subcategory has now, since 0.42: the server's, looked up, never worked out.)
  assert.ok(/root\.addEventListener\('change', e => \{\s*if \(e\.target\.id !== 'budSub'\) return;\s*const b = state\.budget;\s*b\.sub = e\.target\.value;\s*_prefill\(b, state\.options\.data\.budget_form\.groups\);/.test(source));
  assert.ok(source.includes("root.addEventListener('input', e => { if (e.target.id === 'budAmount') state.budget.amount = e.target.value; if (e.target.id === 'budNotes') state.budget.notes = e.target.value; });"));
  assert.ok(source.includes("if (e.key === 'Enter' && (e.target.id === 'budAmount' || e.target.id === 'budNotes')) { e.preventDefault(); _set(); }"));
});

test('the round trip: a target set through the api\u2019s body is on the next view, and the message names it and its month', async () => {
  const { budgetPage } = await load('app/sections/budget.js');
  const s = server();
  const data = s.post({ action: 'set_budget', subcategory_key: 'eating-out', amount: '60', month: s.view('2026-12').month });
  assert.equal(data.message, 'Target for Eating out is £60 a month from December 2026.');
  // This month is unchanged; next month has it.
  const all = data => text(budgetPage(screen(data, { groups: opened(data) }), s.options()));
  assert.ok(all(s.view()).includes('Eating out Discretionary 13% of spending — £31.50 — £32 Takeaway'), all(s.view()));
  assert.ok(all(s.view('2026-12')).includes('Eating out Discretionary £0.00 of £60.00'));
  // Removing a target on a subcategory with no spending takes its line away.
  assert.ok(all(s.view()).includes('Coffee &amp; snacks Discretionary £0'));
  s.post({ action: 'set_budget', subcategory_key: 'coffee-snacks', amount: '', month: '2026-11' });
  assert.equal(all(s.view()).includes('Coffee &amp; snacks Discretionary £0'), false);
});

test('Categories opens Budget on that subcategory with the amount ready to type', () => {
  const source = read('app/sections/categories.js');
  const handler = source.split('  budget: key => {')[1].split('\n  },')[0];
  assert.ok(handler.includes("state.budget = { ...state.budget, sub: key, amount: '', error: '', focus: true };"));
  assert.ok(handler.includes("new CustomEvent('lg:open', { detail: { section: 'budget' } })"));
  // The amount takes the keyboard once, when the screen has been drawn with its form.
  const section = read('app/sections/budget.js');
  assert.ok(/if \(state\.budget\.focus && el\('budAmount'\) !== null\) \{\s*state\.budget\.focus = false;\s*el\('budAmount'\)\.focus\(\);\s*\}/.test(section));
  // The server says which rows carry the action and which do not offer it.
  const s = server();
  const view = s.runtime.get({ action: 'view_categories' }).data;
  assert.ok(view.actions.some(action => action.key === 'budget' && action.label === 'Budget'));
  for (const row of view.rows) assert.equal(row.actions.includes('budget'), row.kind_key === 'spending', row.subcategory_key);
  assert.ok(view.rows.every(row => !row.actions_later.includes('budget')));
});

test('Budget is asked for again after every change and every change of month, and keeps what is chosen and typed', () => {
  const main = read('app/main.js');
  const body = event => main.split(`addEventListener('${event}'`)[1].split('});')[0];
  for (const event of ['lg:reload', 'lg:month']) assert.ok(body(event).includes("state.budget = { ...state.budget, status: 'idle', data: null, message: '' };"), event);
  assert.ok(read('app/core/state.js').includes("budget: { status: 'idle', data: null, message: '', sub: '', amount: '', notes: '', error: '', focus: false },"));
  const source = read('app/sections/budget.js');
  assert.ok(source.includes("if (state.budget.status === 'idle') { _load(); return; }"));
  assert.ok(source.includes("Promise.all([LedgerAPI.viewBudget(state.month ?? ''), loadOptions()])") && source.includes('if (ticket !== _ticket) return;'));
  assert.ok(source.includes("if (state.section === 'budget' && _mount !== null) draw('budget', renderBudget, _mount);"));
});

test('every value from the server is escaped, and the section holds no lists, rules or sums of its own', () => {
  const source = read('app/sections/budget.js');
  for (const field of ['group.label', 'option.value', 'option.label', 'form.subcategory_label', 'form.amount_label', 'form.hint', 'b.amount', 'line.name', 'line.key',
    'person.name', 'person.relationship_text', 'person.text', 'person.percent_text', 'people.empty_text']) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc(') || /===/.test(match[1]), `${field}: ${match[0]}`);
  }
  // The small card of measures is a shared piece since 0.48 (_shared/components.js): its fields are escaped there.
  const shared = read('_shared/components.js');
  for (const field of ['row.label', 'row.text', 'row.small', 'entry.empty_text']) {
    const uses = [...shared.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc('), `${field}: ${match[0]}`);
  }
  // The shared pieces escape what they are given.
  for (const use of ['badge(line.badge)', 'recordCells(line, columns)', 'progressBar(line.bar)', 'meterCard(d.split)', 'meterCard(d.progress)', 'warning(d.plan_note)', 'cardHead(people.title)', "statStrip(d.figures, { className: 'bud-figures' })", 'recordHead(d)', 'pageHead(d.title, d.sub, _openButton(d, b) + _copyButton(d.copy_action) + importButton(d.import_action), [], { how: d.how })', 'id="budHint">${esc(d.form.hint)}</p>', "warning(d.note, d.note_link)", "message('err', b.error)", 'emptyState(d.empty_icon, d.empty_text)', 'chip(person.icon)', "button(form.button, { id: 'budSet', iconName: 'check', variant: 'primary' })"])
    assert.ok(source.includes(use), use);
  // The words that are rules or lists are the server's.
  const code = source.replace(/^\s*\/\/.*$/gm, '');
  for (const word of ['Set target', 'Monthly target', 'left', ' over', ' of ', 'Discretionary', 'discretionary', 'essential', 'Essential', 'spending', 'By beneficiary', 'Relationship', 'not set', 'No targets',
    'Applies from', 'groceries', 'GBP', '£'])
    assert.equal(code.replace(/style="left:|bud-left|left_text/g, '').includes(word), false, word);
  // No arithmetic, formatting, ordering or dates worked out, no request built here.
  assert.equal(/toFixed|toLocaleString|parseFloat|parseInt|Number\(|Intl\.|Math\.|new Date|\.sort\(|\.reduce\(|\.filter\(| [*\/] | [<>]=? /.test(code), false);
  assert.equal(/fetch\(|getElementById|loadAll/.test(source), false);
  // innerHTML first, events after; listeners on the root.
  assert.ok(/mount\.innerHTML = `<div id="budRoot">\$\{budgetPage\(state\.budget, state\.options\)\}<\/div>`;\s*_attachEvents\(\);/.test(source));
});

test('the styles Budget uses exist', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const rule of ['.bud.bud-sub{', '.row.bud>.amt{', '.bud-side{', '.rt.rt-budget{', '.bar u{', '.bar i.over{', '.bar i.share{', '.two{', '.tools{', '.tools-l{', '.bud-set .tools-l>select{', '.bud-set .tools-l>input{',
    '.bud-none{', '.how{', '.strip{', '.card-h{'])
    assert.ok(css.includes(rule), rule);
});
