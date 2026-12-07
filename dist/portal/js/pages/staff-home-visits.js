import { homeLocationView } from './admin-common.js';
import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatDateTime, t } from '../core/i18n.js';
import { alertBox, errorMessage, loading, pageHeading, setBusy } from '../core/ui.js';

// Phase 9 Milestone 4: Wareed home collection visits.
//   * Home-visit coordinators (home_visit.manage) see the visits of their branches with the MINIMUM contact data
//     (account holder name + mobile) to arrange them, and record contact attempts, appointments, staff and payment.
//   * Collection staff see only the visits assigned to them: order, initials, appointment. No contact data.
const ltr = (x) => (x ? h('span', { class: 'p-ltr', dir: 'ltr' }, x) : '–');
const when = (iso) => (iso ? formatDateTime(iso) : '–');

export default async function render({ app, session }) {
  const coordinator = session.permissions.includes('home_visit.manage');
  const body = h('div', {}, loading());
  mount(app, h('div', { class: 'p-medium' },
    h('p', { class: 'p-badge p-badge--muted' }, t('staff.portal')),
    h('div', { class: 'p-mt-s' }, pageHeading(t('hv.title'), coordinator ? t('hv.leadCoordinator') : t('hv.leadAssigned'))),
    h('div', { class: 'p-mt-m' }, body)));

  if (!coordinator) {
    try {
      const { items } = await api('GET', '/staff/home-visits/assigned');
      if (!items.length) return mount(body, alertBox('info', null, t('hv.none')));
      mount(body, h('ul', { class: 'p-list' }, items.map((x) => h('li', { class: 'p-item' },
        h('div', {}, h('p', { class: 'p-item__title' }, ltr(x.orderId), ' · ', x.patientInitials),
          h('p', { class: 'p-item__meta' }, h('span', {}, t(`hv.status.${x.visit?.status || 'requested'}`)), h('span', {}, when(x.visit?.appointmentAt))))))));
    } catch (err) { mount(body, alertBox('error', errorMessage(err))); }
    return;
  }

  let staffList = [];
  try { staffList = (await api('GET', '/staff/home-visits/staff')).items; } catch { staffList = []; }

  async function load() {
    try {
      const { items } = await api('GET', '/staff/home-visits');
      if (!items.length) return mount(body, alertBox('info', null, t('hv.none')));
      mount(body, h('div', { class: 'p-stack' }, items.map(visitCard)));
    } catch (err) { mount(body, alertBox('error', errorMessage(err))); }
  }

  function visitCard(x) {
    const status = h('div', { 'aria-live': 'polite' });
    const sel = h('select', { class: 'p-input', id: nextId('hvs') }, ['awaiting_contact', 'contact_attempted', 'contacted', 'scheduled', 'staff_assigned', 'reschedule_required', 'cancelled']
      .map((s) => h('option', { value: s }, t(`hv.status.${s}`))));
    const appt = h('input', { class: 'p-input', type: 'datetime-local', 'aria-label': t('hv.appointment') });
    const who = h('select', { class: 'p-input', 'aria-label': t('hv.assign') }, h('option', { value: '' }, t('hv.chooseStaff')), staffList.map((s) => h('option', { value: s.id }, s.name)));
    const note = h('input', { class: 'p-input', maxlength: 500, 'aria-label': t('hv.note'), placeholder: t('hv.note') });
    const save = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('hv.record'));
    save.addEventListener('click', async () => {
      setBusy(save, true);
      try {
        await api('POST', `/staff/home-visits/${x.registrationId}/events`, {
          status: sel.value, ...(sel.value === 'scheduled' && appt.value ? { appointmentAt: new Date(appt.value).toISOString() } : {}),
          ...(sel.value === 'staff_assigned' && who.value ? { assignedUserId: who.value } : {}), ...(note.value.trim() ? { note: note.value.trim() } : {}),
        });
        await load();
      } catch (err) { setBusy(save, false); mount(status, alertBox('error', errorMessage(err))); }
    });
    const payRef = h('input', { class: 'p-input', maxlength: 60, dir: 'ltr', 'aria-label': t('pay.reference'), placeholder: t('pay.reference') });
    const payBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('pay.markPaid'));
    payBtn.addEventListener('click', async () => {
      setBusy(payBtn, true);
      try { await api('POST', `/staff/home-visits/${x.registrationId}/payment`, { status: 'paid', ...(payRef.value.trim() ? { reference: payRef.value.trim() } : {}) }); await load(); }
      catch (err) { setBusy(payBtn, false); mount(status, alertBox('error', errorMessage(err))); }
    });
    const closed = ['completed', 'cancelled'].includes(x.visit?.status);
    return h('section', { class: 'p-card' },
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h3' }, ltr(x.orderId), ' · ', x.patientInitials),
        h('span', { class: 'p-badge' }, t(`hv.status.${x.visit?.status || 'requested'}`))),
      h('dl', { class: 'p-dl p-mt-s' },
        h('dt', {}, t('dash.customerId')), h('dd', {}, ltr(x.customerId)),
        h('dt', {}, t('hv.contact')), h('dd', {}, x.contact.name, ' · ', ltr(x.contact.mobile)),
        h('dt', {}, t('loc.title')), h('dd', {}, homeLocationView(x.homeLocation)),
        h('dt', {}, t('hv.appointment')), h('dd', {}, when(x.visit?.appointmentAt)),
        h('dt', {}, t('hv.assign')), h('dd', {}, x.visit?.assignedTo?.name || '–'),
        h('dt', {}, t('hv.attempts')), h('dd', {}, String(x.visit?.contactAttempts ?? 0)),
        h('dt', {}, t('pay.status')), h('dd', {}, t(`pay.s.${x.payment.status}`)),
        h('dt', {}, t('staffkit.payment')), h('dd', {}, x.checks.paymentEligible ? t('staffkit.eligible') : t('staffkit.notEligible'))),
      h('p', { class: 'p-muted p-small p-mt-s' }, t('hv.contactNote')),
      status,
      closed ? null : h('div', { class: 'p-review-section' }, h('div', { class: 'p-actions' }, sel, appt, who, note, save)),
      !closed && x.payment.status === 'unpaid' ? h('div', { class: 'p-actions' }, payRef, payBtn) : null);
  }
  await load();
}
