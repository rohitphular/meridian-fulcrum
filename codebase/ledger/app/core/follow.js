// What a change is asked to answer besides itself (0.52). A change costs one
// round trip to the server and the screen drawn after it cost a second one:
// the page now sends, with the change, the questions it would ask the moment
// the change is answered (`then`), and the server answers them in the same
// request, after it has written. They are the questions the header and the
// bell always ask, those of the screen in front, and those of the screen
// before it (a form goes back to the list it was opened from). Only the
// questions are kept here, never an answer.

// One request answers at most this many besides the change.
const MAX_THEN = 8;
// Asked again after every change (main.js, lg:reload): the header, the bell, the month list, and the lists the forms draw from.
const ALWAYS = [{ action: 'view_settings' }, { action: 'view_attention' }, { action: 'view_months' }, { action: 'get_options' }];

const _key = params => JSON.stringify(Object.keys(params).sort().map(name => [name, String(params[name])]));

let _front = new Map();    // asked since the screen in front was opened
let _behind = new Map();   // asked by the screen before it
let _changes = 0;          // changes sent and answered, counted

export const follow = {
  // A screen asked this (core/api.js: a question whose answer is remembered).
  asked(params) { const key = _key(params); _front.delete(key); _front.set(key, { ...params }); },
  // Another screen, or another month, is being opened.
  visit() { if (_front.size > 0) { _behind = _front; _front = new Map(); } },
  forget() { _front = new Map(); _behind = new Map(); },
  // The questions to send with a change: the newest of the screen in front first.
  questions() {
    const all = new Map();
    for (const params of [...ALWAYS, ...[..._front.values()].reverse(), ...[..._behind.values()].reverse()]) if (!all.has(_key(params))) all.set(_key(params), params);
    return [...all.values()].slice(0, MAX_THEN);
  },
  // Other ways the question `params` is asked that `data` is also the answer to.
  // Asked with no month (the server's current one) and answered with the month
  // it is for: it is the answer to the question that names that month too,
  // which is how the screen asks once the month list has arrived. The same for
  // one insight asked for without its name or its period (the server's own).
  sameAs(params, data) {
    const same = [];
    if (!('month' in params) && /^\d{4}-\d{2}$/.test(data.month)) same.push({ ...params, month: data.month });
    if (params.action === 'view_insight' && Array.isArray(data.views) && Array.isArray(data.spans)) {
      const view = data.views.find(one => one.selected === true)?.key, span = data.spans.find(one => one.selected === true)?.value;
      if (typeof view === 'string' && typeof span === 'string') same.push({ ...params, view, span });
    }
    return same;
  },
  // A change is being sent: its number, to hand back with its answer.
  begin() { return ++_changes; },
  // The answers of `then`, each with its question: [[params, answer]] for those that can be remembered.
  // `ticket` is the change's number: when another change was sent or answered while this one was on its way
  // (what waited on the device, sent behind a save), its answers may be from before that one, and none is kept.
  answered(questions, answers, ticket) {
    const alone = ticket === undefined || ticket === _changes;
    if (ticket !== undefined) _changes++;
    if (!alone || !Array.isArray(questions) || !Array.isArray(answers)) return [];
    return questions.map((params, at) => [params, answers[at]])
      .filter(([, answer]) => answer !== null && typeof answer === 'object' && answer.ok === true && answer.data !== null && typeof answer.data === 'object');
  },
};
