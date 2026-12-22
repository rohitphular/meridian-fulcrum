// A page with nothing in it, for drawing a section in node. Every element
// exists, takes any property and any call, and remembers its innerHTML, its
// listeners and what was set on it. It lays nothing out and parses no HTML:
// what a section wrote is read back as the string it wrote.
// `staticIds`: the ids the page itself has (index.html). With it, any other id
// exists only while a section has drawn it; without it every id exists.
function stubDom(staticIds = null) {
  const byId = new Map();
  const listeners = [];

  function element(id = '') {
    const own = {
      id, innerHTML: '', textContent: '', value: '', hidden: false, disabled: false, inert: false, tagName: 'DIV', className: '',
      dataset: {}, style: {}, children: [], listeners: {}, attributes: {},
      classList: { names: new Set(['hidden']), add(name) { this.names.add(name); }, remove(name) { this.names.delete(name); }, toggle(name, on) { if (on ?? !this.names.has(name)) this.names.add(name); else this.names.delete(name); }, contains(name) { return this.names.has(name); } },
    };
    const calls = {
      addEventListener: (type, fn) => { (own.listeners[type] ??= []).push(fn); },
      querySelectorAll: () => [],
      querySelector: () => element(),
      closest: () => null,
      contains: () => false,
      hasAttribute: name => name in own.attributes,
      getAttribute: name => own.attributes[name] ?? null,
      setAttribute: (name, value) => { own.attributes[name] = String(value); },
      insertAdjacentHTML: (where, html) => { own.innerHTML += html; },
      appendChild: child => child,
    };
    return new Proxy(own, {
      get(target, name) {
        if (name in target) return target[name];
        if (name in calls) return calls[name];
        return typeof name === 'symbol' ? undefined : () => undefined;   // focus, scrollIntoView, remove, …
      },
      set(target, name, value) { target[name] = value; return true; },
    });
  }

  // What a section draws on. An element drawn there exists only while its id
  // is in what was last written, and is new (no listeners) after each write.
  let written = '';
  const drawn = new Map();
  const mount = {
    get innerHTML() { return written; },
    set innerHTML(html) { written = String(html); drawn.clear(); },
  };
  const within = id => {
    if (written.includes(`id="${id}"`)) return true;
    for (const node of drawn.values()) if (String(node.innerHTML).includes(`id="${id}"`)) return true;
    return false;
  };

  const document = {
    body: element('body'),
    documentElement: element('html'),
    activeElement: null,
    visibilityState: 'visible',
    readyState: 'complete',
    getElementById(id) {
      if (staticIds !== null && !staticIds.includes(id)) {
        if (!within(id)) return null;
        if (!drawn.has(id)) drawn.set(id, element(id));
        return drawn.get(id);
      }
      if (!byId.has(id)) byId.set(id, element(id));
      return byId.get(id);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => element(),
    contains: () => true,
    addEventListener(type, fn) { listeners.push([type, fn]); },
    dispatchEvent(event) { for (const [type, fn] of listeners.slice()) if (type === event.type) fn(event); return true; },
  };
  document.body.contains = () => false;
  return { document, element, byId, listeners, mount, drawn };
}

module.exports = { stubDom };
