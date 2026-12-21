// UI state only. Data comes from the server and is rendered as it arrives:
// no totals, rules or lists are worked out in the browser.
export const state = {
  section:  null,     // key of the section on screen
  moreOpen: false,    // the phone dock's More sheet

  // Settings → Connection. status: idle | loading | ok | failed
  connection: { status: 'idle', data: null, message: '' },
};
