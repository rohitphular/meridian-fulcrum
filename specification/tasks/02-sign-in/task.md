# 02 · Sign-in

**Goal:** nothing is readable or writable without the PIN and an authenticator code.

**Depends on:** 01.

**Mock:** [mock.html](mock.html). It opens on an **Unlock** card with a PIN field, an authenticator-code field and one button. After unlocking, Settings shows a **Session** row with **Lock now**. (The mock accepts any 4-digit PIN and any 6-digit code. Later mocks skip this screen so they open faster; the real app always has it.)

## What exists after this task

- The standard PIN + TOTP sign-in in front of every action.
- A session that lasts 6 hours in `sessionStorage`.
- Lock-out after 3 failed attempts, and an audit log tab.

## Build

Follow `security/AUTH-PIN-TOTP.md` exactly, section "Implementing auth in a new application". This task adds no design of its own.

### Needs you

Set the Script Properties (PIN, TOTP secret, `TOTP_ENABLED`), and enrol the authenticator app. Never paste these values into the chat or into a file in the repository.

### Backend

| File | Contents |
|---|---|
| `app-auth.gs` | Copied verbatim from the standard / the old module: `checkLocked`, `checkPin`, TOTP (RFC 6238, ±1 window), `recordAccess` |
| `app-router.gs` | Every action except `verify` runs `checkLocked`, then `checkPin`, then `recordAccess`, in that order |

| Action | Method | Returns |
|---|---|---|
| `verify` | GET | `{ ok: true }` or one of the errors below |

| Error | When |
|---|---|
| `auth` | Wrong PIN |
| `totp_invalid` | Wrong or expired code |
| `locked` | 3 failures from this address. Stays locked until cleared by hand in the sheet |
| `not_setup` | Script Properties missing |

The `audit_access` tab has the columns the standard lists. It is a log: it has no sync columns and is never synced.

### Frontend

- `core/auth.js` built on `_shared/auth.js` (`createAuthModule`), as the standard describes.
- One overlay: PIN, authenticator code, **Unlock**. Shown before anything else loads and whenever a call returns `auth` or `locked`.
- Each error code maps to a sentence. `locked` tells the user it must be unlocked in the sheet.
- Settings gains a Session row: unlocked, time remaining, **Lock now** (clears the session and shows the overlay).
- The PIN is never written to `localStorage`, never logged, never put in a URL that is logged.

## Out of scope

- Multiple users. Changing the PIN from the app.

## How to test

**Automated**

| Test | Expect |
|---|---|
| Any action without a PIN | `auth`; no handler runs |
| Order of checks | A locked address gets `locked` even with the right PIN |
| Right PIN, wrong code, TOTP enabled | `totp_invalid` |
| Code from the previous and next 30-second window | Accepted |
| Code two windows old | `totp_invalid` |
| Third consecutive failure | `locked`; a fourth attempt with correct values is still `locked` |
| A successful call | One row appended to `audit_access` |
| Audit row contents | Contains no PIN and no code |
| `ping` | Now requires sign-in |

**Manual**

1. Open the app: only the Unlock card is visible; no tabs. Compare with the mock.
2. Wrong PIN: a clear message; the fields stay.
3. Right PIN, wrong code: the code message.
4. Right PIN and code: Settings appears.
5. Reload the page: still unlocked. Close the tab and reopen: locked again.
6. **Lock now** returns to the Unlock card.
7. Fail three times: the locked message. Clear the lock in the sheet as the standard describes; sign-in works again.
8. Look at `audit_access`: rows for each attempt; no secret in any cell.
9. Phone width: the card fits; the numeric keypad opens for both fields.

## Done when

- [ ] Every action except `verify` refuses without a valid session.
- [ ] Lock-out and audit log work as the standard says.
- [ ] Automated tests pass, including all of task 01's.
- [ ] Manual checks 1–9 done.
- [ ] `progress.md` updated; the note from task 01 about the open endpoint is closed.
