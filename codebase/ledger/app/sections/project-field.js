import { esc } from '../core/utils.js';
import { chosenSides } from './add-draft.js';

// The Project field (0.61), on the forms of a transaction, an account, a payee
// and a recurring transaction: its label, its hint and its list are the
// server's (`choice`: { label, hint, options }), and it sends none while there
// is no project, so there is then no field. A closed project is listed only on
// what already has it.
export const hasProjects = choice => choice !== null && typeof choice === 'object' && Array.isArray(choice?.options) && choice.options.length > 0;

export const projectOptions = (choice, value) => choice.options.filter(option => option.closed !== true || option.value === value)
  .map(option => `<option value="${esc(option.value)}"${option.value === value ? ' selected' : ''}>${esc(option.label)}</option>`).join('');

export const projectHint = (choice, value, reminder = '') => (reminder !== '' && (value ?? '') === '' ? `<span class="hint pro-remind">${esc(reminder)}</span>` : `<span class="hint">${esc(choice.hint)}</span>`);

// `data` is the field's own attribute: the forms that copy every [data-field]
// into their draft name it there.
// `reminder` takes the hint's place while the field has none (0.63): the server's words for a category that nearly always has one.
export function projectField(choice, id, value, { data = 'data-field="project_id"', wide = false, reminder = '' } = {}) {
  if (!hasProjects(choice)) return '';
  return `<div class="field${wide ? ' wide' : ''}"><label for="${esc(id)}">${esc(choice.label)}</label><select id="${esc(id)}" ${data}>${projectOptions(choice, value ?? '')}</select>${projectHint(choice, value, reminder)}</div>`;
}

// ── On the form of a transaction ──────────────────────────────────────────────

// True where the category can belong to a project (the server's word) and there is one.
export const takesProject = (form, category) => category.project === true && hasProjects(form.project);

// What the field shows for a new entry while nobody has chosen: what the
// server will fill in when it is saved, from the projects it sent with the
// recurring transaction being confirmed, the accounts and the payees. Shown
// only: an entry saved like this says nothing about its project, and the
// server decides.
export function suggestedProject(add, form, category) {
  const own = add.confirming?.project_id ?? '';
  if (own !== '') return own;
  const chosen = chosenSides(category, add.draft);
  const named = [category.from === null ? '' : chosen.from, category.to === null ? '' : chosen.to]
    .map(id => form.accounts.find(account => account.id === id)?.project_id ?? '').filter(id => id !== '');
  if (named.length > 0) return named.every(id => id === named[0]) ? named[0] : '';
  const name = (add.draft.payee ?? '').trim();
  if (!category.payee || name === '') return '';
  if (add.payeeProject?.name === name) return add.payeeProject.project_id;
  return (form.payees ?? []).find(payee => payee.name.toLowerCase() === name.toLowerCase())?.project_id ?? '';
}

// What the field stands on: what was chosen (none is a choice too), or the suggestion.
export const shownProject = (add, form, category) => (typeof add.draft.project === 'string' ? add.draft.project : suggestedProject(add, form, category));

// The reminder for a category, while nobody has said it is for none (choosing None is an answer).
export const projectReminder = (add, category) => (typeof add.draft.project !== 'string' && typeof category.project_reminder === 'string' ? category.project_reminder : '');

// The project a repeated transaction starts from: the one it had, unless that
// one has been closed since; then the field fills itself in again.
export function repeatedProject(form, id) {
  if (typeof id !== 'string') return null;
  const option = hasProjects(form?.project) ? form.project.options.find(entry => entry.value === id) : undefined;
  return option !== undefined && option.closed !== true ? id : null;
}
