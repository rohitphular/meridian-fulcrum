// The steps of a run: what each needs before it, how each ended, and the report.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const escape = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

class Steps {
  constructor(folder) {
    this.folder = folder;
    this.list = [];      // { part, name, needs, only, run }
    this.results = [];   // { size, part, name, state, ms, why, picture }
    this.part = '';
  }

  // `needs`: names of steps this one builds on. `only`: 'desktop' or 'phone', for what only one of them has.
  add(name, { needs = [], only = null } = {}, run) {
    if (this.list.some(step => step.name === name)) throw new Error(`two steps are called "${name}"`);
    for (const need of needs) if (!this.list.some(step => step.name === need)) throw new Error(`"${name}" needs "${need}", which is not before it`);
    this.list.push({ part: this.part, name, needs, only, run });
  }

  // The steps of the parts asked for, and every step those build on.
  chosen(parts) {
    if (parts.length === 0) return this.list;
    const wanted = new Set(this.list.filter(step => parts.some(part => step.part.includes(part))).map(step => step.name));
    if (wanted.size === 0) throw new Error(`no part is called ${parts.join(', ')}: ${[...new Set(this.list.map(step => step.part))].join(', ')}`);
    for (const step of [...this.list].reverse()) if (wanted.has(step.name)) step.needs.forEach(need => wanted.add(need));
    return this.list.filter(step => wanted.has(step.name));
  }

  // Runs them at one size. A step whose ground is missing is "not run", never passed.
  async run(size, parts, { before, after, failed }) {
    const ended = new Map();
    for (const step of this.chosen(parts)) {
      if (step.only !== null && step.only !== size) { ended.set(step.name, 'pass'); continue; }
      const missing = step.needs.find(need => ended.get(need) !== 'pass');
      const result = { size, part: step.part, name: step.name, state: 'pass', ms: 0, why: '', picture: '' };
      if (missing !== undefined) { result.state = 'not run'; result.why = `it builds on "${missing}"`; }
      else {
        const began = Date.now();
        try { await before(step); await step.run(); result.why = await after(step) ?? ''; }
        catch (error) { result.state = 'fail'; result.why = String(error?.message ?? error); result.picture = await failed(step, error).catch(() => ''); }
        result.ms = Date.now() - began;
      }
      ended.set(step.name, result.state);
      this.results.push(result);
      console.log(`${{ pass: '  ok  ', fail: ' FAIL ', 'not run': '  --  ' }[result.state]} ${size.padEnd(7)} ${step.part}: ${step.name} (${(result.ms / 1000).toFixed(1)} s)${result.why === '' ? '' : `\n         ${result.why.split('\n').slice(0, 12).join('\n         ')}`}`);
      this.report();
    }
  }

  note(size, part, name, why) { this.results.push({ size, part, name, state: why === '' ? 'pass' : 'fail', ms: 0, why, picture: '' }); this.report(); console.log(`${why === '' ? '  ok  ' : ' FAIL '} ${size.padEnd(7)} ${part}: ${name}${why === '' ? '' : `\n         ${why}`}`); }

  count(state) { return this.results.filter(result => result.state === state).length; }
  get passed() { return this.results.length > 0 && this.results.every(result => result.state === 'pass'); }

  // Written after every step, so a run that is cut short still leaves what it found.
  report(done = false) {
    const pictures = fs.existsSync(path.join(this.folder, 'pictures')) ? fs.readdirSync(path.join(this.folder, 'pictures')).filter(name => name.endsWith('.png')).sort() : [];
    const rows = this.results.map(one => `<tr class="${one.state.replace(' ', '')}"><td>${one.state}</td><td>${one.size}</td><td>${escape(one.part)}</td><td>${escape(one.name)}${one.why === '' ? '' : `<pre>${escape(one.why)}</pre>`}${one.picture === '' ? '' : `<a href="${one.picture}"><img src="${one.picture}" alt="The screen when it failed" loading="lazy"></a>`}</td><td>${(one.ms / 1000).toFixed(1)} s</td></tr>`).join('\n');
    fs.writeFileSync(path.join(this.folder, 'report.html'), `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ledger release test</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:24px;color:#17202c;background:#fff}h1{font-size:22px}table{border-collapse:collapse;width:100%}td{border-top:1px solid #d5dbe3;padding:6px 8px;vertical-align:top}pre{white-space:pre-wrap;margin:6px 0;color:#9b1c1c}img{max-width:320px;border:1px solid #d5dbe3}.fail td:first-child{color:#9b1c1c;font-weight:700}.notrun td:first-child{color:#8a5a00;font-weight:700}.all{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0}figcaption{font-size:13px}</style>
<h1>Ledger release test: ${done ? (this.passed ? 'passed' : 'failed') : 'not finished'}</h1>
<p>${this.count('pass')} passed, ${this.count('fail')} failed, ${this.count('not run')} not run. ${escape(this.about ?? '')}</p>
<table>${rows}</table>
<h2>Every screen, to look through</h2><div class="all">${pictures.map(name => `<figure><a href="pictures/${name}"><img src="pictures/${name}" alt="${name}" loading="lazy"></a><figcaption>${escape(name.replace('.png', ''))}</figcaption></figure>`).join('\n')}</div></html>`);
    fs.writeFileSync(path.join(this.folder, 'results.json'), JSON.stringify(this.results, null, 1));
  }
}

module.exports = { Steps };
