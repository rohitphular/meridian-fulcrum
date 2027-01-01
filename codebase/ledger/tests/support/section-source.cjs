// A section whose code is in more than one file (since 0.37): the text of all
// of them as one, the section's own file first. A test about what a section's
// code holds or never holds reads it through here, so it covers every file of
// that section wherever a function has been moved to.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.resolve(__dirname, '../../app/sections');
const SECTION_FILES = {
  add: ['add.js', 'add-draft.js', 'add-payee.js', 'add-form.js'],
  transactions: ['transactions.js', 'transactions-selection.js', 'transactions-rows.js', 'transactions-cells.js', 'transactions-waiting.js'],
  recurring: ['recurring.js', 'recurring-list.js', 'recurring-confirm-all.js', 'recurring-year.js'],
  settings: ['settings.js', 'settings-cards.js', 'settings-sync.js'],
};

const sectionFiles = name => SECTION_FILES[name].map(file => 'app/sections/' + file);
const sectionSource = name => SECTION_FILES[name].map(file => fs.readFileSync(path.join(DIR, file), 'utf8')).join('\n');

module.exports = { SECTION_FILES, sectionFiles, sectionSource };
