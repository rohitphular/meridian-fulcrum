// Line icons: 24 grid, stroke 1.75, drawn with currentColor.
// One map for the whole app. Category and subtype icons are data: the lookups
// carry an icon name from this map.
// One set, one weight: every icon is strokes on the same 24 grid, and is shown
// at 16, 20 or 24 pixels (the stylesheet's .ic sizes). No emoji, no filled
// shapes, no pictures from anywhere else.

export const ICONS = {
  logo: '<path d="M6 4h11a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2z"/><path d="M6 17a2 2 0 0 1 2-2h11M10 8h5M10 11.5h3"/>',
  home: '<path d="M3 11 12 3.5 21 11"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  list: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  wallet: '<path d="M4 7a2 2 0 0 1 2-2h11v3"/><path d="M4 7v10a2 2 0 0 0 2 2h14V8H6a2 2 0 0 1-2-1z"/><path d="M16 13.5h.01"/>',
  down: '<path d="M3 7l6 6 4-4 8 8"/><path d="M21 11v6h-6"/>',
  repeat: '<path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/>',
  bars: '<path d="M4 20h16"/><path d="M7.5 20v-6M12 20V6M16.5 20v-9"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12h.01"/>',
  store: '<path d="M4 9l1.5-5h13L20 9"/><path d="M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 9"/><path d="M5.5 12v8h13v-8M10 20v-4h4v4"/>',
  tag: '<path d="M3.5 12.5V4.5h8l9 9-8 8z"/><path d="M8 9h.01"/>',
  sliders: '<path d="M4 6h8M16 6h4M4 12h2M10 12h10M4 18h10M18 18h2"/><circle cx="14" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
  above: '<path d="M12 19V5M6 11l6-6 6 6"/>', below: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.5-4L4 8.5"/><path d="M4 4v4.5h4.5"/><path d="M4 13a8 8 0 0 0 14.5 4l1.5-1.5"/><path d="M20 20v-4.5h-4.5"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  alert: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  in: '<path d="M17 7 7 17"/><path d="M7 9v8h8"/>',
  out: '<path d="M7 17 17 7"/><path d="M9 7h8v8"/>',
  swap: '<path d="M4 8h15l-3-3"/><path d="M20 16H5l3 3"/>',
  adjust: '<path d="M5 8h6M8 5v6M13 17h6M18 4 6 20"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5a3.2 3.2 0 0 1 0 6.2M17.5 14.5A6 6 0 0 1 21 20"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  bank: '<path d="M3 10 12 4l9 6z"/><path d="M5.5 10v8M10 10v8M14 10v8M18.5 10v8M3 20h18"/>',
  // a coin, of no currency (0.68: it had a pound sign)
  coin: '<circle cx="12" cy="12" r="8.5"/><path d="M7.5 12a4.5 4.5 0 0 1 4.5-4.5M12 16.5a4.5 4.5 0 0 0 4.5-4.5"/>',
  // savings, in any currency: a money box
  piggy: '<path d="M4 12.5C4 9.4 7.2 7 11.3 7c.9 0 1.8.1 2.6.3L17 5.3v3.2c1 .7 1.7 1.6 2.1 2.6H21v4h-2.1c-.5.8-1.2 1.5-2 2V20h-3v-1.6a13 13 0 0 1-4.6 0V20h-3v-3C4.8 15.9 4 14.3 4 12.5z"/><path d="M9.2 10.2h3.6M16 11.7h.01"/>',
  cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5h.01M17.5 14.5h.01"/>',
  chart: '<path d="M4 20h16"/><path d="M5 15l4.5-4.5 3 3L19 7"/><path d="M15 7h4v4"/>',
  building: '<path d="M4 20V9l8-5 8 5v11z"/><path d="M9.5 20v-5h5v5M9.5 10.5h.01M14.5 10.5h.01"/>',
  umbrella: '<path d="M12 3v2M4 12a8 8 0 0 1 16 0zM12 12v6a2 2 0 0 0 4 0"/>',
  safe: '<rect x="4" y="4" width="16" height="15" rx="2"/><circle cx="12" cy="11.5" r="3"/><path d="M12 8.5v1M7 19v2M17 19v2"/>',
  gem: '<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9 4l3 5 3-5"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19M6 15h4"/>',
  doc: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>',
  download: '<path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/>',
  bag: '<path d="M6 8h12l1 12H5z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  food: '<path d="M7 3v18M5 3v5a2 2 0 0 0 4 0V3"/><path d="M17 21V3c-2 2-3 5-3 9h3"/>',
  car: '<path d="M5 16l1.5-6h11L19 16"/><path d="M4 16h16v3H4zM7 19v1.5M17 19v1.5M8 13h.01M16 13h.01"/>',
  bolt: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
  quote: '<path d="M10 7H5v6h5zM10 10c0 4-1.5 6-4 7M19 7h-5v6h5zM19 10c0 4-1.5 6-4 7"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  play: '<circle cx="12" cy="12" r="8.5"/><path d="M10 8.5v7l6-3.5z"/>',
  plane: '<path d="M3 12.5 21 4l-6 17-3-7.5z"/><path d="M12 13.5 21 4"/>',
  gift: '<path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13"/><path d="M12 7c-1.5-4-6-3-4 0M12 7c1.5-4 6-3 4 0"/>',
  glass: '<path d="M7 3h10l-1 7a4 4 0 0 1-8 0z"/><path d="M12 14v6M8.5 20h7"/>',
  percent: '<path d="M6 18 18 6"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
  briefcase: '<rect x="3.5" y="8" width="17" height="11" rx="2"/><path d="M9 8V5h6v3M3.5 13h17"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2.5 2.5M13.5 9.5l2 2"/>',
  undo: '<path d="M8 6 3 11l5 5"/><path d="M3 11h11a5 5 0 0 1 0 10h-3"/>',
  db: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2"/>',
  merge: '<path d="M6 4v5a5 5 0 0 0 5 5h7"/><path d="M6 20v-5M15 11l3 3-3 3"/>',
  stop: '<circle cx="12" cy="12" r="8.5"/><path d="M9 9h6v6H9z"/>',
  flag: '<path d="M6 21V4"/><path d="M6 5h11l-2.5 4 2.5 4H6"/>',
  bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z"/><path d="M10 21a2.2 2.2 0 0 0 4 0"/>',
  // 0.41: a file going in (Import), where a file coming out is `download`
  upload: '<path d="M12 16V5"/><path d="M7 9l5-5 5 5"/><path d="M5 20h14"/>',
  // investment income: two coins, one behind the other
  coins: '<circle cx="9" cy="14" r="5.5"/><path d="M12.5 5.2a5.5 5.5 0 1 1 5.6 9.1"/><path d="M9 11.8v4.4"/>',
  // "other": a plain box
  box: '<path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16z"/><path d="M3.5 8 12 12.5 20.5 8M12 12.5v8"/>',
  // the Investments group: a pie with a slice lifted out
  pie: '<path d="M11 4.5a8 8 0 1 0 8.5 8.5H11z"/><path d="M14.5 3.5a6 6 0 0 1 6 6h-6z"/>',
  // a tenant: a door
  door: '<path d="M6.5 20.5v-16h11v16"/><path d="M4 20.5h16M14 12.5h.01"/>',
  // 0.68: one icon for one thing (SCREENS.md)
  compass: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  layers: '<path d="M12 4 3.5 8.5 12 13l8.5-4.5z"/><path d="M3.5 12.5 12 17l8.5-4.5"/><path d="M3.5 16.5 12 21l8.5-4.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  select: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.3l2.8 2.8 5.2-5.8"/>',
  scales: '<path d="M12 4v16M8 20h8M5 7h14"/><path d="M5 7l-2.5 6.5a2.6 2.6 0 0 0 5 0z"/><path d="M19 7l-2.5 6.5a2.6 2.6 0 0 0 5 0z"/>',
  skip: '<path d="M6 6l8 6-8 6z"/><path d="M17.5 6v12"/>',
  // 0.83: what is still to come (Forecast): an hourglass
  owed: '<circle cx="15" cy="6.5" r="3"/><path d="M3 13h3.5l3 1.5H13a1.5 1.5 0 0 1 0 3H9"/><path d="M14 16l4.6-2.1a1.6 1.6 0 0 1 1.4 2.9L13.5 20.5H7L3 19.5"/>',
  ahead: '<path d="M7 3.5h10M7 20.5h10"/><path d="M8.5 3.5v3c0 2.6 3.5 3.6 3.5 5.5s-3.5 2.9-3.5 5.5v3M15.5 3.5v3c0 2.6-3.5 3.6-3.5 5.5s3.5 2.9 3.5 5.5v3"/>',
  dot: '<circle cx="12" cy="12" r="2"/>'
};

export const hasIcon = name => Object.prototype.hasOwnProperty.call(ICONS, name);

// Names come from code or validated lookups, never from free text.
export function icon(name) {
  return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${hasIcon(name) ? ICONS[name] : ICONS.dot}</svg>`;
}
