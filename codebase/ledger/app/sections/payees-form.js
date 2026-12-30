import { state } from '../core/state.js';
import { esc, maxLength } from '../core/utils.js';
import { message, button, icon } from '../core/ui.js';
import { hasProjects, projectField } from './project-field.js';

// The form of a payee (0.55): a whole card with the width of the body, as the
// forms of a transaction and an account are, its fields four across from
// 1100px in three named groups (who it is, type and place, what it is tied
// to). One form for a new payee and for one being changed; every word and
// every list is the server's (view_payees: `add`, `form_words`, the lists).

const _options = (list, value) => list.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');

// What the form says of itself: its title, the line under it and its two buttons.
export const formWords = (data, fresh) => (fresh ? data.add : data.form_words?.edit) ?? {};

// `row` is the payee being changed, or null for a new one: the same fields,
// with the people and debts a new payee can be given.
export function payeeForm(row) {
  const fresh = row === null;
  const all = state.payees.data;
  const d = fresh ? { ...all, beneficiaries: state.payees.data.add.beneficiaries, debts: state.payees.data.add.debts } : all;
  const f = state.payees.draft;
  const words = formWords(all, fresh);
  const w = all.form_words ?? {};
  const group = key => (typeof w.groups?.[key] === 'string' && w.groups[key] !== '' ? `<h2 class="form-g">${esc(w.groups[key])}</h2>` : '');
  const error = state.payees.error === '' ? '' : message('err', state.payees.error);
  return `<form class="card form-card pay-form" id="payForm" novalidate autocomplete="off"${fresh ? '' : ` data-id="${esc(row.id)}"`}>${error}<div class="form">`
    + group('identity')
    + `<div class="field wide"><label for="payName">${esc(w.name_label ?? '')}</label><input id="payName" data-field="name" autocapitalize="words"${maxLength(d.limits, 'name')} value="${esc(f.name)}"></div>`
    + group('place')
    + `<div class="field"><label for="payType">${esc(w.type_label ?? '')}</label><select id="payType" data-field="payee_type_key">${_options(d.types, f.payee_type_key)}</select></div>`
    + `<div class="field"><label for="payChannel">${esc(w.channel_label ?? '')}</label><select id="payChannel" data-field="channel">${_options(d.channels, f.channel)}</select></div>`
    + `<div class="field wide"><label for="payArea">${esc(w.area_label ?? '')}</label><input id="payArea" data-field="area" autocapitalize="words"${maxLength(d.limits, 'area')} placeholder="${esc(d.area_placeholder)}" value="${esc(f.area)}"></div>`
    + (Array.isArray(d.beneficiaries) || Array.isArray(d.debts) || hasProjects(d.project) ? group('links') : '')
    + (!Array.isArray(d.beneficiaries) ? '' : `<div class="field wide"><label for="payPerson">${esc(d.beneficiary_label)}</label><select id="payPerson" data-field="beneficiary_key">${_options(d.beneficiaries, f.beneficiary_key)}</select><span class="hint">${esc(d.beneficiary_hint)}</span></div>`)
    + (!Array.isArray(d.debts) ? '' : `<div class="field wide"><label for="payDebt">${esc(d.debt_label)}</label><select id="payDebt" data-field="linked_account_id">${_options(d.debts, f.linked_account_id)}</select><span class="hint">${esc(d.debt_hint)}</span></div>`)
    + projectField(d.project, 'payProject', f.project_id, { wide: true })
    + `<div class="field wide form-end"><div class="ctl"><button type="submit" class="primary" id="paySave">${icon('check')}${esc(words.save_label)}</button>`
    + `${fresh ? button(words.cancel_label, { iconName: 'x', data: { act: 'cancel-new' } }) : button(words.cancel_label, { iconName: 'x', data: { act: 'cancel', id: row.id } })}</div></div>`
    + '</div></form>';
}
