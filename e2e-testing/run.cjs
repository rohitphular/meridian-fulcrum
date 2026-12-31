#!/usr/bin/env node
// The release test of Ledger: from an empty app through everything it does, at desktop and then at phone size.
//
//   node e2e-testing/run.cjs                 the live app; asks for the PIN once
//   node e2e-testing/run.cjs --copy          a made-up copy on this computer; asks for nothing
//     --size=desktop | phone                 one size only
//     --part=accounts,budget                 those parts, and the steps they build on
//     --today=2027-01-31                     the day it is, on the copy
//     --slow                                 the copy answers as slowly as Google does
//     --rough                                on the copy, some saves are lost, before or after they are made
//     --list                                 every step, without running any
//
// It CLEARS the app first, more than once: see README.md.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, LEDGER, live, copy, ready } = require('./support/site.cjs');
const { Steps } = require('./support/steps.cjs');
const { hands } = require('./support/hands.cjs');
const { looks } = require('./support/looks.cjs');
const { askPin } = require('./support/ask-pin.cjs');
const { sent, uncovered } = require('./support/coverage.cjs');
const { start, lookOver, EXPECTED_OUTSIDE } = require(path.join(LEDGER, 'tests/e2e/support/harness.cjs'));

const option = name => process.argv.slice(2).find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = name => process.argv.includes(`--${name}`);
const SIZES = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const PARTS = fs.readdirSync(path.join(__dirname, 'parts')).filter(name => name.endsWith('.cjs')).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

// What every part is handed: the page's hands, and what the steps keep for each other.
function build(folder, me) {
  const steps = new Steps(folder);
  for (const file of PARTS) { steps.part = file.replace(/^\d+-|\.cjs$/g, ''); require(path.join(__dirname, 'parts', file))(steps, me); }
  return steps;
}

async function main() {
  const onCopy = flag('copy');
  if (flag('list')) { for (const step of build('', new Proxy({}, { get: () => () => '' })).list) console.log(`${step.part}: ${step.name}${step.only === null ? '' : ` (${step.only} only)`}`); return 0; }
  const parts = (option('part') ?? '').split(',').filter(Boolean);
  const sizes = option('size') === undefined ? Object.keys(SIZES) : [option('size')];
  if (sizes.some(size => SIZES[size] === undefined)) throw new Error('--size is desktop or phone');

  console.log(onCopy ? 'Ledger release test, on a made-up copy.' : 'Ledger release test, on the LIVE app and its Google sheet.\nIt clears everything in them, more than once. Once real data is in (planned for 1 January 2027) it must not be run like this.');
  if (!onCopy) console.log(`The live app is ${await ready()}, as this folder is, and the database answers.`);
  const site = onCopy ? await copy(option('today') ?? null, flag('slow'), flag('rough')) : live(await askPin());
  const folder = path.join(__dirname, 'reports', new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-') + (onCopy ? '-copy' : '-live') + (sizes.length === 1 ? `-${sizes[0]}` : ''));
  fs.mkdirSync(path.join(folder, 'pictures'), { recursive: true });
  const all = [];
  let steps = null;
  const began = Date.now();
  try {
    for (const size of sizes) {
      const app = await start({ ...SIZES[size], site: { ...site, close: async () => {} } });
      const actions = sent(app.page);
      try {
        if (size === 'phone') await app.page.asPhone();
        const me = hands(app, () => Date.now() + site.clockOffset);
        Object.assign(me, looks({ app, size, folder, lookOver, ownOutside: EXPECTED_OUTSIDE, drops: site.live || site.rough }), { size, site, phone: size === 'phone', kept: {}, excused: {}, folder });
        steps = build(folder, me);
        steps.results = all;
        steps.excused = me.excused;
        steps.about = `On ${site.name}, ${new Date(began).toLocaleString('en-GB')}.`;
        await steps.run(size, parts, {
          before: async () => { me.complaints(); me.held.splice(0); },
          after: async () => { const said = me.complaints(); if (said.length > 0) throw new Error(`the page complained:\n${said.join('\n')}`); return [...(me.drops.length === 0 ? [] : ['the connection dropped, and the app coped:', ...me.drops]), ...(me.held.length === 0 ? [] : ['a change was not answered, and was asked for again:', ...me.held])].join('\n'); },
          failed: async step => {
            const name = `failed-${size}-${step.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 70)}.png`;
            await app.page.screenshot(path.join(folder, name));
            // The next step starts from a page of its own, whatever this one left behind.
            await app.setOffline(false).catch(() => {});
            await app.page.reload(); await app.settled().catch(() => {});
            me.complaints();
            return name;
          },
        });
        if (parts.length === 0) { const left = uncovered(ROOT, actions, size, steps.excused); steps.note(size, 'coverage', 'every change the server knows was asked for by the page', left.length === 0 ? '' : `never sent: ${left.join(', ')}`); }
      } finally { await app.stop(); }
    }
  } finally { await site.close(); }
  steps.report(true);
  console.log(`\n${steps.passed ? 'PASSED' : 'FAILED'}: ${steps.count('pass')} passed, ${steps.count('fail')} failed, ${steps.count('not run')} not run, in ${Math.round((Date.now() - began) / 60000)} min.\nReport: ${path.join(folder, 'report.html')}`);
  return steps.passed ? 0 : 1;
}

main().then(code => process.exit(code), error => { console.error(`\nThe run stopped: ${error.message}`); process.exit(2); });
