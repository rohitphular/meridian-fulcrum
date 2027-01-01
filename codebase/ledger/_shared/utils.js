// Pure helpers shared by every Ledger screen. No state, no network.

export const el = id => document.getElementById(id);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

// localStorage or sessionStorage by name, or null. A browser that blocks site
// data throws on the very mention of either: the app then opens all the same
// and runs without remembering, where it used to stop at a blank page.
export function storageOf(name) {
  try { return globalThis[name] ?? null; } catch (_) { return null; }
}

// Namespaced storage: store.get('theme') reads 'lg_theme'. Storage can be
// unavailable (private mode); the app then runs without remembering.
export function createStore(slug, storage) {
  const key = name => `${slug}_${name}`;
  return {
    get(name) { try { return storage.getItem(key(name)); } catch (_) { return null; } },
    set(name, value) { try { storage.setItem(key(name), String(value)); } catch (_) { /* not remembered */ } },
    remove(name) { try { storage.removeItem(key(name)); } catch (_) { /* nothing to remove */ } },
  };
}
