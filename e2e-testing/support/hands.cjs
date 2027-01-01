// What a person does with the app: opens a screen, fills in a form, presses a button, reads what it says.
'use strict';
const { openGroups } = require('../../codebase/ledger/tests/e2e/support/harness.cjs');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// What the app says when nobody can tell whether a change was saved, or another one is still being saved. Google
// sometimes holds one save for minutes (until it ends it, at six), and then every other change is told to wait.
const UNSAVED = ['the app cannot tell whether this was saved', 'Another change is being saved. Try again in a moment.'];
const KEPT = 'the server did not answer. It is sent again by itself';
const HELD_MS = 8 * 60000;

function hands(app, now) {
  const page = app.page;
  const q = JSON.stringify;
  // Requests to the backend that have no answer yet: a screen is done when there are none.
  const waiting = new Set();
  let last = 0;
  page.browser.connection.listeners.add(({ sessionId, method, params }) => {
    if (sessionId !== page.sessionId) return;
    // Another page: what the last one had asked for was cut off, and is never said to have ended.
    if (method === 'Page.frameNavigated' && params.frame.parentId === undefined) { waiting.clear(); last = Date.now(); }
    if (method === 'Network.requestWillBeSent' && /\/exec(\?|$)/.test(params.request.url)) { waiting.add(params.requestId); last = Date.now(); }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') { if (waiting.delete(params.requestId)) last = Date.now(); }
  });
  const until = async (check, message) => { const end = Date.now() + page.patience * 2; while (!check()) { if (Date.now() > end) throw new Error(`Timed out waiting for ${message}`); await new Promise(done => setTimeout(done, 20)); } };
  const quiet = async () => { await until(() => waiting.size === 0 && Date.now() - last > 120, 'the server to answer'); await app.idle(); };

  // A press lands on the thing itself, or it is a fault. (A message still at the foot of the page is put away first, as a person would.)
  const press = page.click.bind(page);
  const over = (selector, text) => page.eval(`(() => {
    const seen = n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== 'hidden'; };
    const node = [...document.querySelectorAll(${q(selector)})].find(n => seen(n) && (${q(text)} === null || n.textContent.replace(/\\s+/g, ' ').includes(${q(text)})));
    if (node === undefined) return '';
    const r = node.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (top === null || node.contains(top) || top.contains(node) || top.closest('label')?.contains(node)) return '';
    return top.closest('#msgBanner') !== null ? 'message' : (top.id || top.className || top.tagName) + ' "' + top.textContent.trim().slice(0, 40) + '"';
  })()`);
  page.click = async (selector, text = null) => {
    await page.locate(selector, text);
    let covered = await over(selector, text);
    if (covered === 'message') { await press('#msgClose'); await page.waitFor(`document.getElementById('msgBanner').classList.contains('hidden')`, { message: 'the message to go' }); await page.locate(selector, text); covered = await over(selector, text); }
    if (covered !== '') throw new Error(`${selector}${text === null ? '' : ` "${text}"`} cannot be pressed: ${covered} is over it`);
    await press(selector, text);
  };
  // Long lists start as closed groups (0.99): opens every one on the screen.
  const unfold = async () => { await openGroups(page); await quiet(); };
  const today = new Date(now()).toISOString().slice(0, 10);
  const me = {
    page, app, today,
    // Day `d` of the month `back` months before this one, yyyy-MM-dd; never after today.
    day(back, d) {
      const at = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back, d)).toISOString().slice(0, 10);
      return at > today ? today : at;
    },
    // Day `d` of the month after this one.
    nextMonthDay: d => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), d)).toISOString().slice(0, 10),
    month: back => me.day(back, 1).slice(0, 7),
    monthName: back => `${MONTHS[Number(me.month(back).slice(5)) - 1]} ${me.month(back).slice(0, 4)}`,
    monthOf: iso => MONTHS[Number(iso.slice(5, 7)) - 1],
    // 'Dec 2026', and after this month for a number below zero (never today's day: that may not be in it).
    shortMonth(back) { const at = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - back; return `${MONTHS[at % 12].slice(0, 3)} ${Math.floor(at / 12)}`; },
    dayName: iso => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${iso.slice(0, 4)}`,

    // What the amounts of `months` ({ months back: amount }) come to within this calendar year.
    inThisYear: months => me.inYear(today.slice(0, 4), months),
    inYear: (year, months) => Object.entries(months).reduce((sum, [back, amount]) => sum + (me.month(Number(back)).slice(0, 4) === year ? amount : 0), 0),
    // An amount as the screens write it: pounds("1234.5") is £1,234.50; whole(1234.5) is £1,235.
    pounds: amount => `\u00a3${Number(amount).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    whole: amount => `\u00a3${Math.round(amount).toLocaleString('en-GB')}`,
    number: text => Number(text.replace(/[^\d.\u2212-]/g, '').replace('\u2212', '-')),

    // Types the PIN and waits for the app, or says why it was refused.
    async unlock() {
      await page.fill('#pinInput', me.site.pin);
      if (await me.has('#totpInput')) await page.fill('#totpInput', me.site.code);
      await page.press('Enter');
      await page.waitFor(`document.getElementById('pinOverlay').classList.contains('hidden') || !document.getElementById('pinErrorBox').classList.contains('hidden')`, { message: 'the answer to the PIN' });
      if (await me.has('#pinErrorBox')) throw new Error(`the app did not open: ${await app.text('#pinError')}`);
      await app.settled();
    },

    // The network is really gone, for the page and for what works behind it, and comes back.
    async offline(gone) {
      const conditions = { offline: gone, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
      const send = (method, session) => page.browser.connection.send(method, conditions, session).catch(() => {});
      for (const method of ['Network.emulateNetworkConditions', 'Network.overrideNetworkState']) {
        await send(method, page.sessionId);
        await page.browser.eachWorker(session => send(method, session));
      }
      await page.waitFor(`navigator.onLine === ${!gone}`, { message: `the page to be ${gone ? 'offline' : 'online'}` });
      const reached = await page.eval(`fetch(${q(me.site.pageUrl)}.replace(/[^/]*$/, 'manifest.webmanifest') + '?release=' + Date.now(), { cache: 'no-store' }).then(() => true, () => false)`);
      if (reached === gone) throw new Error(gone ? 'the network was not cut' : 'the network did not come back');
    },

    has: selector => page.eval(`[...document.querySelectorAll(${q(selector)})].some(n => n.getClientRects().length > 0)`),
    text: selector => app.text(selector),
    // (What is in a closed group is looked for after a moment: the screen may still be on its way.)
    async says(selector, words) {
      const there = () => page.eval(`(document.querySelector(${q(selector)})?.innerText ?? '').replace(/\\s+/g, ' ').includes(${q(words)})`);
      for (let n = 0; n < 15 && !await there(); n++) await new Promise(done => setTimeout(done, 100));
      if (!await there()) await openGroups(page);
      return app.says(selector, words);
    },
    // The message at the foot of the page.
    // (A save pressed again after its answer was lost may be told it was in already.)
    told: words => page.waitFor(`(text => text.includes(${q(words)}) || ${me.pressedAgain} && text.includes('Already saved.'))(document.getElementById('msgText')?.textContent ?? '')`, { message: `the message "${words}"` }),
    // The part of the page does not say this, once the app has caught up.
    async silent(selector, words) { await quiet(); await unfold(); await page.waitFor(`!(document.querySelector(${q(selector)})?.innerText ?? '').replace(/\\s+/g, ' ').includes(${q(words)})`, { message: `${selector} to stop saying "${words}"` }); },

    async open(section) { await app.open(section); },
    // A button by its words, inside `within`.
    async press(words, within = '#view') {
      const found = await page.eval(`(() => { const all = [...document.querySelectorAll(${q(within)} + ' button, ' + ${q(within)} + ' a, ' + ${q(within)} + ' summary')].filter(n => n.getClientRects().length > 0 && (n.textContent.replace(/\\s+/g, ' ').trim() === ${q(words)} || n.getAttribute('aria-label') === ${q(words)}));
        document.querySelectorAll('[data-pack-press]').forEach(n => n.removeAttribute('data-pack-press')); if (all.length === 0) return false; all[0].setAttribute('data-pack-press', ''); return true; })()`);
      if (!found) throw new Error(`there is no "${words}" button in ${within}: ${await page.eval(`[...document.querySelectorAll(${q(within)} + ' button')].filter(n => n.getClientRects().length > 0).map(n => n.textContent.trim()).join(' | ')`)}`);
      await page.click('[data-pack-press]');
    },
    // The one of a list whose first line is `words`.
    async choose(list, words) {
      await page.waitFor(`(() => { document.querySelectorAll('[data-pack-one]').forEach(n => n.removeAttribute('data-pack-one')); const one = [...document.querySelectorAll(${q(list)})].find(n => n.getClientRects().length > 0 && n.innerText.split('\\n').some(line => line.trim() === ${q(words)})); if (one === undefined) return false; one.setAttribute('data-pack-one', ''); return true; })()`, { message: `${list} to offer "${words}"` });
      await page.click('[data-pack-one]');
    },
    // The screen's main action. (An empty list on a phone offers it in words, under its text.)
    async fresh(section, button, words) { await me.open(section); if (await me.has(button)) await page.click(button); else await me.press(words); await app.idle(); },
    // A date or a time: the field's own picker cannot be typed into the same way everywhere.
    async set(selector, value) {
      await page.locate(selector);   // (which opens "More details" when it is in there)
      await page.call((sel, text) => {
        const node = document.querySelector(sel);
        if (node === null) throw new Error(`no field ${sel}`);
        node.focus(); node.value = text;
        node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true }));
      }, selector, value);
    },
    // Chooses the option whose words are, or start with, `words`.
    async pick(selector, words) {
      await page.locate(selector);
      const value = await page.call((sel, text) => {
        const node = [...document.querySelectorAll(sel)].find(n => n.getClientRects().length > 0);
        const all = [...node.options], said = o => o.textContent.trim();
        const one = all.find(o => said(o) === text) ?? all.find(o => said(o).startsWith(text));
        if (one === undefined) throw new Error(`${sel} does not offer "${text}": ${all.map(said).join(', ')}`);
        return one.value;
      }, selector, words);
      await page.choose(selector, value);
    },
    // Fills in a form: { selector: value }, each the way its field is filled in.
    async fill(fields) {
      for (const [selector, value] of Object.entries(fields)) {
        await page.locate(selector);
        const kind = await page.eval(`(() => { const n = document.querySelector(${q(selector)}); return n.tagName === 'SELECT' ? 'select' : n.type; })()`);
        if (kind === 'select') await me.pick(selector, value);
        else if (['date', 'datetime-local', 'month', 'time'].includes(kind)) await me.set(selector, value);
        else if (value === '') { await page.fill(selector, ''); }
        else await page.fill(selector, value);
      }
    },
    // Presses `selector` and waits until the server has answered and the screen is drawn.
    // When the app says it cannot tell whether that was saved, this does what the app says: it waits, looks, and presses
    // again while the button is there. Answers whether the app was still saying so at the end.
    async send(selector, words = null) {
      const pressed = async () => { await page.click(selector, words); await new Promise(done => setTimeout(done, 60)); await quiet(); };
      const unsaved = () => page.eval(`${q(UNSAVED)}.find(said => document.body.innerText.includes(said)) ?? ''`);
      const there = () => page.eval(`[...document.querySelectorAll(${q(selector)})].some(n => n.getClientRects().length > 0 && !n.disabled && (${q(words)} === null || n.textContent.replace(/\\s+/g, ' ').includes(${q(words)})))`);
      me.pressedAgain = false; me.sentLater = false;
      await pressed();
      const began = Date.now();
      for (let said = await unsaved(); said !== ''; said = await unsaved()) {
        if (Date.now() - began > HELD_MS) return true;
        me.held.push(`${selector}: ${said}`);
        await new Promise(done => setTimeout(done, me.site.live ? 15000 : 200));
        await quiet();
        if (await me.has('#msgClose')) await press('#msgClose');
        if (!await there()) return true;
        me.pressedAgain = true;
        await pressed();
      }
      // A new transaction whose answer was lost is kept on the device, and the app sends it again by itself.
      if (await page.eval(`document.body.innerText.includes(${q(KEPT)})`)) {
        me.held.push(`${selector}: ${KEPT}`);
        await page.waitFor(`document.getElementById('outboxPill').hidden`, { message: 'the transaction kept on the device to be sent', timeout: HELD_MS });
        await quiet();
        me.sentLater = true;
      }
      return false;
    },
    // Presses the factory reset, its form filled in, and waits for the page to start afresh. Asked again as `send`
    // does (it is never done twice); the form forgets the PIN each time.
    async resetNow() {
      const loaded = await page.eval('performance.timeOrigin');
      const began = Date.now();
      for (;;) {
        await page.click('#resetYes');
        const said = await page.waitFor(`performance.timeOrigin !== ${loaded} ? 'afresh' : ${q(UNSAVED)}.find(one => (document.getElementById('resetForm')?.innerText ?? '').includes(one))`, { message: 'the page to start afresh after the reset', timeout: 300000 });
        if (said === 'afresh') break;
        if (Date.now() - began > HELD_MS) throw new Error(`the reset was not done: ${said}`);
        me.held.push(`#resetYes: ${said}`);
        await new Promise(done => setTimeout(done, me.site.live ? 15000 : 200));
        await me.fill({ '#resetWords': 'CLEAR ALL LEDGER DATA', '#resetPin': me.site.pin });
      }
      await app.settled();
    },
    // What was pressed again in this step, and why (run.cjs writes it beside the step).
    held: [],
    pressedAgain: false,
    sentLater: false,
    quiet,

    // A row of a list by its name, opened if it is shut (and marked again: opening it draws the list afresh).
    async row(list, name, opened = false, unfolded = false) {
      const found = await page.eval(`(() => { document.querySelectorAll('[data-pack-row]').forEach(n => n.removeAttribute('data-pack-row'));
        const rows = [...document.querySelectorAll(${q(list)} + ' .row.tap')].filter(n => n.getClientRects().length > 0);
        const row = rows.find(n => n.innerText.split('\\n').some(line => line.trim() === ${q(name)})) ?? rows.find(n => n.textContent.includes(${q(name)}));
        if (row === undefined) return null; row.setAttribute('data-pack-row', ''); return { open: row.getAttribute('aria-expanded') === 'true' || row.querySelector('[aria-expanded="true"]') !== null }; })()`);
      if (found === null && !unfolded) { await unfold(); return me.row(list, name, opened, true); }
      if (found === null) throw new Error(`${list} has no row "${name}": ${(await app.text(list)).slice(0, 400)}`);
      if (!found.open && !opened) { await page.click('[data-pack-row]'); await app.idle(); return me.row(list, name, true); }
    },

    // The menu of a row (0.89): its three dots are pressed, or the row itself when it has nothing else to open.
    async menu(list, name) {
      await me.row(list, name, true);
      if (await me.has('#view .row-acts[data-floating]')) return;
      await page.eval(`(() => { document.querySelectorAll('[data-pack-dots]').forEach(n => n.removeAttribute('data-pack-dots'));
        const row = document.querySelector('[data-pack-row]'); (row.closest('.row-w')?.querySelector('.more-b') ?? row).setAttribute('data-pack-dots', ''); })()`);
      await page.click('[data-pack-dots]'); await app.idle(); await me.row(list, name, true);
    },

    // A button of the row `name`: on the row itself, or in what it opened to.
    async rowPress(list, name, words, again = false) {
      if (list === '#recRoot') await unfold();   // (the same name stands in the list of everything set up)
      await me.row(list, name, true);
      if (!await page.eval(`[...(document.querySelector('[data-pack-row]').closest('.rec-item')?.querySelectorAll('.due button') ?? [])].some(n => n.textContent.trim() === ${q(words)})`)) await me.menu(list, name);
      const found = await page.eval(`(() => { document.querySelectorAll('[data-pack-press]').forEach(n => n.removeAttribute('data-pack-press'));
        const row = document.querySelector('[data-pack-row]'), parts = [row, ...(row.closest('.rec-item')?.querySelectorAll('.due') ?? []), ...document.querySelectorAll('#view .row-acts[data-floating]')];
        for (let n = (row.closest('.row-w') ?? row).nextElementSibling; n !== null && !n.matches('.row.tap') && n.querySelector('.row.tap') === null; n = n.nextElementSibling) parts.push(n);
        const card = row.closest('.card.goal'); if (card !== null) parts.push(card);
        const one = parts.flatMap(part => [...part.querySelectorAll('button, a')]).find(n => n.getClientRects().length > 0 && (n.textContent.replace(/\\s+/g, ' ').trim() === ${q(words)} || n.getAttribute('aria-label') === ${q(words)}));
        if (one === undefined) return parts.map(part => part.textContent.replace(/\\s+/g, ' ').trim()).join(' / ').slice(0, 400); one.setAttribute('data-pack-press', ''); return true; })()`);
      // (Pressed again, and the button has gone: the first press was saved.)
      if (found !== true && again) return;
      if (found !== true) throw new Error(`the row "${name}" has no "${words}": ${found}`);
      if (await me.send('[data-pack-press]') && !again) await me.rowPress(list, name, words, true);
    },

    // Everything `words` lists is said there, once the app has caught up; answers all that is said.
    async shows(selector, words) {
      await quiet();
      const lacks = said => words.filter(one => (one instanceof RegExp ? !one.test(said) : !said.includes(one)));
      let all = await app.text(selector), missing = lacks(all);
      // (What is in a closed group is a press away: all of them are opened, as a person looking for it would.)
      if (missing.length > 0) { await unfold(); all = await app.text(selector); missing = lacks(all); }
      if (missing.length > 0) throw new Error(`${selector} does not say:\n${missing.map(String).join('\n')}\nIt says: ${all.slice(0, 1500)}`);
      return all;
    },

    // The figure that follows `label` in the words of `selector`, as it is written.
    async figure(selector, label) {
      const all = await app.text(selector);
      const at = all.indexOf(label);
      if (at === -1) throw new Error(`${selector} does not say "${label}": ${all.slice(0, 400)}`);
      const found = /[+\u2212-]?[£₹]?\d[\d,]*(?:\.\d+)?%?/.exec(all.slice(at + label.length));
      return found === null ? '' : found[0];
    },
    // ... and what it has to be.
    async expect(selector, figures) {
      const wrong = [];
      for (const [label, value] of Object.entries(figures)) { const said = await me.figure(selector, label).catch(error => error.message); if (said !== value) wrong.push(`${label}: expected ${value}, the screen says ${said}`); }
      if (wrong.length > 0) throw new Error(wrong.join('\n'));
    },

    // Moves the header's month to `back` months before this one, with its own arrows.
    async showMonth(back) {
      const wanted = me.month(back);
      for (let step = 0; step < 40; step++) {
        await app.idle();
        const shown = await page.eval('document.getElementById("monthPick").value');
        if (shown === wanted) break;
        await page.click(shown > wanted ? '#monthPrev' : '#monthNext');
        await page.waitFor(`document.getElementById("monthPick").value !== ${q(shown)}`, { message: 'the month to change' });
      }
      await app.settled();
    },
  };
  return me;
}

module.exports = { hands };
