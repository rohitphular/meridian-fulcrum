// What core/api.js says when the server gave no answer of its own. Every other
// sentence comes from the server; these cannot, because they are about the
// server not being reached or not being understood.
export const MESSAGES = {
  not_configured:   'The app has not been pointed at its backend yet. Set SCRIPT_URL in app/config.js.',
  offline:          'This device is offline. Check the connection and try again.',
  request_timeout:  'The server took too long to answer. Try again.',
  connection_error: 'The server could not be reached. Check the connection and try again.',
  invalid_response: 'The server sent an answer the app could not read. Try again.',
  local_unavailable: 'Sync runs only when the app is opened on your machine.',
  request_cancelled: 'Stopped waiting for the server. The change may still have been saved: check before you try again.',
  signed_out:        'Your session ended. Unlock again.',
  // A change went out and no answer the app could read came back (0.51).
  lost_change:       'The server did not answer, so the app cannot tell whether this was saved. Look for it before you try again.',
};

// A change whose answer was lost may have been saved all the same. "Could not
// be reached. Try again" was untrue for it and invited a second copy; the
// sentence now says what is known. (Stopping the wait has its own sentence.)
const LOST_CHANGES = ['connection_error', 'request_timeout', 'invalid_response'];
export function lostChange(response) {
  return response.ok !== true && LOST_CHANGES.includes(response.error) ? { ...response, message: MESSAGES.lost_change } : response;
}
