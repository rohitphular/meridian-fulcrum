// How every screen is built on a phone (SCREENS.md, since 0.71), held to in a real browser.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, DESKTOP, PHONE } = require('./support/harness.cjs');

let app;
const size = one => app.page.setViewport(one.width, one.height);
const has = selector => app.page.eval(`document.querySelector(${JSON.stringify(selector)}) !== null`);

before(async () => { app = await start({}); await app.signIn(); });
after(async () => { await app?.stop(); });

// ── On a phone (0.71) ─────────────────────────────────────────────────────────

const PHONES = [{ width: 320, height: 700 }, PHONE, { width: 430, height: 930 }];
const SCREENS = ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'goals', 'insights:categories', 'insights:flow', 'insights:split', 'insights:worth', 'insights:debt', 'insights:changes', 'explore',
  'payees', 'beneficiaries', 'projects', 'categories', 'settings:general', 'settings:rates', 'settings:data', 'settings:security', 'settings:about'];
const go = async section => { await app.page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: '${section}', exact: true } }))`); await app.settled(); };
const seen = pattern => app.page.eval(`[...document.querySelectorAll('#view button, #view a, #view h2')].filter(n => n.getClientRects().length > 0 && ${pattern}.test(n.textContent)).map(n => n.textContent.trim())`);

test('a phone offers no Import and no Export anywhere; a wider window has them all', attempt(() => app, async () => {
  await size(PHONE);
  for (const section of SCREENS) { await go(section); assert.deepEqual(await seen('/import|export/i'), [], section); }
  await go('transactions'); await app.page.click('.tx-more-btn');
  assert.deepEqual(await seen('/^(Import|Export|Select|Recently)/'), ['Select', 'Recently deleted']);
  await app.page.press('Escape');
  await size(DESKTOP);
  for (const section of ['transactions', 'accounts', 'budget', 'recurring', 'payees', 'beneficiaries', 'projects', 'settings:data']) { await go(section); assert.ok((await seen('/^Import/')).length > 0, section); }
  await go('transactions');
  assert.deepEqual(await seen('/^(Import|Export|Select|Recently)/'), ['Import statement', 'Export', 'Select', 'Recently deleted']);
}));

for (const one of PHONES) test(`the title row at ${one.width}px has at most two icons, the menu opens over the page, and everything can still be reached`, attempt(() => app, async () => {
  const page = app.page;
  {
    await size(one);
    for (const section of SCREENS) {
      await go(section);
      const row = await page.eval(`(() => { const h = document.querySelector('#view h1'); if (h === null || h.getClientRects().length === 0) return []; const t = h.getBoundingClientRect();
        return [...document.querySelectorAll('#view .ph-acts>button, #view .tools-r button')].map(b => [b, b.getBoundingClientRect()]).filter(([, r]) => r.width > 0).map(([b, r]) => ({ name: b.textContent.trim(), w: r.width, h: r.height, beside: r.top < t.bottom && r.left >= t.left, inside: r.right <= innerWidth })); })()`);
      assert.ok(row.length <= 2 && row.every(b => b.name !== '' && b.w >= 44 && b.h >= 44 && b.beside && b.inside), `${section} at ${one.width}: ${JSON.stringify(row)}`);
    }
    // The first transaction stands high.
    await go('transactions');
    assert.ok(await page.eval(`document.querySelector('#txList .card').getBoundingClientRect().top`) < 260, `the list at ${one.width}`);
    const before = await page.eval(`document.querySelector('#txList').getBoundingClientRect().top`);
    await page.click('.tx-more-btn');
    assert.equal(await page.eval(`document.querySelector('#txList').getBoundingClientRect().top`), before, 'nothing moves');
    await assertSound(page, `the menu at ${one.width}`);
    await page.press('Escape');
    assert.deepEqual([await seen('/^Select$/'), await page.eval(`document.activeElement.matches('.tx-more-btn')`)], [[], true]);
    await page.click('.tx-more-btn'); await page.click('#view h1');
    assert.deepEqual(await seen('/^Select$/'), [], 'a press elsewhere');
    await page.click('.tx-more-btn'); await page.click('.tx-menu [data-mode="select"]'); await app.settled();
    assert.equal(await has('.tx-sel'), true);
    await page.click('[data-sel="done"]'); await app.settled();
    await page.click('.tx-more-btn'); await page.click('.tx-menu [data-view="deleted"]'); await app.settled();
    assert.equal(await app.text('#view h1'), 'Recently deleted');
    await go('transactions');
    for (const [section, button, form] of [['accounts', '#accAdd', '#accForm'], ['recurring', '#recAdd', '#recSave'], ['payees', '#payNew', '#payName'], ['beneficiaries', '#benNew', '#benName'], ['projects', '#proNew', '#proForm']]) {
      await go(section); await page.click(button); await app.settled();
      assert.equal(await has(form), true, section);
      await page.eval('history.back()'); await app.settled();
    }
    // Budget's form is behind its button.
    await go('budget');
    if (await page.eval(`document.getElementById('budOpen').getAttribute('aria-expanded') === 'true'`)) await page.click('#budOpen');
    assert.equal(await page.eval(`document.getElementById('budAmount').getClientRects().length`), 0);
    await page.click('#budOpen');
    assert.equal(await page.eval('document.activeElement.id'), 'budAmount');
    await page.click('#budOpen');
  }
  await size(DESKTOP);
}));

// Rows of a wrapping group that leave a blank end, on what is on screen. Words that wrap (badges, a line of text) are not a group to press or compare.
const blanks = () => app.page.eval(`(() => { const out = [];
  for (const box of document.querySelectorAll('#view .legend, #view .ctl, #view .row-acts, #view .tools-l, #view .ins-tabs, #view .segs, #view .strip')) {
    const b = box.getBoundingClientRect(), s = getComputedStyle(box); if (b.width < 200) continue;
    const acts = box.matches('.ctl, .row-acts'), kids = [...box.children].filter(k => getComputedStyle(k).position !== 'absolute' && (!acts || k.matches('button, a'))).map(k => k.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0); if (kids.length < 2) continue;
    const rows = []; for (const r of kids) { const mid = r.top + r.height / 2, row = rows.find(one => Math.abs(one.mid - mid) < 14); if (row) row.right = Math.max(row.right, r.right); else rows.push({ mid, right: r.right }); }
    const end = b.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth);
    for (const row of rows) if (rows.length > 1 && end - row.right > 24) out.push(box.className + ' "' + box.textContent.trim().replace(/\\s+/g, ' ').slice(0, 50) + '": ' + Math.round(end - row.right) + 'px');
  } return [...new Set(out)]; })()`);

for (const one of PHONES) test(`the things of one group fill their rows at ${one.width}px, on every screen, open row and form`, attempt(() => app, async () => {
  const page = app.page, found = [];
  const look = async what => { for (const gap of await blanks()) found.push(what + ': ' + gap); };
  {
    await size(one);
    for (const section of SCREENS) {
      await go(section); await look(`${section} at ${one.width}`);
      if (['transactions', 'accounts', 'recurring', 'payees', 'beneficiaries', 'projects', 'categories'].includes(section) && await has('#view .row.tap')) {
        await page.eval(`document.querySelector('#view .row.tap').click()`); await app.settled(); await look(`${section}, a row open, at ${one.width}`);
        await page.press('Escape');
      }
    }
    await app.newTransaction(); await app.settled(); await look(`New transaction at ${one.width}`);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#addForm .kinds .seg-l')].filter(n => n.getBoundingClientRect().height > 30).map(n => n.textContent)`), [], 'no word of a kind is broken'); await page.click('#addCancel'); await app.settled();
  }
  await size(DESKTOP);
  assert.deepEqual(found, []);
}));
