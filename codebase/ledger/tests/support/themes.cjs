// The colour tokens of each theme in each mode, read from the stylesheets as the browser would: the blocks that
// apply to <html data-theme data-palette>, in order, the one with both attributes last.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const THEMES = ['ember', 'ocean', 'forest', 'indigo', 'gold'];

// { name: value } of every custom property whose value is a colour or holds one (`all`: every one of them).
function tokens(mode, theme = 'ember', { all = false } = {}) {
  const out = {};
  const blocks = [...(read('_shared/style-tokens.css') + read('_shared/style-themes.css')).matchAll(/(?:^|\n)((?::root|\[data-)[^{]*)\{([^}]*)\}/g)];
  const wanted = theme === 'ember' ? [':root, [data-palette="ember"]', ...(mode === 'dark' ? ['[data-theme="dark"]'] : [])] : [`[data-palette="${theme}"]${mode === 'dark' ? '[data-theme="dark"]' : ''}`];
  for (const selector of wanted) for (const [, found, body] of blocks) {
    if (found.trim() !== selector) continue;
    for (const [, name, value] of body.matchAll(/--([\w-]+)\s*:\s*((?:url\("[^"]*"\)|[^;])+);/g)) if (all || /^#[0-9A-Fa-f]{6}$/.test(value.trim())) out[name] = value.trim();
  }
  return out;
}
module.exports = { tokens, THEMES };
