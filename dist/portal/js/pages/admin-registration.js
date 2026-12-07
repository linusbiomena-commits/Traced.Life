import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatDate, lang, statusLabel, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, focusTitle, setBusy } from '../core/ui.js';
import { actionForm, adminPage, ageText, branchText, card, checkbox, control, dl, genderText, historyReason, homeLocationView, input, ltr, relationshipText, roleLabel, select, statusBadge, table, when, yesNo } from './admin-common.js';

// Full registration record for authorised administrators. The server audits every view
// (registration.viewed_full) and every action below; actions appear only when the account holds
// the permission and the registration is still awaiting collection.
export default async function render({ app }) {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) {
    mount(app, adminPage(t('admin.regd.title'), null, alertBox('error', t('error.NOT_FOUND'))));
    return;
  }
  const res = await api('GET', `/admin/registrations/${encodeURIComponent(id)}`);
  draw(app, res);
}

function draw(app, { registration: r, permissions, activeBranches }) {
  const refresh = async (message) => {
    const next = await api('GET', `/admin/registrations/${encodeURIComponent(r.id)}`);
    draw(app, next);
    if (message) document.getElementById('action-result')?.replaceChildren(alertBox('success', message));
    return false;
  };
  const p = r.patient;
  const actions = [];
  if (permissions.manage && r.allowed.transfer && !r.branch) {
    // 7 Dec 2026: home visit / courier home kit registered without a branch: the first assignment (no customer e-mail).
    const target = select([['', t('hv.chooseBranch')], ...activeBranches.map((b) => [b.id, branchText(b)])], '');
    actions.push(actionForm({
      summary: t('admin.regd.assignBranch'), intro: t('admin.regd.assignIntro'), submitLabel: t('admin.regd.assignSubmit'),
      fields: [control(t('admin.regd.newBranch'), target)],
      run: async (reason) => {
        await api('POST', `/admin/registrations/${r.id}/transfer`, { branchId: target.value, reason, notifyCustomer: false });
        return refresh(t('admin.regd.assigned'));
      },
    }));
  } else if (permissions.manage && r.allowed.transfer) {
    const target = select(activeBranches.filter((b) => b.id !== r.branch.id).map((b) => [b.id, branchText(b)]), '');
    const notify = checkbox(t('admin.regd.notifyCustomer'), true);
    actions.push(actionForm({
      summary: t('admin.regd.transfer'), intro: t('admin.regd.transferIntro'), submitLabel: t('admin.regd.transferSubmit'),
      fields: [control(t('admin.regd.newBranch'), target), notify.wrap],
      run: async (reason) => {
        await api('POST', `/admin/registrations/${r.id}/transfer`, { branchId: target.value, reason, notifyCustomer: notify.box.checked });
        return refresh(t('admin.regd.transferred'));
      },
    }));
  }
  if (permissions.manage && r.allowed.correctPatient) {
    const first = input({ value: p.firstName, maxlength: 100, autocomplete: 'off' });
    const last = input({ value: p.lastName, maxlength: 100, autocomplete: 'off' });
    // Phase 9: month-only records are corrected with a month input (no day invented).
    const dob = input({ type: /^\d{4}-\d{2}$/.test(p.dateOfBirth) ? 'month' : 'date', value: p.dateOfBirth });
    const gender = select([['female', t('reg.gender.female')], ['male', t('reg.gender.male')]], p.gender);
    actions.push(actionForm({
      summary: t('admin.regd.correct'), intro: t('admin.regd.correctIntro'), submitLabel: t('admin.regd.correctSubmit'),
      fields: [h('div', { class: 'p-filter-grid' }, control(t('field.firstName'), first), control(t('field.lastName'), last), control(t('field.dateOfBirth'), dob), control(t('field.gender'), gender))],
      run: async (reason) => {
        await api('PATCH', `/admin/registrations/${r.id}/patient`, { patient: { firstName: first.value.trim(), lastName: last.value.trim(), dateOfBirth: dob.value, gender: gender.value }, reason });
        return refresh(t('admin.regd.corrected'));
      },
    }));
  }
  if (permissions.qr && r.allowed.qr) {
    const notify = checkbox(t('admin.regd.notifyCustomer'), true);
    const regenerate = checkbox(t('admin.regd.issueNew'), true);
    actions.push(actionForm({
      summary: t('admin.regd.revoke'), intro: t('admin.regd.revokeIntro'), submitLabel: t('admin.regd.revokeSubmit'), danger: true,
      fields: [regenerate.wrap, notify.wrap],
      run: async (reason) => {
        await api('POST', `/admin/registrations/${r.id}/qr/revoke`, { reason: reason.slice(0, 200), regenerate: regenerate.box.checked, notifyCustomer: notify.box.checked });
        return refresh(t('admin.regd.revoked'));
      },
    }));
    if (r.qr.status === 'active') {
      actions.push(actionForm({
        summary: t('admin.regd.resendQr'), intro: t('admin.regd.resendQrIntro'), submitLabel: t('admin.regd.resendQrSubmit'),
        run: async (reason) => {
          await api('POST', `/admin/registrations/${r.id}/qr/resend-email`, { reason });
          return t('admin.regd.resent');
        },
      }));
    }
  }
  if (permissions.manage && r.allowed.cancel) {
    actions.push(actionForm({
      summary: t('admin.regd.cancel'), intro: t('admin.regd.cancelIntro'), submitLabel: t('admin.regd.cancelSubmit'), danger: true,
      confirmText: t('admin.regd.cancelConfirm'),
      run: async (reason) => {
        await api('POST', `/admin/registrations/${r.id}/cancel`, { reason });
        return refresh(t('admin.regd.cancelled'));
      },
    }));
  }

  const a = r.accountHolder;
  mount(app, adminPage(t('admin.regd.title'), null,
    h('p', {}, h('a', { href: pageUrl('admin-registrations') }, t('admin.regd.back'))),
    h('div', { id: 'action-result', 'aria-live': 'polite' }),
    card(null,
      h('div', { class: 'p-row p-row--between' }, h('p', { class: 'p-tracking-id', dir: 'ltr' }, r.trackingId || '–'), statusBadge(r.status)),
      h('div', { class: 'p-mt-m' }, dl([
        [t('admin.col.branch'), r.branch ? `${branchText(r.branch)}${r.branch.active ? '' : ` · ${t('admin.branch.inactive')}`}` : t('admin.regd.noBranch')],
        [t('admin.col.qr'), t(`admin.qr.${r.qr.status}`)],
        [t('admin.col.registered'), when(r.createdAt)],
        r.cancelledAt ? [t('status.cancelled'), when(r.cancelledAt)] : null,
        [t('admin.regd.product'), `TRACED · ${t('staff.sampleHair')} · ${t('admin.regd.saudi')}`],
      ]))),
    actions.length ? card(t('admin.regd.actions'), actions) : null,
    identifiersCard(r.id),
    consentPackCard(r.id),
    operationsCard(r.id),
    h('div', { class: 'p-grid' },
      card(t('admin.regd.patient'), dl([
        [t('admin.col.patient'), `${p.firstName} ${p.lastName}`],
        [t('field.dateOfBirth'), p.dateOfBirth ? formatDate(p.dateOfBirth) : '–'],
        [t('admin.col.age'), ageText(p.age)],
        [t('field.gender'), genderText(p.gender)],
        [t('admin.regd.relationship'), relationshipText(p.relationship)],
      ])),
      card(t('admin.regd.accountHolder'), dl([
        [t('field.fullName'), a.fullName || r.contact.fullName],
        [t('field.email'), ltr(a.email)],
        [t('admin.regd.emailVerified'), yesNo(a.emailVerified)],
        [t('field.phone'), ltr(a.phone || r.contact.phone)],
        [t('admin.regd.accountStatus'), t(`admin.status.${a.status}`)],
        r.guardian ? [t('admin.regd.guardian'), `${r.guardian.name} (${relationshipText(r.guardian.relationship)})`] : null,
      ]), h('p', { class: 'p-mt-s' }, h('a', { href: pageUrl('admin-customer', { id: a.id }) }, t('admin.regd.openCustomer'))))),
    card(t('admin.regd.contactSnapshot'), dl([[t('field.fullName'), r.contact.fullName], [t('field.email'), ltr(r.contact.email)], [t('field.phone'), ltr(r.contact.phone)]])),
    card(t('admin.regd.collection'), r.collection.length
      ? table([t('admin.col.time'), t('m4.kitId'), t('admin.col.branch'), t('admin.regd.collectedBy'), t('admin.regd.instructions'), t('admin.regd.identity'), t('admin.col.status')],
        r.collection.map((s) => [when(s.collectedAt), s.id ? h('a', { href: pageUrl('admin-sample', { id: s.id }) }, ltr(s.kitId || t('admin.sample.noKit'))) : '–', branchText(s.branch), s.collectedBy.name ? `${s.collectedBy.name} (${s.collectedBy.email})` : s.collectedBy.email,
          `${s.instructionsVersion}${s.instructionsProvisional ? ` · ${t('admin.instr.provisional')}` : ''}`, `${t(`id.status.${s.identityVerification.status}`)} · ${t(`admin.idMethod.${s.identityVerification.method}`)}`, t(`admin.sampleStatus.${s.status}`)]))
      : h('p', { class: 'p-muted' }, t('admin.regd.notCollected')),
      r.identityVerifications.length ? h('div', { class: 'p-mt-m' }, h('h3', { class: 'p-h3' }, t('admin.regd.identityEvents')),
        table([t('admin.col.time'), t('admin.col.status'), t('admin.regd.method'), t('admin.regd.performedBy')],
          r.identityVerifications.map((v) => [when(v.at), t(`id.status.${v.status}`), t(`admin.idMethod.${v.method}`), v.performedBy || '–']))) : null),
    card(t('admin.regd.qrHistory'), table([t('admin.col.status'), t('admin.regd.issued'), t('admin.regd.revokedAt'), t('admin.col.reason'), t('admin.regd.usedAt')],
      r.qr.history.map((q) => [t(`admin.qr.${q.status}`), `${when(q.issuedAt)}${q.issuedBy ? ` · ${q.issuedBy}` : ''}`, q.revokedAt ? `${when(q.revokedAt)}${q.revokedBy ? ` · ${q.revokedBy}` : ''}` : '–', q.revokeReason || '–', when(q.usedAt)])),
      h('p', { class: 'p-small p-muted p-mt-s' }, t('admin.regd.noTokens'))),
    card(t('admin.regd.statusHistory'), table([t('admin.col.time'), t('admin.col.status'), t('admin.col.role'), t('admin.col.reason')],
      r.statusHistory.map((x) => [when(x.at), statusLabel(x.to), roleLabel(x.actorRole), historyReason(x.reason)]))),
    r.branchTransfers.length ? card(t('admin.regd.transfers'), table([t('admin.col.time'), t('admin.regd.from'), t('admin.regd.to'), t('admin.col.reason'), t('admin.regd.by')],
      r.branchTransfers.map((x) => [when(x.at), branchText(x.from), branchText(x.to), x.reason, x.actorEmail]))) : null,
    r.patientCorrections.length ? card(t('admin.regd.corrections'), table([t('admin.col.time'), t('admin.regd.fields'), t('admin.regd.previous'), t('admin.col.reason'), t('admin.regd.by')],
      r.patientCorrections.map((x) => [when(x.at), x.changedFields.map((f) => t(`admin.field.${f}`)).join(lang === 'ar' ? '، ' : ', '),
        x.previous ? Object.entries(x.previous).map(([k, v]) => `${t(`admin.prev.${k}`)}: ${v}`).join(' · ') : t('admin.regd.unreadable'), x.reason || '–', x.actorEmail || roleLabel(x.actorRole || 'customer')])),
      h('p', { class: 'p-small p-muted p-mt-s' }, t('admin.regd.correctionsNote'))) : null,
    card(t('admin.regd.consents'), table([t('admin.regd.document'), t('admin.regd.version'), t('admin.regd.acceptedAt')],
      r.consents.map((c) => [c.title, `${c.version}${c.provisional ? ` · ${t('admin.instr.provisional')}` : ''}`, when(c.acceptedAt)]))),
    card(t('admin.regd.emails'), table([t('admin.col.time'), t('admin.email.kind'), t('admin.col.status'), t('admin.email.attempts')],
      r.emails.map((e) => [when(e.createdAt), t(`admin.emailKind.${e.kind}`), t(`admin.emailStatus.${e.status}`), String(e.attempts)])))));
  focusTitle();
}

// Phase 9 Package 2A: the five linked identifiers of this order (separate, audited request).
function identifiersCard(registrationId) {
  const body = h('div', {}, h('p', { class: 'p-muted p-small' }, '…'));
  api('GET', `/admin/registrations/${encodeURIComponent(registrationId)}/identifiers`).then(({ identifiers: x }) => {
    const none = t('admin.ids.none');
    const hist = (items, key) => (items.length ? h('span', {}, items.map((i, n) => h('span', { class: i.supersededAt ? 'p-muted' : undefined },
      n ? ' · ' : '', ltr(i[key]), i.supersededAt ? ` (${t('admin.ids.superseded')})` : ''))) : none);
    mount(body, dl([
      [t('admin.ids.customerId'), x.customerId ? ltr(x.customerId) : none],
      [t('admin.ids.orderId'), x.orderId ? ltr(x.orderId) : none],
      [t('admin.ids.kit'), x.kits.length ? hist(x.kits.map((k) => ({ ...k, supersededAt: k.releasedAt })), 'kitId') : none],
      [t('admin.ids.partnerRef'), hist(x.partnerRefs, 'partnerRef')],
      [t('admin.ids.lisId'), hist(x.samples.flatMap((s) => s.lisIds), 'lisId')],
      [t('admin.ids.initials'), x.patientInitials],
    ]));
  }).catch((err) => mount(body, alertBox('error', errorMessage(err))));
  return card(t('admin.ids.title'), body);
}

// Phase 9 Milestone 2: consent pack (draft r1) and Part C questionnaire of this order (separate, audited request;
// lifestyle answers only with questionnaire.read_lifestyle).
function consentPackCard(registrationId) {
  const body = h('div', {}, h('p', { class: 'p-muted p-small' }, '…'));
  const tr = (o) => (o ? (lang === 'ar' ? o.ar : o.en) : '');
  const load = () => api('GET', `/admin/registrations/${encodeURIComponent(registrationId)}/consent-pack`).then(draw).catch((err) => mount(body, alertBox('error', errorMessage(err))));
  function draw(x) {
    if (!x.consent) { mount(body, h('p', { class: 'p-muted' }, t('admin.pack.legacy'))); return; }
    const c = x.consent;
    const q = x.content.questionnaire;
    const opt = (items, key, value) => tr(items.find((i) => i.key === key)?.options?.find((o) => o.value === value)?.text) || value;
    const sample = x.questionnaire?.sample?.answers;
    const life = x.questionnaire?.lifestyle?.answers;
    const status = h('div', { 'aria-live': 'polite' });
    let withdraw = null;
    if (x.permissions.recordWithdrawal) {
      const item = h('select', { class: 'p-input', 'aria-label': t('admin.pack.item') }, x.content.items.map((i) => h('option', { value: i.key }, `${i.key} · ${tr(i.title)}`)));
      const value = h('select', { class: 'p-input', 'aria-label': t('admin.col.status') }, h('option', { value: 'false' }, t('admin.pack.withdrawNo')), h('option', { value: 'true' }, t('admin.pack.optionalYes')));
      const channel = h('select', { class: 'p-input', 'aria-label': t('admin.pack.channel') }, h('option', { value: 'part_d_form' }, t('admin.pack.partD')), h('option', { value: 'dpo' }, t('admin.pack.dpo')));
      const reason = h('input', { class: 'p-input', maxlength: 500, 'aria-label': t('admin.col.reason'), placeholder: t('admin.col.reason') });
      const save = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('admin.pack.record'));
      save.addEventListener('click', async () => {
        setBusy(save, true);
        try {
          await api('POST', `/admin/registrations/${encodeURIComponent(registrationId)}/consent-pack/changes`, { item: item.value, value: value.value === 'true', channel: channel.value, reason: reason.value.trim() });
          load();
        } catch (err) { setBusy(save, false); mount(status, alertBox('error', errorMessage(err))); }
      });
      withdraw = h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('admin.pack.recordTitle')),
        h('div', { class: 'p-actions' }, item, value, channel, reason, save), status);
    }
    const s1 = q.section1;
    const s1text = (key) => tr(s1.items.find((i) => i.key === key).text);
    mount(body,
      alertBox('warning', null, t('admin.pack.draft', { v: `${c.packReference} ${c.packVersion}` })),
      dl([
        [t('admin.pack.signed'), `${when(c.signedAt)} · ${c.signer.name} (${t(`admin.pack.signer.${c.signer.role}`)}${c.signer.guardianRelationship ? ` · ${c.signer.guardianRelationship}` : ''})`],
        c.signer.childAgreement ? [t('admin.pack.child'), c.signer.childAgreement] : null,
        [t('admin.ids.customerId'), c.customerId ? ltr(c.customerId) : '–'],
        [t('admin.ids.orderId'), ltr(c.orderId)],
        [t('admin.pack.language'), c.locale.toUpperCase()],
        [t('admin.pack.declaration'), c.declarationItems.join(', ')],
        [t('admin.pack.evidence'), ltr(`${c.evidenceSha256.slice(0, 16)}…`)],
        [t('admin.pack.eligibility'), x.checks.canCollect ? t('admin.pack.ok') : x.checks.problems.map((p) => t(`error.${p}`)).join(' · ')],
      ]),
      table([t('admin.pack.item'), t('admin.col.status'), t('admin.pack.changed')], x.content.items.map((i) => {
        const it = c.items[i.key];
        const required = i.key.startsWith('C');
        return [`${i.key} · ${tr(i.title)}`, it.value ? (required ? t('admin.pack.inForce') : tr(x.content.yes)) : (required ? t('admin.pack.withdrawn') : tr(x.content.no)),
          it.changedAt ? `${when(it.changedAt)} · ${it.channel}` : '–'];
      })),
      h('h3', { class: 'p-h3 p-mt-m' }, tr(s1.title)),
      x.permissions.sample ? (sample ? dl([
        [s1text('postal_code'), ltr(sample.postalCode)],
        [s1text('hair_treatments_4w'), sample.hairTreatments4w.answer === 'yes'
          ? `${tr(s1.treatmentOptions.yes)} ${sample.hairTreatments4w.kinds.map((k) => tr(s1.treatmentOptions.kinds.find((o) => o.value === k)?.text)).join(lang === 'ar' ? '، ' : ', ')}`
          : tr(s1.treatmentOptions.no)],
        [s1text('hair_products_48h'), opt(s1.items, 'hair_products_48h', sample.hairProducts48h)],
      ]) : h('p', { class: 'p-muted' }, t('admin.pack.notAnswered'))) : h('p', { class: 'p-muted' }, t('admin.pack.noAccess')),
      h('h3', { class: 'p-h3 p-mt-m' }, tr(q.residence.title)),
      x.permissions.sample ? (x.residence ? dl([
        [tr(q.residence.fields.country), `${tr(x.residence.country)} (${x.residence.country.code})`],
        [tr(q.residence.fields.region), x.residence.region ? tr(x.residence.region) : '–'],
        [tr(q.residence.fields.city), x.residence.city ? tr(x.residence.city) : '–'],
        [tr(q.residence.fields.district), x.residence.district || '–'],
        [t('admin.pack.geoVersion'), ltr(x.residence.geoVersion || '–')],
      ]) : h('p', { class: 'p-muted' }, t('admin.pack.notAnswered'))) : h('p', { class: 'p-muted' }, t('admin.pack.noAccess')),
      h('h3', { class: 'p-h3 p-mt-m' }, tr(q.section2.title)),
      x.permissions.lifestyle ? (life && Object.keys(life).length
        ? dl(q.section2.items.map((i) => [`${i.key}. ${tr(i.text)}`, life[i.key] ? opt(q.section2.items, i.key, life[i.key]) : '–']))
        : h('p', { class: 'p-muted' }, t('admin.pack.notAnswered'))) : h('p', { class: 'p-muted' }, t('admin.pack.noAccess')),
      withdraw);
  }
  load();
  return card(t('admin.pack.title'), body);
}

// Phase 9 Milestone 4: complete operations record (payment, home visit, home kit, identity checks, Part D requests). Audited.
function operationsCard(registrationId) {
  const body = h('div', {}, h('p', { class: 'p-muted p-small' }, '…'));
  api('GET', `/admin/registrations/${encodeURIComponent(registrationId)}/operations`).then((x) => {
    mount(body,
      h('h3', { class: 'p-h3' }, t('pay.title')),
      dl([[t('pay.status'), t(`pay.s.${x.payment.current.status}`)], [t('pay.paidAt'), when(x.payment.current.paidAt)], [t('pay.reference'), ltr(x.payment.current.reference)]]),
      x.payment.history.length ? table([t('admin.col.time'), t('admin.col.status'), t('pay.reference'), t('admin.regd.by')], x.payment.history.map((p) => [when(p.at), t(`pay.s.${p.status}`), ltr(p.reference), p.by])) : null,
      x.homeVisit.current ? [h('h3', { class: 'p-h3 p-mt-m' }, t('hv.title')),
        dl([[t('loc.title'), homeLocationView(x.homeVisit.location)]]),
        table([t('admin.col.time'), t('admin.col.status'), t('hv.appointment'), t('hv.assign'), t('hv.note')], x.homeVisit.history.map((v) => [when(v.at), t(`hv.status.${v.status}`), when(v.appointmentAt), v.assignee || '–', v.note || '–']))] : null,
      x.homeKit ? [h('h3', { class: 'p-h3 p-mt-m' }, t('hk.title')),
        dl([[t('hk.status'), t(`hk.s.${x.homeKit.status}`)], [t('admin.ids.kit'), ltr(x.homeKit.kitId)], [t('hk.declaredAt'), when(x.homeKit.declaredCollectionAt)]]),
        h('p', { class: 'p-small p-muted' }, t('hk.declaredNote'))] : null,
      h('h3', { class: 'p-h3 p-mt-m' }, t('m4.identityTitle')),
      x.identity.length ? table([t('admin.col.time'), t('m4.subject'), t('admin.regd.method'), t('admin.col.status'), t('m4.docType'), t('admin.regd.performedBy')],
        x.identity.map((v) => [when(v.at), t(`m4.subj.${v.subject}`), v.method, t(`id.status.${v.status}`), v.documentType ? t(`m4.doc.${v.documentType}`) : '–', v.by || '–'])) : h('p', { class: 'p-muted' }, '–'),
      x.dataRightsRequests.length ? [h('h3', { class: 'p-h3 p-mt-m' }, t('dr.adminTitle')),
        table([t('dr.reference'), t('dr.requests'), t('admin.col.status')], x.dataRightsRequests.map((q) => [ltr(q.reference), q.requests.map((r) => t(`dr.req.${r}`)).join(' · '), t(`dr.s.${q.status}`)]))] : null);
  }).catch((err) => mount(body, alertBox('error', errorMessage(err))));
  return card(t('m4.opsTitle'), body);
}
