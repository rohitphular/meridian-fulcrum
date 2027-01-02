// A stand-in for the sheet and its server, for the Python integration tests
// that add rates, write checkpoints and prune: the real Apps Script files
// run here against an in-memory sheet, and are reached over loopback HTTP
// exactly as the job reaches the real web app. Nothing here touches the
// network beyond 127.0.0.1, the real sheet or the real backend.
//
//   GET  /exec?action=…   doGet, as sent (the caller's own session is checked)
//   POST /exec            doPost, as sent
//   GET  /tabs            every tab's cells, as the Sheets API would return them
//   POST /control         { op: 'clock', now } | { op: 'post', body } | { op: 'get', params }
//                         | { op: 'fail', action, times } | { op: 'cell', tab, id, column, value }
//                         | { op: 'property', key, value } (a Script Property; null removes it, no value reads it)
//                         | { op: 'rules' } (the rules of sheet-rules.gs, and every row that breaks one)
//                         | { op: 'row', tab, row } (a row typed under the last one) | { op: 'unrow', tab } (the last row goes)
//                         | { op: 'wipe', tabs, drop } (the rows of tabs, or the tabs, are lost)
//                         | { op: 'dropcolumn', tabs, column } (as a sheet made before the column existed)
//                         | { op: 'addcolumn', tab, column, value } (as a sheet made before the column was taken away)
//                         | { op: 'breakwrite', tab, times } (the next writes of rows to a tab fail)
//
// Started by tests/integration/conftest.py from the repository root; prints
// one line of JSON (port, session, secret, ids) once it is listening.
// All names and amounts are invented.
const http = require('node:http');
const path = require('node:path');
const { gasRuntime } = require(path.resolve(__dirname, '../../../tests/support/gas-runtime.cjs'));

const SECRET = 'stand-in-job-secret-0123456789abcdef';
// 20 October 2026: the cut-off a sync would set is 1 July, and nothing is before it yet.
const clock = { now: Date.parse('2026-10-20T12:00:00Z') };
const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET } });
const post = body => {
  clock.now += 1000;
  const response = runtime.post(body);
  if (response.ok !== true) throw new Error(`${body.action} refused: ${response.error}`);
  return response.data;
};

post({ action: 'seed_lookups' });
const rates = runtime.ctx.ratesSheet_();
for (const [rate_on, currency_code, rate] of [['2026-06-01', 'GBP', 68.1], ['2026-06-01', 'INR', 7800.5], ['2026-07-15', 'GBP', 68.42], ['2026-07-15', 'INR', 7868.3], ['2026-07-30', 'GBP', 68.9], ['2026-07-30', 'INR', 7900.25], ['2026-10-19', 'GBP', 70.01], ['2026-10-19', 'INR', 8210.4]]) {
  clock.now += 1000;
  runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on, currency_code, rate, source: 'script' }));
}
runtime.ctx.bumpDataVersion_();

const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-06-01', opening_balance: '0', ...fields }).id;
const ids = {
  bank: account({ name: 'Northern Current', opening_balance: '1000.10' }),
  rupees: account({ name: 'Rupee Savings', subtype_key: 'savings', currency_code: 'INR', opening_balance: '35200' }),
  card: account({ name: 'Blue Card', subtype_key: 'credit-card', opening_balance: '-463.20' }),
  property: account({ name: 'Flat', subtype_key: 'property', currency_code: 'INR', ownership_percent: '50', opening_balance: '9000000' }),
  // Opened inside the window: it never has anything before a cut-off.
  fresh: account({ name: 'New Saver', subtype_key: 'savings', tracking_from: '2026-09-10', opening_balance: '250' }),
};
post({ action: 'create_valuation', account_id: ids.property, valued_on: '2026-09-01', value: '12500000', note: 'estimate' });

const add = fields => post({ action: 'create_transaction', ...fields }).id;
const tx = {
  julyPay: add({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2100.10', occurred_at: '2026-07-01T09:00', payee_name: 'Acme Works', description: 'Salary' }),
  julyShop: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '54.20', occurred_at: '2026-07-05T18:30', payee_name: 'Corner Shop Express', beneficiaries: ['rohit', 'reena'] }),
  julyCard: add({ subcategory_key: 'eating-out', from_account_id: ids.card, from_amount: '31', occurred_at: '2026-07-06T20:00', description: 'Dinner' }),
  julyRupees: add({ subcategory_key: 'groceries', from_account_id: ids.rupees, from_amount: '1250.75', occurred_at: '2026-07-06T21:00', payee_name: 'Corner Shop' }),
  julyMove: add({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '500', to_account_id: ids.rupees, to_amount: '52750.55', occurred_at: '2026-07-20T10:00' }),
  julyRepay: add({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '120', to_account_id: ids.card, to_amount: '120', occurred_at: '2026-07-22T10:00' }),
  julyGone: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '9.99', occurred_at: '2026-07-21T10:00' }),
  lastMinute: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '0.10', occurred_at: '2026-07-31T23:59' }),
  firstMinute: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '7.07', occurred_at: '2026-08-01T00:00' }),
  augRepay: add({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '200', to_account_id: ids.card, to_amount: '200', occurred_at: '2026-08-07T10:00' }),
  octShop: add({ subcategory_key: 'groceries', from_account_id: ids.fresh, from_amount: '54.20', occurred_at: '2026-10-03T18:30', payee_name: 'Corner Shop', beneficiaries: ['rohit', 'aryan'] }),
};
const stamp = id => runtime.ctx.isoText_(runtime.ctx.findTransaction_(id).updated_at);
post({ action: 'delete_transaction', id: tx.julyGone, expected_updated_at: stamp(tx.julyGone) });
const payee = name => runtime.ctx.sheetToObjects(runtime.ctx.payeesSheet_()).find(row => row.name === name).id;
const payees = { express: payee('Corner Shop Express'), shop: payee('Corner Shop') };

// The session the tests act with. A session does not outlive a month, so moving the clock signs in again.
let token = runtime.token;

// action → how many of the next calls to refuse before they reach the server.
const failing = {};

function control(body) {
  if (body.op === 'clock') { clock.now = Date.parse(body.now); token = runtime.ctx.createSession_().token; return { token }; }
  if (body.op === 'post') { clock.now += 1000; return runtime.anon.post({ ...body.body, token }); }
  if (body.op === 'get') return runtime.anon.get({ ...body.params, token });
  if (body.op === 'property') {
    if (body.value === null) runtime.props.store.delete(body.key);
    else if (body.value !== undefined) runtime.props.store.set(body.key, String(body.value));
    return { value: runtime.props.store.has(body.key) ? runtime.props.store.get(body.key) : null };
  }
  if (body.op === 'fail') { failing[body.action] = body.times; return {}; }
  if (body.op === 'break') {
    // The next `times` removals of rows from a tab fail, as when Sheets fails or Apps Script stops a request part-way.
    const sheet = runtime.sheets.find(tab => tab.name === body.tab);
    const real = sheet.deleteRows.bind(sheet);
    let left = body.times;
    sheet.deleteRows = (start, count) => { if (left > 0) { left--; throw new Error('stand_in_delete_failure'); } return real(start, count); };
    return {};
  }
  if (body.op === 'cell') {
    const sheet = runtime.sheets.find(tab => tab.name === body.tab);
    const row = sheet.rows.find(cells => cells[sheet.rows[0].indexOf('id')] === body.id);
    row[sheet.rows[0].indexOf(body.column)] = body.value;
    runtime.ctx.bumpDataVersion_();
    return {};
  }
  // What the app's own check of the sheet says (sheet-rules.gs), and the rules it goes by.
  if (body.op === 'rules') { runtime.ctx.bumpDataVersion_(); return { rules: runtime.ctx.sheetRules_(), problems: runtime.ctx.brokenRules_() }; }
  // A row put in by hand under the last one; id and stamps are made unless given.
  if (body.op === 'row') {
    const sheet = runtime.sheets.find(tab => tab.name === body.tab);
    const row = { id: require('node:crypto').randomUUID(), created_at: new Date(clock.now).toISOString(), updated_at: new Date(clock.now).toISOString(), ...body.row };
    sheet.rows.push(sheet.rows[0].map(column => row[column] === undefined || row[column] === null ? '' : row[column]));
    runtime.ctx.bumpDataVersion_();
    return { id: row.id, row: sheet.rows.length };
  }
  // An empty tab, as the server makes it the first time it is needed.
  if (body.op === 'make') { runtime.ctx[{ account_checkpoints: 'checkpointsSheet_', account_terms: 'termsSheet_', recurring_exclusions: 'recurringExclusionsSheet_' }[body.tab]]().appendRow(['x']); const made = runtime.sheets.find(tab => tab.name === body.tab); made.rows.splice(1); runtime.ctx.bumpDataVersion_(); return {}; }
  if (body.op === 'unrow') { runtime.sheets.find(tab => tab.name === body.tab).rows.pop(); runtime.ctx.bumpDataVersion_(); return {}; }
  if (body.op === 'wipe') {
    // The sheet is lost: every row under the header goes from the given tabs (all but audit_access when none
    // are given), or the tabs themselves when `drop` is set, as in a new spreadsheet.
    const names = Array.isArray(body.tabs) ? body.tabs : runtime.sheets.map(tab => tab.name).filter(name => name !== 'audit_access');
    names.forEach(name => {
      const at = runtime.sheets.findIndex(tab => tab.name === name);
      if (at === -1) return;
      if (body.drop === true) runtime.sheets.splice(at, 1);
      else runtime.sheets[at].rows.length = Math.min(1, runtime.sheets[at].rows.length);
    });
    runtime.ctx.bumpDataVersion_();
    return {};
  }
  if (body.op === 'addcolumn') {
    runtime.sheets.find(entry => entry.name === body.tab).rows.forEach((row, n) => row.splice(1, 0, n === 0 ? body.column : body.value));
    runtime.ctx.bumpDataVersion_();
    return {};
  }
  if (body.op === 'dropcolumn') {
    for (const tab of runtime.sheets.filter(entry => body.tabs.includes(entry.name))) {
      const at = tab.rows[0].indexOf(body.column);
      if (at !== -1) tab.rows.forEach(row => row.splice(at, 1));
    }
    runtime.ctx.bumpDataVersion_();
    return {};
  }
  if (body.op === 'breakwrite') {
    // The next `times` writes of rows to a tab fail, as when Apps Script stops a request part-way.
    const sheet = runtime.sheets.find(tab => tab.name === body.tab);
    const real = sheet.getRange.bind(sheet);
    let left = body.times;
    sheet.getRange = (...args) => {
      const range = real(...args);
      const write = range.setValues;
      range.setValues = values => { if (left > 0) { left--; throw new Error('stand_in_write_failure'); } return write(values); };
      return range;
    };
    return {};
  }
  throw new Error('unknown_op');
}

const server = http.createServer((request, response) => {
  const chunks = [];
  request.on('data', chunk => chunks.push(chunk));
  request.on('end', () => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const text = Buffer.concat(chunks).toString('utf8');
    let status = 200, answer;
    try {
      if (url.pathname === '/tabs') {
        answer = { timezone: 'Europe/London', tabs: Object.fromEntries(runtime.sheets.filter(sheet => sheet.name !== 'audit_access').map(sheet => [sheet.name, sheet.rows])) };
      } else if (url.pathname === '/control') {
        answer = control(JSON.parse(text));
      } else if (url.pathname === '/exec') {
        const fields = request.method === 'POST' ? JSON.parse(text) : Object.fromEntries(url.searchParams);
        if (failing[fields.action] > 0) { failing[fields.action]--; status = 500; answer = { error: 'stand_in_failure' }; }
        else { clock.now += 1000; answer = request.method === 'POST' ? runtime.anon.post(fields) : runtime.anon.get(fields); }
      } else { status = 404; answer = {}; }
    } catch (error) { status = 500; answer = { error: String(error.message) }; }
    const data = Buffer.from(JSON.stringify(answer));
    response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': data.length });
    response.end(data);
  });
});
server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ port: server.address().port, token: runtime.token, secret: SECRET, ids: { ...ids, tx, payees } }) + '\n');
});
// The tests close stdin when they are done: stop with them, whatever else happens.
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
