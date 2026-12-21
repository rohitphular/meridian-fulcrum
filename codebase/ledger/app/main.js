import { state } from './core/state.js';
import { el, store } from './core/utils.js';
import { icon, hideMsg } from './core/ui.js';
import { initNav, showSection } from './core/nav.js';

const THEME_COLORS = { light: '#EEF1F5', dark: '#0D1117' };

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', THEME_COLORS[theme]);
  el('themeToggle').innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
}

function init() {
  if (location.protocol === 'file:') return;

  // index.html has already applied the remembered (or system) theme.
  setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  el('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    store.set('theme', next);
    setTheme(next);
  });

  el('markSide').innerHTML = el('markTop').innerHTML = icon('logo');
  el('monthPrev').innerHTML = icon('left');
  el('monthNext').innerHTML = icon('right');
  el('msgClose').innerHTML = icon('x');
  el('msgClose').addEventListener('click', hideMsg);

  initNav();
  showSection(store.get('section'));

  // Sections dispatch lg:reload after a successful change; the screen is then
  // drawn again from fresh server data.
  document.addEventListener('lg:reload', () => {
    state.connection = { status: 'idle', data: null, message: '' };
    showSection(state.section);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
