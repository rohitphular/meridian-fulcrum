// Version 1.8 in Chrome: the quotes at the top of Home and Settings, My quotes.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, DESKTOP, WIDE, PHONE } = require('./support/harness.cjs');

const TABLET = { width: 820, height: 1180 }, NARROW = { width: 320, height: 640 };
let app;
before(async () => { app = await start({}); await app.signIn(); });
after(() => app?.stop());

const size = to => app.page.setViewport(to.width, to.height);
const shown = () => app.page.eval(`document.querySelector('#quotes .qt-l.on blockquote')?.textContent ?? null`);
const waitShown = (text, other = false) => app.page.waitFor(`(document.querySelector('#quotes .qt-l.on blockquote')?.textContent === ${JSON.stringify(text)}) === ${!other}`, { message: `the panel to ${other ? 'leave' : 'show'} "${text}"` });
const set = (key, value) => { const done = app.standIn.runtime.post({ action: 'update_setting', key, value }); assert.equal(done.ok, true, JSON.stringify(done)); };
const fresh = async () => { await app.page.reload(); await app.settled(); await app.open('home'); };
// The pointer is taken off the panel, and the keyboard with it.
const away = () => app.page.eval(`document.activeElement?.blur()`);

test('the panel leads Home in every size and both modes, its words on a colour dark enough to read', attempt(() => app, async () => {
  const page = app.page;
  for (const to of [DESKTOP, WIDE, TABLET, PHONE, NARROW]) {
    await size(to);
    await app.open('home');
    for (const mode of ['light', 'dark']) {
      await page.eval(`document.documentElement.dataset.theme = '${mode}'`);
      const now = await page.eval(`(() => {
        const box = n => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
        const panel = document.getElementById('quotes'), line = panel.querySelector('.qt-l.on'), low = [...document.querySelectorAll('#view .card')].map(box);
        const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const light = colour => { canvas.fillStyle = colour; canvas.fillRect(0, 0, 1, 1); const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
        const worst = {};
        for (const theme of ['ember', 'ocean', 'forest', 'indigo', 'gold']) {
          document.documentElement.dataset.palette = theme;
          const probe = document.createElement('i'); panel.append(probe);
          worst[theme] = Math.min(...['--q1', '--q2'].map(name => { probe.style.color = 'var(' + name + ')'; return 1.05 / (light(getComputedStyle(probe).color) + .05); }));
          probe.remove();
        }
        document.documentElement.dataset.palette = 'ember';
        return { panel: box(panel), line: box(line), cards: { left: Math.min(...low.map(r => r.left)), right: Math.max(...low.map(r => r.right)), top: Math.min(...low.map(r => r.top)) },
          arrows: [...panel.querySelectorAll('button')].filter(b => b.getClientRects().length > 0).map(box), over: document.documentElement.scrollWidth - document.documentElement.clientWidth, worst };
      })()`);
      const where = `${to.width}px ${mode}: ${JSON.stringify(now)}`;
      assert.ok(Math.abs(now.panel.left - now.cards.left) <= 1 && Math.abs(now.panel.right - now.cards.right) <= 1 && now.panel.bottom < now.cards.top, where);
      assert.ok(now.line.top >= now.panel.top && now.line.bottom <= now.panel.bottom, where);
      assert.equal(now.arrows.length, to.width < 720 ? 0 : 2, where);
      for (const arrow of now.arrows) assert.ok(arrow.right <= now.line.left || arrow.left >= now.line.right, where);
      assert.equal(now.over, 0, where);
      // (The hills in front of it are 8% white.)
      for (const [theme, ratio] of Object.entries(now.worst)) assert.ok(ratio >= 5.2, `${theme} ${mode}: ${ratio}`);
      await assertSound(page, `Home with quotes at ${to.width}px, ${mode}`);
    }
    await page.eval(`document.documentElement.dataset.theme = 'light'`);
  }
  await size(DESKTOP);
}));

test('it moves by itself after its seconds, waits while it has the keyboard, and the arrows and arrow keys turn it', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await fresh(); await away();
  const first = await shown(), height = await page.eval(`document.getElementById('quotes').offsetHeight`);
  await waitShown(first, true);
  assert.equal(await page.eval(`document.getElementById('quotes').offsetHeight`), height, 'nothing under it moves');
  const second = await shown();
  await page.click('#quotePrev');
  await waitShown(first);
  await new Promise(done => setTimeout(done, 5200));
  assert.equal(await shown(), first, 'it waits while the arrow has the keyboard');
  await page.press('ArrowRight');
  await waitShown(second);
  await page.press('ArrowLeft');
  await waitShown(first);
}));

test('on a phone a swipe turns it either way and a touch is the next one', attempt(() => app, async () => {
  const page = app.page;
  await size(PHONE);
  set('quotes_every', 'day');
  try {
    await fresh();
    const all = await page.eval(`[...document.querySelectorAll('#quotes blockquote')].map(n => n.textContent)`);
    const at = await page.eval(`(() => { const r = document.getElementById('quotes').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const swipe = async by => {
      await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      if (by !== 0) await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x + by, y: at.y }] });
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await waitShown(all[0]);
    await swipe(-90); await waitShown(all[1]);
    await swipe(90); await waitShown(all[0]);
    await swipe(90); await waitShown(all.at(-1));
    await swipe(0); await waitShown(all[0]);
    // A line for the day stays.
    await new Promise(done => setTimeout(done, 4000));
    assert.equal(await shown(), all[0]);
  } finally { set('quotes_every', '3'); await size(DESKTOP); }
}));

test('a device that asks for less motion is not moved by itself', attempt(() => app, async () => {
  const page = app.page;
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    await fresh(); await away();
    const first = await shown();
    await new Promise(done => setTimeout(done, 5500));
    assert.equal(await shown(), first);
    await page.click('#quoteNext');
    await waitShown(first, true);
  } finally { await page.send('Emulation.setEmulatedMedia', { features: [] }); }
}));

for (const to of [DESKTOP, PHONE]) test(`Settings at ${to.width}px: a quote is added, changed and deleted, and Home follows; off is off`, attempt(() => app, async () => {
  const page = app.page, words = `Mine at ${to.width}.`;
  await size(to);
  await app.openSettings('quotes');
  await assertSound(page, `My quotes at ${to.width}px`);
  const rows = () => page.eval(`[...document.querySelectorAll('.qs-l .qs-w')].map(n => n.firstChild.textContent)`);
  const had = (await rows()).length;
  await page.click('#quoteSave');
  await app.says('#quoteForm .msg.err', 'Type the quote first');
  await page.fill('#quoteWords', words); await page.fill('#quoteWho', 'Me');
  await page.click('#quoteSave');
  await app.toast('Saved.');
  await app.says('.qs-l', words);
  // The message can be seen, over the sheet on a phone too.
  assert.equal(await page.eval(`(() => { const r = document.getElementById('msgBanner').getBoundingClientRect(); return r.width > 0 && document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).length > 0 && (document.querySelector('dialog[open]') === null || document.getElementById('msgBanner').matches(':popover-open')); })()`), true);
  await app.settled();
  assert.deepEqual([(await rows()).length, await page.eval(`document.getElementById('quoteWords').value`)], [had + 1, '']);
  await page.click(`.qs-l [aria-label="Edit: ${words}"]`);
  await app.settled();
  assert.deepEqual(await page.eval(`[document.activeElement.id, document.getElementById('quoteWords').value, document.getElementById('quoteWho').value]`), ['quoteWords', words, 'Me']);
  await assertSound(page, `a quote being changed at ${to.width}px`);
  await page.fill('#quoteWords', 'Changed. ' + words);
  await page.click('#quoteSave');
  await app.says('.qs-l', 'Changed. ' + words);
  await app.open('home');
  assert.ok(await page.eval(`[...document.querySelectorAll('#quotes .qt-l')].some(n => n.textContent === ${JSON.stringify('Changed. ' + words + 'Me')})`));
  await app.openSettings('quotes');
  await page.click(`.qs-l [aria-label="Delete: Changed. ${words}"]`);
  await page.click('#quoteKeep');
  await app.settled();
  assert.equal((await rows()).length, had + 1);
  await page.click(`.qs-l [aria-label="Delete: Changed. ${words}"]`);
  await assertSound(page, `a quote about to be deleted at ${to.width}px`);
  await page.click('#quoteYes');
  await page.waitFor(`document.querySelectorAll('.qs-l .qs-w').length === ${had}`, { message: 'the quote to be gone' });
  await page.click('[data-quotes-switch="quotes_show"]');
  await page.waitFor(`document.querySelector('[data-quotes-switch="quotes_show"]').getAttribute('aria-checked') === 'false'`);
  await app.open('home');
  await page.waitFor(`document.getElementById('quotes') === null`, { message: 'no panel' });
  await app.openSettings('quotes');
  await page.click('[data-quotes-switch="quotes_show"]');
  await page.waitFor(`document.querySelector('[data-quotes-switch="quotes_show"]').getAttribute('aria-checked') === 'true'`);
  await page.choose('#quoteEvery', '10');
  await page.waitFor(`document.getElementById('quoteEvery').value === '10'`);
  await app.settled();
  assert.equal(app.standIn.runtime.ctx.settingValue_('quotes_every'), '10');
  set('quotes_every', '3');
  await size(DESKTOP);
}));
