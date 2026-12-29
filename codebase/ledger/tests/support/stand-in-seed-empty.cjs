// An empty book for the stand-in (stand-in-server.cjs): the lists every sheet
// starts with (categories, account types, currencies, people) and rates for
// the last months, and nothing else: no account, no payee, no transaction. It
// is what a first import is tried on (tests/support/import/).
//
//   make ledger-stand-in SEED=empty
//
// Answers {}: there is no account to name.
'use strict';
const crypto = require('node:crypto');

module.exports = function seedEmpty(runtime) {
  const seeded = runtime.post({ action: 'seed_lookups' });
  if (seeded.ok !== true) throw new Error(`stand-in seed: seed_lookups was refused: ${seeded.error}`);

  const today = runtime.ctx.todayText_();
  const month = today.slice(0, 7);
  // The month `n` months before this one, as yyyy-MM.
  const back = n => { const d = new Date(`${month}-15T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 7); };

  // Rates for the months a first import reaches back over (the backend fetches them from outside; here they are written in).
  const rates = runtime.ctx.ratesSheet_();
  const header = rates.rows[0];
  const stamp = `${today}T08:00:00.000Z`;
  for (const day of [...[5, 4, 3, 2, 1].map(n => `${back(n)}-01`), `${month}-01`, today]) {
    for (const [currency, rate] of [['GBP', 91.4978], ['INR', 10792.6]]) {
      const row = { id: crypto.randomUUID(), rate_on: day, currency_code: currency, rate, source: 'script', created_at: stamp, updated_at: stamp, deleted_at: '' };
      if (!rates.rows.some(existing => existing[header.indexOf('rate_on')] === day && existing[header.indexOf('currency_code')] === currency)) rates.rows.push(header.map(name => row[name] ?? ''));
    }
  }
  runtime.ctx.bumpDataVersion_();
  return {};
};
