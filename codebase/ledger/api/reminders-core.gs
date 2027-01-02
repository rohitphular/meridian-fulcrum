// =============================================================================
// LEDGER — Reminders by email (0.95). One email a day at most, from the daily
// trigger (dailyRates), to the owner of the script and nobody else:
//   - a payment that is due tomorrow and still expected;
//   - a bank or cash account that is about to go below zero, said once.
// Nothing to say, no email. Off until it is turned on in Settings.
//
// SWITCHED OFF HERE: sending needs three permissions that api/appsscript.json
// does not ask for, and only the owner can give them (RUNBOOK.md, "Reminders
// by email"). Until REMINDERS_ALLOWED is true Settings has no such row, the
// server refuses the setting, and the daily run does nothing more than before.
// =============================================================================

const REMINDERS_ALLOWED = false;
function remindersAllowed_() { return REMINDERS_ALLOWED; }

const REMINDERS_SETTING = 'email_reminders';
// An account is "about to" run short when its day is this near.
const REMINDERS_SHORT_DAYS = 7;
// { on: the last day an email went, short: the accounts already told about }. Ids and a date, never a name or an amount.
const REMINDERS_PROPERTY = 'LEDGER_REMINDERS';
const REMINDERS_SUBJECT = 'Ledger: ';

function remindersSent_() {
  const text = PropertiesService.getScriptProperties().getProperty(REMINDERS_PROPERTY);
  try {
    const sent = JSON.parse(text);
    return { on: textOf_(sent.on), short: Array.isArray(sent.short) ? sent.short.map(String) : [] };
  } catch (error) { return { on: '', short: [] }; }
}

// What is to be said today: { due: [sentence], short: [sentence], low: [account id] }.
function remindersFor_(today, told) {
  if (existingSheet_(ACCOUNTS_SHEET) === null || existingSheet_(RECURRING_SHEET) === null) return { due: [], short: [], low: [] };
  const accounts = readAccounts_(), recurring = readRecurring_(), money = moneyFormatter_();
  const tomorrow = attentionDayAfter_(today, 1);
  const book = occurrenceBook_(recurring), words = recurringWords_(accounts, money);
  // (A payment leaves an account; pay that comes in needs no reminder.)
  const due = recurring.filter(function(row) {
    return isActive_(row) && textOf_(row.from_account_id) !== '' && occurrencesIn_(row, tomorrow.slice(0, 7)).indexOf(tomorrow) !== -1 && book.of(row, tomorrow).state === 'open';
  }).map(function(row) { return words(row).what + ' is due tomorrow.'; }).sort();

  const low = forecast_(accounts, recurring, today, REMINDERS_SHORT_DAYS, forecastEstimates_(accounts, recurring, settingValue_('display_currency'), today)).accounts.filter(function(one) { return one.short_on !== '' && one.now >= 0; });
  return {
    due: due,
    short: low.filter(function(one) { return told.indexOf(String(one.row.id)) === -1; }).map(function(one) { return forecastShortText_(one, today, money); }),
    low: low.map(function(one) { return String(one.row.id); }),
  };
}

// Run once a day after the rates. Never throws: the rates are in whatever happens here.
function dailyReminders_() {
  if (!remindersAllowed_()) return;
  try {
    if (settingValue_(REMINDERS_SETTING) !== 'on') return;
    const today = todayText_(), sent = remindersSent_();
    if (sent.on === today) return;
    const found = remindersFor_(today, sent.short), lines = found.short.concat(found.due);
    if (lines.length > 0) {
      const subject = REMINDERS_SUBJECT + (lines.length === 1 ? lines[0].replace(/\.$/, '') : countText_(lines.length, 'reminder', 'reminders'));
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), subject, lines.join('\n') + '\n\nTurn these off in Ledger: Settings, General.');
    }
    // An account that is no longer short is forgotten, so it is said again the next time.
    PropertiesService.getScriptProperties().setProperty(REMINDERS_PROPERTY, JSON.stringify({ on: lines.length > 0 ? today : sent.on, short: found.low }));
    console.log('dailyReminders_: due=' + found.due.length + ' short=' + found.short.length);
  } catch (error) {
    console.error('dailyReminders_: error=reminders_failed');
  }
}

// What turning it on needs: the right to send, whose address it is, and the daily trigger.
function remindersReady_() {
  try { if (Session.getEffectiveUser().getEmail() === '' || MailApp.getRemainingDailyQuota() < 0) return false; }
  catch (error) { return false; }
  return installTriggers_().ok === true;
}

function remindersSettingRow_() {
  const on = settingValue_(REMINDERS_SETTING) === 'on';
  return {
    text: on ? 'On' : 'Off',
    options: [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }],
    hint: 'One a day at most: a payment due tomorrow, or an account about to run short.',
  };
}
