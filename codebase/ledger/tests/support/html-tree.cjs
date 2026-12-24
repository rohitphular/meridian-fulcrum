// Reads the HTML a screen wrote into a tree, for tests that look at structure
// (tests/a11y-frontend.cjs). It reads what this app writes: well-formed tags,
// quoted attributes, no comments or scripts inside a screen. Nothing is laid
// out. A node is { tag, attrs, children, parent, text } (tag '#text' for text).
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon']);

const decode = text => text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (whole, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: '\u00a0' }[name]));

function parse(html) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  let node = root;
  const pattern = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*(\/?)>|([^<]+)/g;
  for (const match of String(html).matchAll(pattern)) {
    const [whole, close, open, rawAttrs, selfClosing, text] = match;
    if (text !== undefined) { if (text.trim() !== '') node.children.push({ tag: '#text', text: decode(text), attrs: {}, children: [], parent: node }); continue; }
    if (close !== undefined) {
      let up = node;
      while (up !== root && up.tag !== close.toLowerCase()) up = up.parent;
      if (up !== root) node = up.parent;
      continue;
    }
    if (open === undefined) continue;   // a comment
    const attrs = {};
    for (const [, name, , double, single, bare] of rawAttrs.matchAll(/([^\s"'<>\/=]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) attrs[name.toLowerCase()] = decode(double ?? single ?? bare ?? '');
    const child = { tag: open.toLowerCase(), attrs, children: [], parent: node };
    node.children.push(child);
    if (!VOID.has(child.tag) && selfClosing !== '/' && whole !== undefined) node = child;
  }
  return root;
}

function* walk(node) {
  for (const child of node.children) { yield child; yield* walk(child); }
}

const all = (node, test) => [...walk(node)].filter(child => child.tag !== '#text' && test(child));
const byId = (node, id) => all(node, child => child.attrs.id === id)[0] ?? null;
const classes = node => (node.attrs.class ?? '').split(/\s+/).filter(Boolean);
const closest = (node, test) => { for (let up = node; up !== null; up = up.parent) if (test(up)) return up; return null; };

// Everything under `node` as text, without what a screen reader does not read.
function textOf(node) {
  if (node.tag === '#text') return node.text;
  if (node.attrs['aria-hidden'] === 'true' || 'hidden' in node.attrs) return '';
  return node.children.map(textOf).join(' ').replace(/\s+/g, ' ').trim();
}

module.exports = { parse, walk, all, byId, classes, closest, textOf };
