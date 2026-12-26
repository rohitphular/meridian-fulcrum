import { createAuthModule } from '../../_shared/auth.js';
import { LedgerAPI } from './api.js';
import { store } from './utils.js';
import { firstQuestions } from './prefetch.js';

// Session key: lg_session, in sessionStorage (gone when the tab closes).
export const { start: startAuth, readSession, lock, lockNow } = createAuthModule({
  sessionKey:  'lg_session',
  verifyFn:    fields => LedgerAPI.verify(fields, firstQuestions(store.get('section'))),
  signOutFn:   session => LedgerAPI.signOut(session),
  metaFn:      () => LedgerAPI.clientMeta(),
  onSession:   session => LedgerAPI.setSession(session),
  reloadEvent: 'lg:reload',
  lockEvent:   'lg:lock',
});

// Any call answered `auth` or `locked` brings the gate back with the reason.
LedgerAPI.onAuthError(response => lock(response.message));
