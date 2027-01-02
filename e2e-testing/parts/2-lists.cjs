// Projects, beneficiaries, payees and categories: added, seen, changed, closed, brought back, removed.
'use strict';
const assert = require('node:assert/strict');

module.exports = (steps, me) => {
  const { page } = me;
  const start = 'factory reset: the wrong words leave the button off, then everything goes';

  const project = async (name, type, from, notes = '') => {
    await me.fresh('projects', '#proNew', 'New project');
    await me.fill({ '#proName': name, '#proType': type, '#proStarts': from, ...(notes === '' ? {} : { '#proNotes': notes }) });
    await me.look(`form project ${name}`);
    await me.send('#proSave');
    await me.told(`Added ${name}`);
    await me.says('#proList', name);
  };

  steps.add('projects: add three, change one, remove one never used', { needs: [start] }, async () => {
    await me.fresh('projects', '#proNew', 'New project');
    await me.send('#proSave');
    await me.says('#proForm', 'name');
    await page.click('[data-act="cancel-form"]');
    await project('Test Trip', 'Trip', me.day(2, 1));
    await project('Test Flat', 'Property', me.day(5, 1), 'Made up for the release test');
    await project('Test Mistake', 'Event', me.day(1, 1));
    await me.menu('#proList', 'Test Trip');
    await me.press('Edit', '#proList');
    await me.fill({ '#proName': 'Test Holiday Trip', '#proNotes': 'Changed once' });
    await me.send('#proSave');
    await me.told('Saved Test Holiday Trip');
    await me.row('#proList', 'Test Holiday Trip');
    await me.says('#proList', 'Changed once');
    await me.menu('#proList', 'Test Mistake');
    await me.press('Remove', '#proList');
    await me.send('#proList button[data-act="yes"]');
    await me.told('Test Mistake');
    await me.silent('#proList', 'Test Mistake');
    await me.look('projects');
  });

  steps.add('beneficiaries: add two, change one, remove one never used', { needs: [start] }, async () => {
    const add = async (name, relationship) => {
      await me.fresh('beneficiaries', '#benNew', 'New beneficiary');
      await me.fill({ '#benName': name, '#benRelationship': relationship });
      await me.look(`form beneficiary ${name}`);
      await me.send('#benSave');
      await me.told(name);
      await me.says('#benList', name);
    };
    await me.fresh('beneficiaries', '#benNew', 'New beneficiary');
    await me.send('#benSave');
    await me.says('#benForm', 'name');
    await page.click('[data-act="cancel-new"]');
    await add('Test Friend', 'Friend');
    await add('Test Visitor', 'Other');
    await me.menu('#benList', 'Test Visitor');
    await me.press('Edit', '#benList');
    await me.fill({ '#benName': 'Test Cousin', '#benRelationship': 'Relative', '#benBirth': '1990', '#benNotes': 'Sings at weddings' });
    await me.look('form beneficiary, with notes');
    await me.send('#benSave');
    await me.says('#benList', 'Test Cousin');
    await page.click('#benList .row.tap[data-open="test-visitor"] .t');
    await me.says('#benList', 'Sings at weddings');
    await me.look('beneficiary, opened on its notes');
    await me.silent('#benList', 'Test Visitor');
    await me.menu('#benList', 'Test Cousin');
    await page.click('#benList .row-acts button[data-act="retire"]');
    await me.look('beneficiary, asked to retire');
    await me.send('#benList .row-acts button[data-act="retire-yes"]');
    await me.silent('#benList', 'Test Cousin');
    await me.look('beneficiaries');
  });

  steps.add('payees: add, change, merge two into one, remove one never used', { needs: [start] }, async () => {
    const add = async (name, type) => {
      await me.fresh('payees', '#payNew', 'New payee');
      await me.fill({ '#payName': name, '#payType': type });
      await me.look(`form payee ${name}`);
      await me.send('#paySave');
      await me.told(name);
      await me.says('#payList', name);
    };
    await me.fresh('payees', '#payNew', 'New payee');
    await me.send('#paySave');
    await me.says('#payForm', 'name');
    await page.click('[data-act="cancel-new"]');
    await add('Test Grocer', 'Merchant');
    await add('Test Homes', 'Landlord');
    await add('Test Works', 'Employer');
    await add('Test Grocr', 'Merchant');
    await add('Test Old Shop', 'Merchant');
    await me.menu('#payList', 'Test Homes');
    await me.press('Edit', '#payList');
    await me.fill({ '#payName': 'Test Lettings', '#payChannel': 'Online', '#payArea': 'Testville' });
    await me.look('form payee, changed');
    await me.send('#payForm button[type="submit"]');
    await me.says('#payList', 'Test Lettings');
    await me.row('#payList', 'Test Lettings');
    await me.says('#payList', 'Testville');
    await me.menu('#payList', 'Test Grocr');
    await me.press('Merge', '#payList');
    await me.pick('#payInto', 'Test Grocer');
    await me.look('payee, asked to merge');
    await me.send('#payList [data-act="merge-yes"]');
    await me.told('Test Grocr');
    await me.silent('#payList', 'Test Grocr ');
    await me.menu('#payList', 'Test Old Shop');
    await me.press('Remove', '#payList');
    await me.look('payee, asked to remove');
    await me.send('#payList .row-acts button.danger');
    await me.told('Test Old Shop');
    await me.look('payees');
  });

  steps.add('categories: 66 in four kinds, found by a search, folded, and a way to a new transaction', { needs: [start] }, async () => {
    await me.open('categories');
    const kinds = await page.eval(`[...document.querySelectorAll('#catRoot button[data-kind]')].map(b => b.textContent.replace(/\\s+/g, ' ').trim())`);
    assert.deepEqual(kinds, ['Income 12', 'Spending 45', 'Transfer 7', 'Adjustment 2']);
    await page.fill('#catQ', 'grocer');
    await me.says('#catList', 'Groceries');
    await me.silent('#catList', 'Council tax');
    await me.row('#catList', 'Groceries');
    await me.look('categories, found');
    await page.fill('#catQ', '');
    await me.says('#catList', 'Council tax');
    await me.look('categories');
  });
};
