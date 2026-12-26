// Questions asked in the same moment go to the server as one request
// (view_batch, since 0.47): a screen, the header, the month list and the bell
// are answered by one round trip instead of four. Each question still gets its
// own answer, exactly as if it had been asked alone.
// Nothing here knows about sessions or the network: `sendBatch(questions,
// quiet)` and `sendOne(params, quiet)` are given by core/api.js, and both
// resolve to { ok, ... } without ever throwing.

// The server takes up to 12 questions; an address has to stay short.
const MAX_QUESTIONS = 8;
const MAX_QUERY_CHARS = 1400;

const _unreadable = () => ({ ok: false, error: 'invalid_response', message: 'The server sent an answer the app could not read. Try again.' });

// One question's answer out of the batch's.
function _answerOf(response, at) {
  if (response.ok !== true) return { ...response };
  const answer = Array.isArray(response.data.answers) ? response.data.answers[at] : undefined;
  if (answer === null || typeof answer !== 'object' || typeof answer.ok !== 'boolean') return _unreadable();
  if (answer.ok === true && (answer.data === null || typeof answer.data !== 'object')) answer.data = {};
  if (answer.ok === false && (typeof answer.message !== 'string' || answer.message === '')) answer.message = 'Something went wrong. Try again.';
  if (answer.ok === false && typeof answer.error !== 'string') answer.error = 'request_failed';
  return answer;
}

// Pure: the waiting questions in the groups they are sent in, in order.
export function groupsOf(waiting) {
  const groups = [];
  let size = 0;
  for (const item of waiting) {
    const cost = encodeURIComponent(JSON.stringify(item.params)).length + 3;
    const last = groups.at(-1);
    if (last === undefined || last.length >= MAX_QUESTIONS || size + cost > MAX_QUERY_CHARS) { groups.push([item]); size = cost; }
    else { last.push(item); size += cost; }
  }
  return groups;
}

// Answers ask(params, quiet) → Promise of that question's answer. `later` is
// setTimeout unless a test gives its own.
export function batcher(sendBatch, sendOne, later = fn => setTimeout(fn, 0)) {
  let waiting = [];
  let scheduled = false;
  // A server from before 0.47 does not know view_batch: from then on each question goes alone.
  let alone = false;

  function flush() {
    scheduled = false;
    const all = waiting;
    waiting = [];
    for (const group of groupsOf(all)) {
      // The loader shows unless every question of the group was asked behind the screen.
      const quiet = group.every(item => item.quiet);
      // One question goes the same way: only a batch's answer says which tabs it was made from.
      if (alone) { group.forEach(item => sendOne(item.params, item.quiet).then(item.resolve)); continue; }
      sendBatch(group.map(item => item.params), quiet).then(response => {
        if (response.ok === false && response.error === 'unknown_action') {
          alone = true;
          group.forEach(item => sendOne(item.params, item.quiet).then(item.resolve));
          return;
        }
        group.forEach((item, at) => item.resolve(_answerOf(response, at)));
      });
    }
  }

  return (params, quiet = false) => new Promise(resolve => {
    waiting.push({ params, quiet, resolve });
    if (!scheduled) { scheduled = true; later(flush); }
  });
}
