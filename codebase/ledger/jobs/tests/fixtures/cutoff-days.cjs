// For the job's tests: what the real Apps Script files say today is, and the
// cut-off for it, at many instants in many home timezones. Reads
// { zones: [...], instants: [...] } on stdin; prints { zone: [[today, cutoff], ...] }.
// A zone of null is a sheet with no home_timezone row at all.
const path = require('node:path');
const { gasRuntime } = require(path.resolve(__dirname, '../../../tests/support/gas-runtime.cjs'));

let input = '';
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const { zones, instants } = JSON.parse(input);
  const out = {};
  for (const zone of zones) {
    const clock = { now: Date.parse('2026-10-20T12:00:00Z') };
    const runtime = gasRuntime({ clock });
    runtime.post({ action: 'seed_lookups' });
    if (zone !== null) {
      // Written the way a hand edit of the settings tab would leave it: nothing checks the value.
      runtime.ctx.appendObject_(runtime.ctx.settingsSheet_(), runtime.ctx.stampCreate_({ key: 'home_timezone', value: zone }));
      runtime.ctx.bumpDataVersion_();
    }
    out[String(zone)] = instants.map(iso => {
      clock.now = Date.parse(iso);
      runtime.ctx.newExecution_();
      const today = runtime.ctx.todayText_();
      return [today, runtime.ctx.cutoffFor_(today)];
    });
  }
  process.stdout.write(JSON.stringify(out));
});
