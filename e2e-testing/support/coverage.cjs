// "Every operation" held to: which changes the page asked the server for, against every one the server knows.
// Only the names are kept; what was sent (a PIN among it) is not.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Not the page's to ask for, or not on a phone.
const NOT_THE_PAGES = {
  seed_lookups: 'the owner\u2019s first set-up, by hand', reset_data: 'make ledger-reset', finish_reset: 'the sync', restore_data: 'make ledger-restore',
  install_triggers: 'a daily timer needs Google\u2019s permission, which a copy does not have (settings.e2e.cjs presses the switch)', remove_triggers: 'the same switch, off',
  write_rates: 'the sync', write_checkpoints: 'the sync', prune_before: 'the sync', write_reports: 'the sync', write_archive: 'the sync',
};
const NOT_ON_A_PHONE = { commit_import: 'imports are for a computer', commit_import_file: 'imports are for a computer' };

function sent(page) {
  const names = new Set();
  page.browser.connection.listeners.add(message => {
    if (message.sessionId !== page.sessionId || message.method !== 'Network.requestWillBeSent' || message.params.request.method !== 'POST') return;
    const { request } = message.params;
    const note = text => { const found = /"action"\s*:\s*"([a-z_]+)"/.exec(text ?? ''); if (found !== null) names.add(found[1]); };
    if (request.postData !== undefined) note(request.postData);
    else if (request.hasPostData) page.send('Network.getRequestPostData', { requestId: message.params.requestId }).then(answer => note(answer.postData), () => {});
  });
  return names;
}

function known(root) {
  const source = fs.readFileSync(path.join(root, 'codebase/ledger/api/app-router.gs'), 'utf8');
  const list = /function postActions_\(\) \{\s*return \{([\s\S]*?)\n {2}\};/.exec(source)[1].replace(/\/\/.*$/gm, '');
  return [...list.matchAll(/\b([a-z_]+):/g)].map(match => match[1]);
}

// `excused`: what this run could not ask for, with the reason ({ action: reason }).
const uncovered = (root, names, size, excused = {}) => known(root).filter(action => !names.has(action) && !(action in excused) && !(action in NOT_THE_PAGES) && !(size === 'phone' && action in NOT_ON_A_PHONE));

module.exports = { sent, known, uncovered };
