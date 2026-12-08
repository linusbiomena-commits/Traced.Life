import { api, ApiError } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { formatAge, formatDate, formatDateTime, lang, statusLabel, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { dateOfBirthProblem, formatSaudiMobile, isValidName, normaliseName, riyadhToday } from '../core/rules.js';
import { alertBox, birthMonthField, choiceGroup, errorMessage, field, focusTitle, pageHeading, setBusy, validate } from '../core/ui.js';
import { branchName, patientName, statusBadge } from './common.js';
import { consentCard, questionnaireCard, usePack } from './consent-pack.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function section(id, title, ...content) {
  return h('section', { class: 'p-card', 'aria-labelledby': id }, h('h2', { class: 'p-h2', id }, title), h('div', { class: 'p-mt-m' }, content));
}

function dl(rows) {
  return h('dl', { class: 'p-dl' }, rows.filter(Boolean).map(([k, v, attrs]) => [h('dt', {}, k), h('dd', attrs || {}, v)]));
}

export default async function render({ app, session }) {
  const params = new URLSearchParams(location.search);
  const id = params.get('id') || '';
  const created = params.get('created') === '1';
  if (created) history.replaceState(null, '', `${location.pathname}?id=${encodeURIComponent(id)}`);

  const back = h('p', { class: 'p-mt-m' }, h('a', { href: pageUrl('registrations') }, t('detail.backToList')));
  let r;
  try {
    if (!UUID_RE.test(id)) throw new ApiError(404, 'NOT_FOUND');
    r = (await api('GET', `/me/registrations/${id}`)).registration;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      mount(app, h('div', { class: 'p-medium' }, pageHeading(t('detail.title')), alertBox('error', t('detail.notFound')), back));
      return;
    }
    throw err;
  }

  // Phase 9 Milestone 2 (pilot): orders signed with the consent pack show its consent and questionnaire.
  let pack = null;
  if (r.consentPack) {
    try { pack = (await api('GET', '/me/consent-pack')).consentPack; } catch { pack = null; }
    usePack(pack);
  }

  const draw = (registration, notice) => {
    r = registration;
    mount(app, view(notice));
  };

  // ---- QR card: image, downloads, resend, replace -------------------------------------------
  function qrCard() {
    if (!r.qrCode?.available) {
      if (r.collection) {
        return section('qr-title', t('detail.qr'),
          alertBox('success', null, t('detail.collected', { date: formatDateTime(r.collection.collectedAt), branch: branchName({ ...r.collection.branch }) })),
          h('p', { class: 'p-muted p-small p-mt-s' }, t('detail.qrUsed')),
          h('p', { class: 'p-mt-s' }, t('detail.trackingId'), ': ', h('span', { class: 'p-tracking-id', dir: 'ltr' }, r.trackingId)));
      }
      return section('qr-title', t('detail.qr'), h('p', { class: 'p-muted' }, t('common.notAvailableYet')));
    }
    const status = h('div', { 'aria-live': 'polite' });
    const cacheBust = encodeURIComponent(r.qrCode.issuedAt || '');
    const img = h('img', {
      class: 'p-qr', src: `${r.qrCode.svgUrl}?v=${cacheBust}`, width: '240', height: '240',
      alt: t('detail.qrAlt', { id: r.trackingId }),
    });

    const resend = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('detail.resendEmail'));
    resend.addEventListener('click', async () => {
      setBusy(resend, true);
      try {
        await api('POST', `/me/registrations/${r.id}/resend-email`, {});
        mount(status, alertBox('success', t('detail.resent', { email: r.contact.email })));
      } catch (err) {
        mount(status, alertBox('error', errorMessage(err)));
      } finally {
        setBusy(resend, false);
      }
    });

    const emailState = r.email ? h('p', { class: `p-small p-mt-s ${r.email.status === 'failed' ? '' : 'p-muted'}` }, t(`detail.emailStatus.${r.email.status}`)) : null;

    let regen = null;
    if (r.canRegenerateQr) {
      const confirm = h('button', { type: 'button', class: 'p-btn p-btn--dark', hidden: true }, t('detail.regenerateConfirm'));
      const start = h('button', { type: 'button', class: 'p-linkbtn' }, t('detail.regenerate'));
      start.addEventListener('click', () => {
        start.hidden = true;
        confirm.hidden = false;
        confirm.focus();
      });
      confirm.addEventListener('click', async () => {
        setBusy(confirm, true);
        try {
          const res = await api('POST', `/me/registrations/${r.id}/qr/regenerate`, {});
          draw(res.registration, alertBox('success', t('detail.regenerated')));
        } catch (err) {
          setBusy(confirm, false);
          mount(status, alertBox('error', errorMessage(err)));
        }
      });
      regen = h('div', { class: 'p-review-section' },
        h('h3', { class: 'p-h3' }, t('detail.regenerateTitle')),
        h('p', { class: 'p-muted p-small p-mt-s' }, t('detail.regenerateBody')),
        h('div', { class: 'p-mt-s' }, start, confirm));
    }

    return h('section', { class: 'p-card', 'aria-labelledby': 'qr-title' },
      h('h2', { class: 'p-h2', id: 'qr-title' }, t('detail.qr')),
      h('div', { class: 'p-qr-layout p-mt-m' },
        h('div', { class: 'p-qr-frame' }, img),
        h('div', {},
          h('p', { class: 'p-muted p-small' }, t('detail.trackingId')),
          h('p', { class: 'p-tracking-id', dir: 'ltr' }, r.trackingId),
          h('p', { class: 'p-mt-s' }, t(r.collectionMethod === 'wareed_home' ? 'detail.qrHelpHome' : 'detail.qrHelp')),
          h('div', { class: 'p-actions' },
            h('a', { class: 'p-btn p-btn--dark', href: `${r.qrCode.pngUrl}?download=1`, download: '' }, t('detail.downloadPng')),
            h('a', { class: 'p-btn p-btn--ghost', href: `${r.qrCode.svgUrl}?download=1`, download: '' }, t('detail.downloadSvg'))),
          h('div', { class: 'p-actions' }, resend),
          emailState,
          status)),
      regen);
  }

  // ---- Patient details + protected correction ------------------------------------------------
  function patientCard() {
    const rel = { self: t('reg.rel.self'), child: t('reg.rel.child'), authorized_dependent: t('reg.rel.dependent') }[r.patient.relationship];
    const status = h('div', { 'aria-live': 'polite' });
    const body = h('div', {}, dl([
      [t('detail.name'), patientName(r.patient)],
      [t('reg.relationship'), rel],
      [/^\d{4}-\d{2}$/.test(r.patient.dateOfBirth) ? t('reg.dobMonth') : t('reg.dob'), formatDate(r.patient.dateOfBirth)],
      [t('detail.age'), formatAge(r.patient.age)],
      [t('reg.gender'), t(`reg.gender.${r.patient.gender}`)],
    ]));
    let tools;
    if (r.canCorrectPatient) {
      const open = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('detail.correctOpen'));
      open.addEventListener('click', () => mount(body, correctionForm(status)));
      tools = h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('detail.correctTitle')),
        h('p', { class: 'p-muted p-small p-mt-s' }, t('detail.correctLead')), h('div', { class: 'p-actions' }, open));
    } else {
      tools = h('p', { class: 'p-muted p-small p-mt-m' }, t('detail.correctLocked'));
    }
    return section('patient-title', t('detail.patient'), status, body, tools);
  }

  function correctionForm(status) {
    const summary = h('div');
    const first = field({ label: t('reg.firstName'), name: 'given-name', value: r.patient.firstName, maxlength: 100, autocomplete: 'off' });
    const last = field({ label: t('reg.lastName'), name: 'family-name', value: r.patient.lastName, maxlength: 100, autocomplete: 'off' });
    const today = riyadhToday();
    // Phase 9: a record stored with the birth month only is corrected as month + year (no day invented).
    const monthMode = /^\d{4}-\d{2}$/.test(r.patient.dateOfBirth);
    const dob = monthMode
      ? birthMonthField({ label: t('reg.dobMonth'), value: r.patient.dateOfBirth, today })
      : field({ label: t('reg.dob'), name: 'bday', type: 'date', value: r.patient.dateOfBirth, min: '1900-01-01', max: today, autocomplete: 'off' });
    const dobValue = () => (monthMode ? dob.value : dob.input.value);
    const gender = choiceGroup({ legend: t('reg.gender'), name: 'gender', value: r.patient.gender, inline: true, options: [{ value: 'female', label: t('reg.gender.female') }, { value: 'male', label: t('reg.gender.male') }] });
    const reason = field({ label: t('detail.reason'), name: 'reason', required: false, maxlength: 500 });
    const save = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('detail.correctSave'));
    const cancel = h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: () => draw(r) }, t('common.back'));
    const form = h('form', { novalidate: true }, summary, first.wrap, last.wrap, dob.wrap, h('div', { class: 'p-mt-m' }, gender.wrap), reason.wrap, h('div', { class: 'p-actions p-actions--split' }, cancel, save));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fn = normaliseName(first.input.value);
      const ln = normaliseName(last.input.value);
      const p = dobValue() ? dateOfBirthProblem(dobValue(), r.patient.relationship, today) : 'INVALID_DATE';
      const dobMsg = { INVALID_DATE: t('v.dob'), FUTURE_DATE: t('v.dobFuture'), TOO_OLD: t('v.dobOld'), CHILD_MUST_BE_UNDER_18: t('v.dobChild'), SELF_MUST_BE_ADULT: t('v.dobSelf') }[p] || null;
      const ok = validate(summary, [
        [first, isValidName(fn) ? null : t('v.name')],
        [last, isValidName(ln) ? null : t('v.name')],
        [dob, dobMsg],
        [gender, gender.value ? null : t('v.requiredChoice')],
      ]);
      if (!ok) return;
      setBusy(save, true, t('common.saving'));
      try {
        const res = await api('PATCH', `/me/registrations/${r.id}/patient`, {
          patient: { firstName: fn, lastName: ln, dateOfBirth: dobValue(), gender: gender.value },
          ...(reason.input.value.trim() ? { reason: reason.input.value.trim() } : {}),
        });
        draw(res.registration, alertBox('success', res.changed.length ? t('detail.corrected') : t('detail.noChanges')));
      } catch (err) {
        setBusy(save, false);
        mount(status, alertBox('error', errorMessage(err)));
      }
    });
    return form;
  }

  function view(notice) {
    const addr = r.branch ? (lang === 'ar' ? r.branch.addressAr : r.branch.addressEn) : null;
    // 7 Dec 2026: a home visit shows no branch (Wareed contacts the customer); a courier-returned home kit may have none.
    const branchRow = (withMap) => (r.branch
      ? [t('reg.branch'), r.branch.pilotPreview
        ? h('span', {}, h('span', { dir: 'rtl', lang: 'ar' }, r.branch.nameAr), ' · ', t('reg.dir.previewBadge'),
          withMap && r.branch.mapUrl ? [' · ', h('a', { href: r.branch.mapUrl, target: '_blank', rel: 'noopener noreferrer' }, t('reg.dir.map'))] : null)
        : h('span', {}, branchName(r.branch), r.branch.code ? [' ', h('span', { class: 'p-ltr p-muted', dir: 'ltr' }, `(${r.branch.code})`)] : null,
          withMap && r.branch.mapUrl ? [' · ', h('a', { href: r.branch.mapUrl, target: '_blank', rel: 'noopener noreferrer' }, t('branches.openMap'))] : null)]
      : r.collectionMethod === 'wareed_home' && !r.collection ? [t('orders.homeVisitNext'), t('orders.method.wareed_homeNote')] : null);
    return h('div', { class: 'p-medium' },
      pageHeading(created ? t('detail.successTitle') : t('detail.title'), created ? t('detail.successBody') : null),
      notice || null,
      h('div', { class: 'p-stack p-mt-m' },
        qrCard(),
        section('status-title', t('detail.status'),
          h('div', { class: 'p-row' }, statusBadge(r.status)),
          dl([
            [t('detail.trackingId'), r.trackingId ? h('span', { class: 'p-ltr' }, r.trackingId) : h('span', { class: 'p-muted' }, t('common.notIssuedYet'))],
            [t('detail.registeredOn'), formatDate(r.createdAt)],
            branchRow(true),
          ]),
          r.branch?.pilotPreview ? alertBox('info', null, t('reg.dir.notice')) : null,
          h('h3', { class: 'p-h3 p-mt-m' }, t('detail.history')),
          // Phase 6: simplified sample journey (dates only), falling back to status history.
          r.timeline && r.timeline.length
            ? h('ol', { class: 'p-timeline p-mt-s' }, r.timeline.map((s) => h('li', {}, t(`timeline.${s.step}`), ' · ', h('span', { class: 'p-muted p-small' }, formatDateTime(s.at)))))
            : h('ol', { class: 'p-timeline p-mt-s' }, r.statusHistory.map((s) => h('li', {}, statusLabel(s.status), ' · ', h('span', { class: 'p-muted p-small' }, formatDateTime(s.at))))),
          r.timeline?.some((s) => s.step === 'sample_issue') && !r.timeline.some((s) => s.step === 'recollection_required') ? alertBox('info', null, t('timeline.issueNote')) : null,
          r.timeline?.at(-1)?.step === 'recollection_required' ? alertBox('info', null, t('timeline.recollectNote')) : null),
        section('instructions-title', t('detail.instructions'),
          h('ol', { class: 'p-steps-list' }, [1, 2, 3].map((n) => h('li', {}, t(n === 1 && r.collectionMethod === 'wareed_home' ? 'instr.1home' : `instr.${n}`))))),
        patientCard(),
        section('contact-title', t('detail.contact'), dl([
          [t('field.fullName'), r.contact.fullName],
          [t('field.email'), r.contact.email, { class: 'p-ltr' }],
          [t('field.mobile'), formatSaudiMobile(r.contact.phone), { dir: 'ltr' }],
        ])),
        section('collection-title', t('detail.collection'), dl([
          [t('reg.product'), t('reg.productValue')],
          [t('reg.sampleType'), t('reg.sampleValue')],
          [t('reg.country'), t('reg.countryValue')],
          branchRow(false),
          addr ? ['', addr] : null,
        ]), r.branchChangedAt && !r.collection ? alertBox('info', null, t('detail.branchChanged', { date: formatDateTime(r.branchChangedAt) })) : null),
        progressCardEl,
        pack ? questionnaireCardEl : null,
        pack ? consentCardEl : null,
        r.consents.length ? section('consents-title', t('detail.consents'), h('ul', { class: 'p-list' }, r.consents.map((c) => h('li', { class: 'p-item' },
          h('div', {}, h('p', { class: 'p-item__title' }, c.title),
            h('p', { class: 'p-item__meta' }, h('span', {}, t('detail.version', { v: c.version })), h('span', {}, t('detail.acceptedOn', { date: formatDate(c.acceptedAt) })))),
          // Owner correction (1 Dec 2026): no orange warning badge for customers. The record keeps its exact version,
          // approval status, checksum and acceptance time; nothing is relabelled as approved (admins still see it).
          h('span', { class: 'p-badge p-badge--muted' }, t('reg.accepted')))))) : null),
      back);
  }

  // Built once and kept across redraws (they load and save on their own).
  const progressCardEl = progressCard(r.id);
  const questionnaireCardEl = pack ? questionnaireCard(r.id, pack, { gender: r.patient.gender, birthText: formatDate(pack.questionnaire.residence ? String(r.patient.dateOfBirth).slice(0, 7) : String(r.patient.dateOfBirth)), /* v1.0: day / month / year; r2 draft: month and year */ method: r.collectionMethod ?? null }) : null;
  const consentCardEl = pack ? await consentCard(r.id, pack) : null;
  draw(r);
  if (created) focusTitle();

  // While the registration awaits collection, refresh quietly so the page updates on its own
  // once staff confirm the collection (only when the tab is visible).
  const poll = setInterval(async () => {
    if (document.hidden || r.status !== 'awaiting_sample_collection') return;
    try {
      const fresh = (await api('GET', `/me/registrations/${r.id}`)).registration;
      if (fresh.status !== r.status) draw(fresh);
    } catch {
      /* ignore transient errors; the next tick retries */
    }
  }, 20_000);
  window.addEventListener('pagehide', () => clearInterval(poll));
  void session;
}

// Phase 9 Milestone 4: order progress (consent, questionnaires, payment, home visit / home kit, collection, shipment,
// laboratory, report availability) and the home-kit steps the customer takes. No internal custody notes or staff data.
function progressCard(regId) {
  const body = h('div', {}, h('p', { class: 'p-muted' }, t('app.loading')));
  const status = h('div', { 'aria-live': 'polite' });
  const v = (k, val) => [h('dt', {}, t(k)), h('dd', {}, val)];
  async function load() {
    try {
      const { progress: p } = await api('GET', `/me/registrations/${regId}/progress`);
      const hk = p.homeKit;
      const step = async (btn, payload) => {
        setBusy(btn, true);
        try { await api('POST', `/me/registrations/${regId}/home-kit`, payload); await load(); }
        catch (err) { setBusy(btn, false); mount(status, alertBox('error', errorMessage(err))); }
      };
      let kitActions = null;
      if (hk && ['kit_dispatched', 'kit_received_by_customer'].includes(hk.status)) {
        const recv = hk.status === 'kit_dispatched' ? h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('m4.c.kitReceived')) : null;
        recv?.addEventListener('click', () => step(recv, { action: 'received' }));
        const at = h('input', { class: 'p-input', type: 'datetime-local', 'aria-label': t('m4.c.declaredAt') });
        const id = `decl-${regId}`;
        const ok = h('input', { type: 'checkbox', id });
        const decl = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('m4.c.declare'));
        decl.addEventListener('click', () => (ok.checked && at.value ? step(decl, { action: 'declare_collection', declaredAt: new Date(at.value).toISOString(), confirm: true }) : mount(status, alertBox('error', t('m4.c.declareNeeds')))));
        kitActions = h('div', { class: 'p-review-section' }, recv ? h('div', { class: 'p-actions' }, recv) : null,
          h('h3', { class: 'p-h3' }, t('m4.c.declareTitle')), h('p', { class: 'p-small p-muted' }, t('m4.c.declareLead')),
          h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('m4.c.declaredAt'), at)),
          h('label', { class: 'p-check', for: id }, ok, h('span', {}, t('m4.c.declareConfirm'))), h('div', { class: 'p-actions' }, decl));
      } else if (hk && hk.status === 'awaiting_sample_return') {
        const courier = h('select', { class: 'p-input', 'aria-label': t('hk.courier') }, ['wareed', 'dhl', 'aramex'].map((c) => h('option', { value: c }, t(`hk.courier.${c}`))));
        const tn = h('input', { class: 'p-input', dir: 'ltr', placeholder: t('hk.tracking'), 'aria-label': t('hk.tracking') });
        const save = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('m4.c.saveReturn'));
        save.addEventListener('click', () => step(save, { action: 'return', courier: courier.value, ...(tn.value.trim() ? { trackingNumber: tn.value.trim() } : {}) }));
        kitActions = h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('m4.c.returnTitle')), h('div', { class: 'p-actions' }, courier, tn, save));
      }
      mount(body, h('dl', { class: 'p-dl' },
        v('orders.method', t(`orders.method.${p.collectionMethod}`) + (p.homeKitHandover ? ` · ${t(`orders.handover.${p.homeKitHandover}`)}` : '')),
        v('m4.c.consent', t(`m4.ind.${p.consent === 'complete' ? 'completed' : p.consent}`)),
        v('m4.requiredQ', t(`m4.ind.${p.requiredQuestionnaire}`)),
        v('m4.optionalQ', p.optionalQuestionnaire === 'skipped' ? t('m4.skippedOk') : t(`m4.ind.${p.optionalQuestionnaire}`)),
        v('pay.status', t(`pay.s.${p.payment}`)),
        p.homeVisit ? v('hv.title', `${t(`hv.status.${p.homeVisit.status}`)}${p.homeVisit.appointmentAt ? ` · ${formatDateTime(p.homeVisit.appointmentAt)}` : ''}`) : null,
        hk ? v('hk.title', t(`hk.s.${hk.status}`)) : null,
        hk?.kitId ? v('m4.kitId', h('span', { class: 'p-ltr' }, hk.kitId)) : null,
        hk?.outbound ? v('hk.outbound', `${t(`hk.courier.${hk.outbound.courier}`)} · ${hk.outbound.trackingNumber}`) : null,
        hk?.return ? v('hk.return', `${t(`hk.courier.${hk.return.courier}`)}${hk.return.trackingNumber ? ` · ${hk.return.trackingNumber}` : ''}`) : null,
        v('m4.c.collection', p.collection ? `${formatDateTime(p.collection.at)}${p.collection.mode === 'customer_declared' ? ` · ${t('m4.c.declaredMode')}` : ''}` : t('m4.c.notYet')),
        p.preparation || p.collection ? v('m4.c.preparation', p.preparation ? formatDateTime(p.preparation.receivedAt) : t('m4.c.notYet')) : null,
        v('m4.c.shipment', p.shipment ? formatDateTime(p.shipment.dispatchedAt) : t('m4.c.notYet')),
        v('m4.c.lab', p.laboratory ? `${t(`admin.sampleStatus.${p.laboratory.status}`)} · ${formatDateTime(p.laboratory.receivedAt)}` : t('m4.c.notYet')),
        // Milestone 5: report stage; "available" only after an authorised release.
        p.report ? v('m4.c.report', h('span', {}, t(`rep.stage.${p.report}`), p.report === 'released' ? [' · ', h('a', { href: pageUrl('reports') }, t('rep.title'))] : null))
          : v('m4.c.report', p.reportAvailable ? t('m4.c.reportYes') : t('m4.c.reportNo'))), kitActions,
        h('p', { class: 'p-small p-mt-s' }, h('a', { href: pageUrl('data-rights', { order: regId }) }, t('m4.c.partD'))));
    } catch (err) { mount(body, alertBox('error', errorMessage(err))); }
  }
  load();
  return h('section', { class: 'p-card', 'aria-labelledby': `progress-${regId}` }, h('h2', { class: 'p-h2', id: `progress-${regId}` }, t('m4.c.progress')), status, body);
}
