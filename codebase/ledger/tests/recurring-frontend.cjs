// Task 12, browser side: Recurring draws what view_recurring sends and works
// nothing out; its form follows the subcategory as the add form does; Confirm
// opens the add form prefilled and nothing is saved until the user saves it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));

// A seeded server on Monday 21 December 2026 with a bank account, one in
// rupees, a card and a loan that ends, and (unless empty) a salary, a rent
// with a payee, a loan repayment and a weekly item.
function server({ empty = false } = {}) {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = { bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '5000' }), rupees: add({ name: 'ICICI', subtype_key: 'savings', currency_code: 'INR' }),
    card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
    loan: add({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594', terms: { end_on: '2027-06-01' } }) };
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const make = fields => post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01', end_on: '', ...fields });
  if (!empty) {
    make({ name: 'Salary - Vega', subcategory_key: 'monthly-pay', to_account_id: ids.bank, amount: '6400', day_of_month: '24' });
    make({ name: 'Rent <OldMill>', subcategory_key: 'rent', from_account_id: ids.bank, amount: '1000', payee_name: 'OldMill Lettings' });
    make({ name: 'Lendable repayment', subcategory_key: 'debt-repayment', from_account_id: ids.bank, to_account_id: ids.loan, amount: '239.50', day_of_month: '4', end_on: '2027-06-01' });
  }
  const view = (month = '2026-12') => runtime.get({ action: 'view_recurring', month }).data;
  const options = () => ({ status: 'ok', data: runtime.get({ action: 'get_options' }).data, message: '' });
  return { runtime, ids, post, make, view, options };
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const screen = (data, extra = {}) => ({ status: 'ok', data, message: '', open: null, allOpen: false, form: null, ...extra });

test('the api has the four recurring calls: a GET with the month, and three POSTs', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    const sent = () => JSON.parse(seen.at(-1).options.body);
    await LedgerAPI.viewRecurring('2027-01');
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'view_recurring', month: '2027-01', token: 'tok' }]);
    await LedgerAPI.viewRecurring('');
    assert.deepEqual(query(), { action: 'view_recurring', token: 'tok' });
    await LedgerAPI.createRecurring({ name: 'Rent' });
    assert.deepEqual([seen.at(-1).options.method, sent()], ['POST', { action: 'create_recurring', name: 'Rent', token: 'tok' }]);
    await LedgerAPI.updateRecurring({ id: 'r1', expected_updated_at: 'u', name: 'Rent' });
    assert.deepEqual(sent(), { action: 'update_recurring', id: 'r1', expected_updated_at: 'u', name: 'Rent', token: 'tok' });
    await LedgerAPI.stopRecurring('r1', 'u');
    assert.deepEqual(sent(), { action: 'stop_recurring', id: 'r1', expected_updated_at: 'u', token: 'tok' });
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('Recurring is a section after Accounts, a month screen, with an icon that exists', async () => {
  const { hasIcon } = await load('_shared/icons.js');
  const { SECTIONS } = await load('app/sections/sections.js');
  const keys = SECTIONS.map(section => section.key);
  assert.deepEqual(keys, ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']);
  const entry = SECTIONS.find(section => section.key === 'recurring');
  assert.deepEqual([entry.label, entry.month, hasIcon(entry.icon), typeof entry.render], ['Recurring', 'ahead', true, 'function']);
});

test('the page from a real answer: three figures, the rows by date with status, and Confirm on a due row without a tap', async () => {
  const { recurringPage, recurringReadable } = await load('app/sections/recurring.js');
  const s = server();
  const data = s.view();
  assert.equal(recurringReadable(data), true);
  const html = recurringPage(screen(data), s.options());
  // The title row holds the add button, then Import (0.41).
  assert.ok(html.replace(/<details class="how how-i">[\s\S]*?<\/details>/, '').startsWith('<div class="ph ph-row"><div class="ph-t"><div class="ph-h"><h1>Recurring</h1></div><p class="sub">3 expected · 2 to confirm</p></div><div class="ph-acts"><button type="button" id="recAdd" class="primary">'));
  // One line of facts under the title (0.46); the rule is the first line behind the disclosure.
  assert.ok(html.includes('<span class="vh">How this is worked out</span></summary><div class="how-b"><p>Nothing is posted until you confirm it.</p>'));
  // Three figures in one strip: a label, a figure, at most one short note, no icon. Income is teal.
  const tiles = [...html.replace(/<details class="how how-i">[\s\S]*?<\/details>/g, '').matchAll(/<div class="strip-i(?: lead)?"><div><dt>([^<]+)<\/dt><dd><b(?: class="([a-z]*)")?>([^<]+)<\/b>(?:<small>([^<]+)<\/small>)?<\/dd><\/div><\/div>/g)].map(m => m.slice(1));
  assert.deepEqual(tiles, [['Expected income', 'pos', '£6,400', undefined], ['Commitments', undefined, '£1,240', 'bills and debt repayments'], ['Left after commitments', undefined, '£5,161', undefined]]);
  assert.equal(html.split('<dl class="strip rec-figures">').length, 2);
  assert.ok(/<button type="button" id="recAdd" class="primary">[\s\S]*?New recurring transaction<\/button>/.test(html));
  // Two groups (0.99): what waits for Confirm is open, what is still to come is one closed line.
  assert.deepEqual(data.groups.map(group => [group.title, group.count_text, group.open]), [['To confirm', '2', true], ['Later this month', '1', false]]);
  assert.ok(html.includes('data-group="due" aria-expanded="true"') && html.includes('data-group="upcoming" aria-expanded="false"'));
  const names = page => [...page.split('rec-list')[1].split('id="recAll"')[0].matchAll(/<div class="t">([^<]+)/g)].map(m => m[1].trim());
  assert.deepEqual(names(html), ['Rent &lt;OldMill&gt;', 'Lendable repayment']);
  assert.deepEqual(names(recurringPage(screen(data, { groups: { due: false, upcoming: true } }), s.options())), ['Salary - Vega']);
  // A row is its name, its account (with its day where the tick stands on a phone) and its amount: no label every row would have.
  assert.ok(html.includes('<div class="t">Rent &lt;OldMill&gt;</div><div class="m"><span class="rec-d">1 Dec \u00b7 </span>Example Bank</div>') && html.includes('<div class="amt ">\u2212\u00a31,000.00</div>'));
  assert.equal(/expected<\/small>|>upcoming</.test(html), false);
  // Pressed, it says the rest.
  const rent = data.rows[0], said = recurringPage(screen(data, { open: rent.key, menu: '' }), s.options());
  assert.ok(text(said).includes('Category Rent Account Example Bank How often Monthly on the 1st'));
  assert.equal(said.includes('data-act='), false);
  // The two due rows show Confirm, the one thing they are waiting for; the upcoming one shows nothing until tapped.
  // (One action rule since 0.46: Skip, like Edit, is behind the row's tap, and the three dots say there is more.)
  const due = [...html.matchAll(/<div class="row-acts due"><button type="button" aria-label="Confirm [^"]+" data-confirm="([^"]+)">[\s\S]*?Confirm<\/button><\/div>/g)].map(m => m[1]);
  assert.equal(html.includes('data-act="skip"'), false);
  assert.deepEqual(due, data.rows.filter(row => row.status === 'due').map(row => row.key));
  assert.equal(due.length, 2);
  assert.equal(html.includes('data-act="edit"'), false);
  // Everything that is set up sits folded under the list.
  assert.ok(html.includes('<details class="card fold" id="recAll"><summary>Everything set up <span class="badge b-neutral">3</span></summary>'));
  assert.equal(/undefined|NaN|\[object/.test(html), false);
});

test('a tapped row shows Edit; a done row shows its badge and the actual under the expected', async () => {
  const { recurringPage } = await load('app/sections/recurring.js');
  const s = server();
  const rent = s.view().rows.find(row => row.name === 'Rent <OldMill>');
  s.post({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: s.ids.bank, from_amount: '1012.50', occurred_at: '2026-12-02T09:00', recurring_id: rent.id });
  const data = s.view();
  const salary = data.rows.find(row => row.name === 'Salary - Vega');
  let html = recurringPage(screen(data, { groups: { done: true }, open: salary.key, menu: 'only' }), s.options());
  assert.ok(text(html).includes('Done 1') && html.includes('<span class="badge b-positive">Done</span>'));
  assert.ok(html.includes('<div class="amt ">−£1,000.00<small>actual £1,012.50</small></div>'));
  // The upcoming row, tapped: Skip for this one time (0.42), then Edit, on the right.
  assert.ok(new RegExp(`data-open="${salary.key}" role="button" tabindex="0" aria-expanded="false">[\\s\\S]*?</div><span class="more">[\\s\\S]*?</span></div><button type="button" class="more-b"[^>]*></button></div><div class="row-acts"><button type="button" data-act="skip" data-id="${salary.id}" data-date="${salary.date}">[\\s\\S]*?Skip</button><button type="button" data-act="edit" data-id="${salary.id}">[\\s\\S]*?Edit</button></div>`).test(html));
  // A due row, tapped: Confirm then Edit, in the same line under its text.
  const loan = data.rows.find(row => row.name === 'Lendable repayment');
  html = recurringPage(screen(data, { open: loan.key, menu: 'only' }), s.options());
  assert.ok(new RegExp(`<div class="row-acts due"><button type="button" aria-label="Confirm [^"]+" data-confirm="${loan.key}">[\\s\\S]*?Confirm</button></div><button type="button" class="more-b"[^>]*></button></div><div class="row-acts"><button type="button" data-act="skip" data-id="${loan.id}" data-date="${loan.date}">[\\s\\S]*?Skip</button><button type="button" data-act="edit" data-id="${loan.id}">`).test(html));
  // The list of everything, unfolded, with one of its rows tapped.
  html = recurringPage(screen(data, { allOpen: true, open: 'all:' + loan.id, menu: 'only' }), s.options());
  assert.ok(html.includes('<details class="card fold" id="recAll" open>'));
  assert.ok(text(html).includes('Lendable repayment Monthly on the 4th £239.50 Edit'));
});

test('nothing set up, a month with nothing, loading, a failure and an answer the app cannot read', async () => {
  const { recurringPage, recurringReadable } = await load('app/sections/recurring.js');
  const none = server({ empty: true });
  let html = recurringPage(screen(none.view()), none.options());
  assert.ok(html.includes('<div class="empty">') && html.includes('Nothing is set up yet. Add your salary, rent, bills and repayments to see what each month expects.'));
  assert.equal((html.match(/>£0</g) ?? []).length, 3);
  assert.ok(html.includes('id="recAdd"') && !html.includes('id="recAll"'));
  const s = server();
  html = recurringPage(screen(s.view('2026-07')), s.options());
  assert.ok(html.includes('Nothing expected in July 2026.') && html.includes('id="recAll"'));

  assert.ok(recurringPage({ status: 'loading', data: null, message: '' }, { status: 'loading' }).includes('role="status">Loading what is expected…'));
  const failed = recurringPage({ status: 'failed', data: null, message: 'Something <went> wrong.' }, { status: 'ok' });
  assert.ok(failed.includes('Something &lt;went&gt; wrong.') && failed.includes('id="recRetry"'));
  const data = s.view();
  const noted = recurringPage(screen({ ...data, note: 'No rate for <INR>.' }), s.options());
  assert.ok(noted.includes('<div class="msg warn" role="status">') && noted.includes('No rate for &lt;INR&gt;.'));
  for (const broken of [null, {}, { ...data, figures: null }, { ...data, rows: null }, { ...data, all: {} }, { ...data, form: null }, { ...data, form: { ...data.form, frequencies: null } }, { ...data, form: { ...data.form, defaults: null } }])
    assert.equal(recurringReadable(broken), false);
  // Before the lists are set up there is nothing a recurring transaction could be: no form to open.
  const bare = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  const unseeded = recurringPage(screen(bare.get({ action: 'view_recurring' }).data), { status: 'ok', data: bare.get({ action: 'get_options' }).data });
  assert.ok(unseeded.includes('The category lists have not been set up yet.') && !unseeded.includes('id="recAdd"'));
});

test('the new form: the server\'s lists, the account fields of the chosen subcategory, and the schedule fields of the chosen frequency', async () => {
  const { recurringPage, recurringCategories, newDraft, chosenFrequency } = await load('app/sections/recurring.js');
  const s = server();
  const data = s.view(), options = s.options();
  const categories = recurringCategories(data.form, options.data.add_form);
  assert.ok(categories.length > 0 && categories.every(row => row.kind_key !== 'adjustment'));
  // A new draft is the server's defaults on the first subcategory, or on the one asked for.
  const blank = newDraft(data.form, categories);
  assert.deepEqual(blank, { name: '', subcategory_key: categories[0].subcategory_key, from: '', to: '', amount: '', payee: '', frequency: 'monthly', day_of_month: '1', day_of_week: '1', month_of_year: '12', start_on: '2026-12-21', end_on: '', project_id: '' });
  assert.equal(newDraft(data.form, categories, 'rent').subcategory_key, 'rent');
  assert.equal(newDraft(data.form, categories, 'balance-increase').subcategory_key, categories[0].subcategory_key);

  const form = draft => recurringPage(screen(data, { form: { id: null, sub: null, draft, error: '', stopping: false, endTouched: false } }), options);
  // Spending: Paid from only, the amount labelled with that account's currency, the payee field, day of month.
  let html = form(newDraft(data.form, categories, 'rent'));
  // The form is a place below Recurring (0.55): its name is the title, the trail above it the way back.
  assert.ok(html.includes('<li aria-current="page">New recurring transaction</li></ol></nav><h1>New recurring transaction</h1>') && html.includes('<form class="card acc-form form-card" id="recForm" novalidate autocomplete="off">'));
  assert.equal(html.includes('id="recAdd"'), false);
  assert.ok(html.includes('<label for="rec_from">Paid from</label>') && !html.includes('id="rec_to"'));
  assert.ok(html.includes('<label for="recAmount">Expected amount (GBP)</label>'));
  assert.ok(html.includes('<label for="recPayee">Payee</label>') && html.includes('<option value="OldMill Lettings"></option>'));
  assert.ok(html.includes('id="recDay"') && html.includes('A shorter month uses its last day.') && !html.includes('id="recWeekday"') && !html.includes('id="recMonth"'));
  assert.ok(html.includes('<input id="recAmount" data-field="amount" inputmode="decimal"'));
  // The subcategories are grouped by kind, in the server's order, with no adjustment among them.
  assert.deepEqual([...html.matchAll(/<optgroup label="([^"]+)">/g)].map(m => m[1]), data.form.kinds.map(kind => kind.kind_value));
  assert.equal(/balance-increase|balance-decrease/.test(html), false);
  assert.ok(html.includes('<option value="rent" selected>Rent</option>'));
  assert.deepEqual([...html.split('id="recFreq"')[1].split('</select>')[0].matchAll(/<option value="([a-z]+)"( selected)?>([^<]+)</g)].map(m => [m[1], m[2] !== undefined, m[3]]),
    data.form.frequencies.map(f => [f.value, f.value === 'monthly', f.label]));
  // Income: Paid into only, and Paid by.
  html = form(newDraft(data.form, categories, 'monthly-pay'));
  assert.ok(html.includes('<label for="rec_to">Paid into</label>') && !html.includes('id="rec_from"') && html.includes('<label for="recPayee">Paid by</label>'));
  // A transfer: both accounts, no payee. In rupees the amount says so.
  html = form({ ...newDraft(data.form, categories, 'move-money'), from: s.ids.rupees });
  assert.ok(html.includes('id="rec_from"') && html.includes('id="rec_to"') && !html.includes('id="recPayee"'));
  assert.ok(html.includes('<label for="recAmount">Expected amount (INR)</label>'));
  assert.equal(html.split('id="rec_to"')[1].split('</select>')[0].includes(s.ids.rupees), false);   // From is taken out of To
  // Weekly asks for a weekday; quarterly and yearly for a day and a month.
  html = form({ ...blank, frequency: 'weekly', day_of_week: '5' });
  assert.ok(html.includes('id="recWeekday"') && html.includes('<option value="5" selected>Friday</option>') && !html.includes('id="recDay"') && !html.includes('id="recMonth"'));
  html = form({ ...blank, frequency: 'quarterly', month_of_year: '3' });
  assert.ok(html.includes('id="recDay"') && html.includes('<option value="3" selected>March</option>') && html.includes('It falls in this month and every third month from it.'));
  html = form({ ...blank, frequency: 'yearly' });
  assert.ok(html.includes('id="recDay"') && html.includes('id="recMonth"') && !html.includes('every third month'));
  assert.equal(chosenFrequency(data.form, { frequency: 'hourly' }).value, 'monthly');
  // A refusal shows above the fields and the fields keep what was typed.
  html = recurringPage(screen(data, { form: { id: null, sub: null, draft: { ...blank, name: 'Gym <x>', amount: 'abc' }, error: 'Enter an expected amount greater than zero.', stopping: false, endTouched: false } }), options);
  assert.ok(/<h1>New recurring transaction<\/h1><\/div><form class="card acc-form form-card" id="recForm" novalidate autocomplete="off"><div class="msg err" role="alert">[\s\S]*?Enter an expected amount greater than zero\./.test(html));
  assert.ok(html.includes('value="Gym &lt;x&gt;"') && html.includes('value="abc"'));
});

test('a debt with an end date: Ends starts on it, and the hint says where it came from', async () => {
  const { recurringPage, recurringCategories, newDraft, endDefault } = await load('app/sections/recurring.js');
  const s = server();
  const data = s.view(), options = s.options();
  assert.equal(endDefault(data.form, s.ids.loan), '2027-06-01');
  assert.deepEqual([endDefault(data.form, s.ids.card), endDefault(data.form, ''), endDefault(data.form, 'no-such')], ['', '', '']);
  const categories = recurringCategories(data.form, options.data.add_form);
  const draft = { ...newDraft(data.form, categories, 'debt-repayment'), to: s.ids.loan, end_on: endDefault(data.form, s.ids.loan) };
  const form = (d, endTouched) => recurringPage(screen(data, { form: { id: null, sub: null, draft: d, error: '', stopping: false, endTouched } }), options);
  let html = form(draft, false);
  assert.ok(html.includes('<input id="recEnd" data-field="end_on" type="date" value="2027-06-01"><span class="hint">Taken from the account’s end date.'));
  // Typed over, or on a card with no end date: the ordinary hint.
  assert.ok(form({ ...draft, end_on: '2027-03-01' }, true).includes('value="2027-03-01"><span class="hint">Empty means until stopped.'));
  assert.ok(form({ ...draft, to: s.ids.card, end_on: '' }, false).includes('value=""><span class="hint">Empty means until stopped.'));
  // The section follows the account until Ends is typed in, and only on a new one.
  const source = read('app/sections/recurring.js');
  const settle = source.split('function _settle()')[1].split('\n}')[0];
  assert.ok(settle.includes('if (f.id !== null || f.endTouched) return;') && settle.includes('f.draft.end_on = endDefault(info, chosenSides(category, f.draft).to);'));
  assert.ok(source.includes("if (name === 'end_on') { f.endTouched = true; return; }"));
});

test('the edit form: the stored values, a fixed amount once confirmed, and Stop from today asking first', async () => {
  const { recurringPage, editDraft } = await load('app/sections/recurring.js');
  const s = server();
  const rent = s.view().all.items.find(item => item.name === 'Rent <OldMill>');
  assert.deepEqual(editDraft(rent), { name: 'Rent <OldMill>', subcategory_key: 'rent', from: s.ids.bank, to: '', amount: '1000', payee: 'OldMill Lettings',
    frequency: 'monthly', day_of_month: '1', day_of_week: '', month_of_year: '', start_on: '2026-08-01', end_on: '', project_id: '' });
  const form = (data, item, extra = {}) => recurringPage(screen(data, { form: { id: item.id, sub: null, draft: editDraft(item), error: '', stopping: false, endTouched: false, ...extra } }), s.options());
  let html = form(s.view(), rent);
  assert.ok(html.includes('<h1>Edit Rent &lt;OldMill&gt;</h1>') && html.includes('value="OldMill Lettings"'));
  assert.ok(/<button type="submit" class="primary" id="recSave">[\s\S]*?Save changes<\/button>/.test(html));
  assert.ok(/<span class="acc-end"><button type="button" id="recStop">[\s\S]*?Stop from today<\/button><\/span>/.test(html));
  assert.ok(html.includes('<input id="recAmount" data-field="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="1000">'));
  // Asking: the server's question, and nothing else to press but yes or keep.
  html = form(s.view(), rent, { stopping: true });
  assert.ok(html.includes('<span class="acc-ask">Stop Rent &lt;OldMill&gt; from today? Past months still show it.</span>'));
  assert.ok(/id="recStopYes" class="danger">[\s\S]*?Yes, stop<\/button>/.test(html) && html.includes('id="recStopNo"') && !html.includes('id="recSave"'));
  // Confirmed once: the amount cannot be typed in, and the server says why.
  s.post({ action: 'create_transaction', subcategory_key: 'rent', from_account_id: s.ids.bank, from_amount: '1000', occurred_at: '2026-12-02T09:00', recurring_id: rent.id });
  let data = s.view();
  html = form(data, data.all.items.find(item => item.id === rent.id));
  assert.ok(html.includes('value="1000" disabled><span class="hint">It has been confirmed, so the amount stays. For a new amount, stop this one and add another.</span>'));
  // Stopped: it cannot be stopped again.
  const now = data.all.items.find(item => item.id === rent.id);
  s.post({ action: 'stop_recurring', id: now.id, expected_updated_at: now.updated_at });
  data = s.view();
  html = form(data, data.all.items.find(item => item.id === rent.id));
  assert.equal(html.includes('id="recStop"'), false);
  assert.ok(html.includes('value="2026-12-21"'));
});

test('recurringBody sends only the sides and schedule fields that apply, and the server accepts exactly that', async () => {
  const { recurringBody, recurringCategories, newDraft, chosenFrequency, editDraft } = await load('app/sections/recurring.js');
  const s = server({ empty: true });
  const data = s.view(), options = s.options();
  const categories = recurringCategories(data.form, options.data.add_form);
  const of = key => categories.find(row => row.subcategory_key === key);
  const body = draft => recurringBody(draft, of(draft.subcategory_key), chosenFrequency(data.form, draft));

  const rent = { ...newDraft(data.form, categories, 'rent'), name: 'Rent', amount: '1000', payee: 'OldMill Lettings', day_of_week: '3', month_of_year: '7', to: 'left over from another category' };
  assert.deepEqual(body(rent), { name: 'Rent', subcategory_key: 'rent', amount: '1000', frequency: 'monthly', start_on: '2026-12-21', end_on: '', from_account_id: s.ids.bank, day_of_month: '1', payee_name: 'OldMill Lettings', project_id: '' });
  const saved = s.post({ action: 'create_recurring', ...body(rent) });
  assert.equal(saved.message, 'Added Rent. New payee “OldMill Lettings” added.');

  const move = { ...newDraft(data.form, categories, 'move-money'), name: 'To India', amount: '1465', frequency: 'weekly', day_of_week: '5', payee: 'ignored', to: s.ids.rupees };
  assert.deepEqual(body(move), { name: 'To India', subcategory_key: 'move-money', amount: '1465', frequency: 'weekly', start_on: '2026-12-21', end_on: '', from_account_id: s.ids.bank, to_account_id: s.ids.rupees, day_of_week: '5', project_id: '' });
  s.post({ action: 'create_recurring', ...body(move) });

  const yearly = { ...newDraft(data.form, categories, 'monthly-pay'), name: 'Bonus', amount: '500', frequency: 'yearly', day_of_month: '31', month_of_year: '3' };
  assert.deepEqual(body(yearly), { name: 'Bonus', subcategory_key: 'monthly-pay', amount: '500', frequency: 'yearly', start_on: '2026-12-21', end_on: '', to_account_id: s.ids.bank, day_of_month: '31', month_of_year: '3', payee_name: '', project_id: '' });
  s.post({ action: 'create_recurring', ...body(yearly) });

  // An edit sends the same body with the id and the updated_at it last saw.
  const item = s.view().all.items.find(entry => entry.name === 'Rent');
  const changed = s.post({ action: 'update_recurring', id: item.id, expected_updated_at: item.updated_at, ...body({ ...editDraft(item), name: 'Rent - flat', day_of_month: '3' }) });
  assert.equal(changed.message, 'Saved Rent - flat.');
  assert.equal(s.view().all.items.find(entry => entry.id === item.id).form.payee_name, 'OldMill Lettings');
});

test('Confirm fills the add form from the server\'s prefill and keeps the entry it held; the save carries recurring_id; leaving puts it back', async () => {
  const { startConfirm, endConfirm, transactionBody, settle } = await load('app/sections/add.js');
  const s = server();
  const row = s.view().rows.find(entry => entry.name === 'Rent <OldMill>');
  const form = s.options().data.add_form;
  const held = { amount: '12', amount2: '', from: s.ids.card, to: '', when: '', description: 'half typed', payee: 'Tesco', who: null };
  const add = { sub: 'groceries', kind: 'spending', subOf: {}, pick: true, q: 'x', draft: { ...held }, payeeHint: 'old', touched: { sub: false, from: true, to: false }, error: 'old', flash: { text: 'x', warn: '' }, saving: false, editing: null, confirming: null };
  startConfirm(add, row.confirm.prefill);
  assert.deepEqual(add.draft, { amount: '1000.00', amount2: '', from: s.ids.bank, to: '', when: '2026-12-01T09:00', description: 'Rent <OldMill>', payee: 'OldMill Lettings', who: null });   // the recurring's name, so the transaction can be found by it (W12, 0.43)
  assert.deepEqual([add.sub, add.kind, add.pick, add.q, add.error, add.flash, add.payeeHint], ['rent', null, false, '', '', null, '']);
  assert.deepEqual(add.touched, { sub: true, from: true, to: true });   // a payee used before fills in nothing
  assert.deepEqual([add.confirming.recurring_id, add.confirming.back_label], [row.id, 'Back to Recurring']);
  assert.match(add.confirming.note, /^Confirming Rent <OldMill>, expected 1 Dec 2026\./);
  // The form stands on the expected subcategory, and what it sends is a normal entry plus the id.
  Object.assign(add, settle(add, form));
  assert.deepEqual([add.sub, add.kind], ['rent', 'spending']);
  const category = form.categories.find(c => c.subcategory_key === 'rent');
  const changed = { ...add.draft, amount: '1012.50' };   // the actual may differ from the expected
  const body = transactionBody(changed, category, changed.when, form, null, add.confirming.recurring_id);
  assert.equal(body.recurring_id, row.id);
  assert.deepEqual([body.from_amount, body.payee_name, body.occurred_at], ['1012.50', 'OldMill Lettings', '2026-12-01T09:00']);
  // Without one, nothing about recurring is sent.
  assert.equal('recurring_id' in transactionBody(changed, category, changed.when, form), false);
  const saved = s.post({ action: 'create_transaction', ...body });
  assert.ok(saved.id.length > 0);
  const done = s.view().rows.find(entry => entry.key === row.key);
  assert.deepEqual([done.status, done.small_text, done.confirm], ['done', 'actual £1,012.50', null]);

  // Confirming another while one is open keeps the first entry that was held.
  const loan = s.view().rows.find(entry => entry.name === 'Lendable repayment');
  startConfirm(add, loan.confirm.prefill);
  assert.deepEqual([add.sub, add.draft.from, add.draft.to, add.draft.amount, add.draft.payee], ['debt-repayment', s.ids.bank, s.ids.loan, '239.50', '']);
  endConfirm(add);
  assert.deepEqual([add.confirming, add.sub, add.kind, add.error], [null, 'groceries', 'spending', '']);
  assert.deepEqual(add.draft, held);
  assert.deepEqual(add.touched, { sub: false, from: true, to: false });
  const before = JSON.stringify(add);
  endConfirm(add);
  assert.equal(JSON.stringify(add), before);
});

test('the add form while confirming: the server\'s note, a way back, and after the save a return to Recurring through lg:reload', () => {
  const source = sectionSource('add');
  assert.ok(source.includes("(c === null || c.note === '' ? '' : message('warn', c.note))"));
  assert.ok(source.includes("button(c.back_label, { id: 'addBack', iconName: 'left' })"));
  assert.ok(/if \(b\.id === 'addBack'\) \{[^}]*new CustomEvent\('lg:open', \{ detail: \{ section: 'recurring' \} \}\)/.test(source));
  const save = source.split('async function _save(more = false)')[1].split('\n}')[0];
  assert.ok(save.includes("confirming !== null ? confirming.recurring_id : a.editing === null ? a.from?.recurring_id ?? '' : ''"));
  assert.ok(/if \(response\.ok === true && confirming !== null\) \{[\s\S]*?showMsg\([\s\S]*?endConfirm\(a\);[\s\S]*?state\.section = 'recurring';[\s\S]*?new CustomEvent\('lg:reload'\)\);\s*return;/.test(save));
  // An edit never carries a recurring id of its own: the server keeps the one the row has.
  assert.ok(save.includes('const confirming = a.editing === null ? a.confirming ?? null : null;'));
  // Leaving the form puts the confirmation away, like an edit.
  const main = read('app/main.js');
  assert.ok(main.includes("document.addEventListener('lg:leave', e => { if (e.detail.section === 'add') endConfirm(state.add); });"));
  assert.ok(read('app/core/state.js').includes('editing: null, confirming: null,'));
  // The section opens the add form and never saves a transaction itself.
  const section = read('app/sections/recurring.js');
  const confirm = section.split('function _confirm(key)')[1].split('\n}')[0];
  assert.ok(confirm.includes('startConfirm(state.add, row.confirm.prefill);') && confirm.includes("new CustomEvent('lg:open', { detail: { section: 'add' } })"));
  assert.equal(/createTransaction|updateTransaction/.test(section), false);
});

test('Categories opens the new recurring form on that subcategory', async () => {
  const source = read('app/sections/categories.js');
  const handler = source.split('  recurring: key => {')[1].split('\n  },')[0];
  assert.ok(handler.includes('form: { id: null, sub: key, draft: null') && handler.includes("new CustomEvent('lg:open', { detail: { section: 'recurring' } })"));
  // The draft is made once the lists are there, on the subcategory asked for.
  const section = read('app/sections/recurring.js');
  assert.ok(section.includes('if (f.draft === null) f.draft = { ...newDraft(info, categories, f.sub), ...(f.start ?? {}) };'));
  assert.ok(/export function renderRecurring\(mount\) \{\s*_mount = mount;\s*_settle\(\);/.test(section));
});

test('Recurring is asked for again after every change and every change of month; a save closes the form, a month change does not', () => {
  const main = read('app/main.js');
  const body = event => main.split(`addEventListener('${event}'`)[1].split('});')[0];
  assert.ok(body('lg:reload').includes("state.recurring = { ...state.recurring, status: 'idle', data: null, message: '', open: null, form: null, asking: null };"));
  assert.ok(body('lg:month').includes("state.recurring = { ...state.recurring, status: 'idle', data: null, message: '', open: null, asking: null };"));
  assert.ok(read('app/core/state.js').includes("recurring: { asking: null, status: 'idle', data: null, message: '', open: null, allOpen: false, yearOpen: false, form: null },"));
  const source = read('app/sections/recurring.js');
  assert.ok(source.includes("if (state.recurring.status === 'idle') _load();"));
  assert.ok(source.includes("LedgerAPI.viewRecurring(state.month ?? '')") && source.includes('if (ticket !== _ticket) return;'));
  // Every save answers with a toast and lg:reload; a row changed somewhere else is loaded again.
  assert.ok(/function _saved\(text\) \{\s*showMsg\(text\);\s*document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\);/.test(source));
  assert.ok(source.includes("const GONE = ['stale_write', 'recurring_not_found'];"));
  assert.ok(source.includes('LedgerAPI.updateRecurring({ id: f.id, expected_updated_at: _item(r.data, f.id).updated_at, ...body })'));
  assert.ok(source.includes('LedgerAPI.stopRecurring(f.id, _item(r.data, f.id).updated_at)'));
});

test('every value from the server is escaped, and the section holds no lists, rules or sums of its own', () => {
  const source = read('app/sections/recurring.js') + read('app/sections/recurring-list.js');
  // The three figures are drawn by the shared strip since 0.41, which escapes them (layout-frontend.cjs).
  for (const field of ['row.key', 'row.day_label', 'row.day', 'row.month_short', 'row.name', 'row.line',
    'row.tone', 'row.amount_text', 'row.note', 'item.line', 'item.tone', 'item.amount_text', 'd.all.title',
    'item.stop.ask', 'item.locked_reason', 'info.name_placeholder', 'info.day_hint', 'info.payee_hint', 'frequency.month_hint', 'category.description', 'category.payee.label',
    'draft.name', 'draft.amount', 'draft.day_of_month', 'draft.start_on', 'draft.end_on', 'side.label', 'side.hint', 'account.label', 'kind.kind_value', 'o.label', 'o.value']) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc(') || /===|\?|button\(|confirm\.label/.test(match[1]) || match[0] === '${row.name}', `${field}: ${match[0]}`);
  }
  // The shared pieces escape what they are given.
  assert.ok(source.includes("pageHead('Recurring', d.sub, ") && source.includes("warning(d.note, d.note_link)") && source.includes('emptyState(d.empty_icon, d.empty_text, ') && source.includes("statStrip(d.figures, { className: 'rec-figures' })")
    && source.includes('badge(flag.label, flag.tone)') && source.includes('badges(item.flags)') && source.includes('{ how: d.how }') && source.includes('recordHead(d)'));
  assert.ok(source.includes('button(row.confirm.label,') && source.includes('button(action.label,') && source.includes('button(item.stop.yes,') && source.includes('button(item.stop.label,'));
  // The words that are rules or lists are the server's.
  const code = source.replace(/^\s*\/\/.*$/gm, '');
  for (const word of ['monthly', 'weekly', 'quarterly', 'yearly', 'Monday', 'January', 'Expected income', 'Commitments', "'Confirm'", '>Confirm', 'upcoming', "'done'", "'due'", 'Stop from today', 'debt-repayment', 'adjustment', 'GBP', '£', 'Nothing is posted'])
    assert.equal(code.includes(word), false, word);
  // No arithmetic, formatting or dates worked out, no request built here.
  assert.equal(/toFixed|toLocaleString|parseFloat|parseInt|Number\(|Intl\.|Math\.|new Date|\.sort\(|\.reduce\(| [*\/] /.test(code), false);
  assert.equal(/fetch\(|getElementById|loadAll/.test(source), false);
  // innerHTML first, events after; listeners on the root.
  assert.ok(/mount\.innerHTML = `<div id="recRoot">\$\{recurringPage\(state\.recurring, state\.options\)\}<\/div>`;\s*_attachEvents\(\);/.test(source));
});

test('the styles Recurring uses exist, and its controls are reachable', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const rule of ['.datechip{', '.datechip b{', '.row-acts.due{', '.badge.b-positive{', '.badge.b-warning{', '.strip{', '.rt.rt-recurring{', '.fold{', '.acc-form{', '.acc-end{', '.acc-ask{'])
    assert.ok(css.includes(rule), rule);
});
