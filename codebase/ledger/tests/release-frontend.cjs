// Release (task 18), browser side: the polish pass's fixes stay fixed (touch
// targets, the header at phone widths, icons on every action, a focus ring on
// everything that takes focus), and the reset words and the setup names are
// the same everywhere they are written.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));

// Every declaration block for one selector, in or out of a media query.
const blocks = selector => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp('(?:^|[{},])\\s*' + escaped + '\\s*\\{([^}]*)\\}', 'gm'))].map(match => match[1]);
};
const px = (block, property) => {
  const found = new RegExp('(?:^|;)\\s*' + property + '\\s*:\\s*(\\d+(?:\\.\\d+)?)px').exec(block);
  return found === null ? null : Number(found[1]);
};

test('the month arrows, the month list and the banner\'s dismiss button are 44px targets at every width', () => {
  for (const [selector, property] of [['.monthbox button', 'width'], ['.monthbox .month-now', 'min-height'], ['.toast button', 'width'], ['.toast button', 'min-height']]) {
    const sizes = blocks(selector).map(block => px(block, property)).filter(size => size !== null);
    assert.ok(sizes.length > 0, `${selector} sets ${property}`);
    for (const size of sizes) assert.ok(size >= 44, `${selector} ${property} is ${size}px`);
  }
});

test('no text in the dock is set under 11px', () => {
  for (const block of blocks('.dock button')) {
    const size = px(block, 'font-size');
    assert.ok(size === null || size >= 11, `.dock button font-size is ${size}px`);
  }
});

test('on a phone the month is the title of the bar: the mark, the currency and the theme are not in it, and the More sheet has the last two (0.57)', () => {
  const pages = read('app/style/ledger-pages.css'), html = read('app/index.html');
  assert.ok(pages.includes(".app:not(.locked) #themeToggle,#ccyBadge,.top:has(.month-now:not([hidden])) .brand,.top:has(.month-now:not([hidden])) #ratesNote{display:none}"));
  assert.match(html, /<button type="button" id="moreTheme" role="switch" aria-checked="false">/);
  assert.ok(html.indexOf('id="moreSheet"') < html.indexOf('id="moreTheme"') && html.indexOf('id="moreTheme"') < html.indexOf('id="moreCcy"'));
});

test('everything that takes focus shows the focus ring', () => {
  const rule = /([^{}]*)\{outline:2px solid var\(--ember\);outline-offset:1px\}/.exec(css);
  assert.ok(rule !== null);
  for (const selector of ['select:focus', 'input:focus', 'textarea:focus', 'button:focus-visible', '.tap:focus-visible', 'summary:focus-visible', '[tabindex]:focus-visible']) {
    assert.ok(rule[1].split(',').map(part => part.trim()).includes(selector), `${selector} has the ring`);
  }
  assert.doesNotMatch(css, /outline:\s*(none|0)\b/);
});

// One call of `button(` in a source text, with its arguments.
const calls = source => {
  const found = [];
  for (const match of source.matchAll(/(?<![A-Za-z_.])button\(/g)) {
    let index = match.index + match[0].length;
    let depth = 1;
    let quote = null;
    for (; index < source.length && depth > 0; index++) {
      const char = source[index];
      if (quote !== null) { if (char === '\\') index++; else if (char === quote) quote = null; }
      else if (char === "'" || char === '"' || char === '`') quote = char;
      else if (char === '(') depth++;
      else if (char === ')') depth--;
    }
    found.push(source.slice(match.index, index));
  }
  return found;
};

test('every action button in a section carries an icon beside its words', () => {
  const files = fs.readdirSync(path.join(ROOT, 'app/sections')).filter(file => file.endsWith('.js') && file !== 'sections.js');
  let seen = 0;
  for (const file of files) {
    const source = read('app/sections/' + file);
    for (const call of calls(source)) {
      seen++;
      assert.match(call, /iconName/, `${file}: ${call.slice(0, 80)}`);
    }
    // A button written out by hand starts with its icon too. Chips that only switch something on or off
    // (aria-pressed) and rows of a pick list are choices, not actions; nor is a table heading that sorts its column (0.45).
    for (const match of source.matchAll(/<button\b([^>]*)>(?!\$\{icon\()([^<$]{1,40})/g)) {
      assert.match(match[1], /aria-pressed|data-pick|data-kind|data-sort/, `${file}: ${match[0].slice(0, 80)}`);
    }
  }
  assert.ok(seen >= 30, `${seen} button calls read`);
});

test('the reset is not offered anywhere in the page', () => {
  const walk = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(dir + '/' + entry.name) : [dir + '/' + entry.name]);
  for (const file of [...walk('app'), ...walk('_shared')].filter(name => /\.(js|html)$/.test(name))) {
    assert.doesNotMatch(read(file), /reset_data|LEDGER_RESET|CLEAR ALL LEDGER DATA/, file);
  }
});

test('the confirmation words and the two switches are written the same in the backend, the job, its start script and the README', () => {
  const config = read('api/app-config.gs');
  const words = /RESET_CONFIRM_TEXT\s*=\s*'([^']+)'/.exec(config)[1];
  const property = /RESET_ALLOWED_PROPERTY\s*=\s*'([^']+)'/.exec(config)[1];
  assert.equal(words, 'CLEAR ALL LEDGER DATA');
  const job = read('jobs/sync/reset.py');
  assert.equal(/^CONFIRM_TEXT = "([^"]+)"/m.exec(job)[1], words);
  const variable = /^SWITCH = "([^"]+)"/m.exec(job)[1];
  const on = /^SWITCH_ON = "([^"]+)"/m.exec(job)[1];
  assert.equal(/RESET_ALLOWED_VALUE\s*=\s*'([^']+)'/.exec(config)[1], on);
  const script = read('jobs/cicd/start-up.sh');
  assert.ok(script.includes(`"${words}"`), 'start-up.sh checks the same words');
  assert.ok(script.includes(variable));
  const readme = read('README.md');
  assert.ok(readme.includes(`${variable}=${on} make reset CONFIRM='${words}'`), 'the README gives the command exactly');
  assert.ok(readme.includes('`' + property + '`'));
});

test('the README names every Script Property and every environment variable, and gives no value', () => {
  const readme = read('README.md');
  const config = read('api/app-config.gs');
  const properties = [...config.matchAll(/^const \w+_PROPERTY\s*=\s*'([^']+)'/gm)].map(match => match[1]);
  assert.ok(properties.length >= 6, `${properties.length} Script Properties found`);
  const job = read('jobs/core/config.py');
  const variables = [...new Set([...job.matchAll(/"((?:LEDGER|MERIDIAN)_[A-Z_]+)"/g)].map(match => match[1]))];
  assert.ok(variables.length >= 12, `${variables.length} environment variables found`);
  for (const name of [...properties, ...variables, 'LEDGER_JOB_SECRET', 'LEDGER_RESET']) assert.ok(readme.includes('`' + name + '`'), `${name} is named`);
  // Names only: no assignment of anything that looks like a secret, an id or an address of the deployment.
  assert.doesNotMatch(readme, /script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}/);
  assert.doesNotMatch(readme, /(PIN|SECRET|PASSWORD)\s*=\s*\S/);
  // The runbook is pointed at, not copied.
  assert.ok(readme.includes('(cicd/README.md)'));
});
