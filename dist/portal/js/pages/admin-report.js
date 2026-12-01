import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatAge, t } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { reportButtons } from '../core/report-file.js';
import { alertBox, errorMessage, loading, setBusy } from '../core/ui.js';
import { adminPage, card, checkbox, control, dl, genderText, idOrPending, input, ltr, select, textarea, when, yesNo } from './admin-common.js';

// Phase 9 Milestone 5: one laboratory report version through QA review, physician review, local personalisation and
// authorised release. The server decides every step; this page only offers the actions the account may take.
const CORRECTIONS = ['wrong_association', 'file_unreadable', 'missing_information', 'laboratory_flags', 'personalisation_error', 'other'];
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

export default async function render({ app, session }) {
  const id = new URLSearchParams(location.search).get('id');
  const perms = session?.permissions ?? [];
  const has = (p) => perms.includes(p);
  const host = h('div', {}, loading());
  const note = h('div', { 'aria-live': 'polite' });
  mount(app, adminPage(t('rr.recordTitle'), t('rr.recordLead'), h('p', {}, h('a', { href: pageUrl('admin-report-review') }, t('rr.back'))), note, host));
  if (!id) return mount(host, alertBox('error', t('error.NOT_FOUND')));
  const onError = (err) => mount(note, alertBox('error', errorMessage(err)));

  /** A small form with a submit button; `run` returns the success message. */
  const form = (title, fields, submitLabel, run, { danger = false } = {}) => {
    const status = h('div', { 'aria-live': 'polite' });
    const submit = h('button', { type: 'submit', class: `p-btn ${danger ? 'p-btn--ghost' : 'p-btn--dark'}` }, submitLabel);
    const f = h('form', { class: 'p-stack', novalidate: true }, title ? h('h3', { class: 'p-h3' }, title) : null, fields, status, h('div', { class: 'p-actions' }, submit));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      mount(status);
      setBusy(submit, true);
      try {
        const msg = await run(status);
        if (msg === false) { setBusy(submit, false); return; }
        mount(note, alertBox('success', msg));
        await load();
      } catch (err) {
        setBusy(submit, false);
        const problems = err?.details?.problems ? ` ${err.details.problems.map((p) => t(`rr.problem.${p}`)).join(' · ')}` : '';
        mount(status, alertBox('error', errorMessage(err) + problems));
      }
    });
    return f;
  };
  const notesField = () => textarea({ rows: 2, maxlength: 2000 });

  function correctionForm() {
    const reason = select(CORRECTIONS.map((c) => [c, t(`rr.reason.${c}`)]), CORRECTIONS[0]);
    const notes = notesField();
    return h('details', { class: 'p-details' }, h('summary', {}, t('rr.correction')),
      form(null, [control(t('rr.reasonCode'), reason), control(t('rr.notes'), notes, t('rr.notesHint'))], t('rr.sendCorrection'),
        async () => { await api('POST', `/admin/report-review/${id}/correction`, { reasonCode: reason.value, notes: notes.value.trim() || undefined }); return t('rr.done.correction'); }, { danger: true }));
  }

  function personaliseForm() {
    const template = select([['LBM-TRC-RPT-COV v1.0', 'LBM-TRC-RPT-COV v1.0']], 'LBM-TRC-RPT-COV v1.0');
    const boxes = ['patientNameVerified', 'identifiersVerified', 'arabicSummaryHumanReviewed', 'approvedTemplateUsed'].map((k) => ({ k, ...checkbox(t(`rr.confirm.${k}`)) }));
    const file = h('input', { class: 'p-input', type: 'file', accept: 'application/pdf,.pdf', id: nextId('pf') });
    const progress = h('progress', { max: 100, value: 0, hidden: true, class: 'p-progress' });
    return form(t('rr.personaliseTitle'), [h('p', { class: 'p-small p-muted' }, t('rr.personaliseLead')), control(t('rr.template'), template), h('div', { class: 'p-stack' }, boxes.map((b) => b.wrap)),
      control(t('report.file'), file), progress], t('rr.uploadFinal'), async (status) => {
      const f = file.files?.[0];
      if (!f || boxes.some((b) => !b.box.checked)) { mount(status, alertBox('error', t('rr.personaliseNeeds'))); return false; }
      if (!/\.pdf$/i.test(f.name)) { mount(status, alertBox('error', t('error.REPORT_NOT_PDF'))); return false; }
      progress.hidden = false;
      const sha256 = hex(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));
      const start = await api('POST', `/admin/report-review/${id}/personalised`, {
        fileName: f.name.slice(0, 200), sizeBytes: f.size, sha256, coverTemplate: template.value, confirmations: Object.fromEntries(boxes.map((b) => [b.k, b.box.checked])) });
      for (let i = 0; i < start.chunkCount; i++) {
        await api('POST', `/admin/report-review/uploads/${start.uploadId}/chunks`, { index: i, data: await toBase64(f.slice(i * start.chunkBytes, (i + 1) * start.chunkBytes)) });
        progress.value = Math.round(((i + 1) / (start.chunkCount + 1)) * 100);
      }
      const done = await api('POST', `/admin/report-review/uploads/${start.uploadId}/complete`, {});
      progress.value = 100;
      return t('rr.done.personalised', { version: done.personalised.version });
    });
  }

  async function load() {
    let r;
    try {
      ({ review: r } = await api('GET', `/admin/report-review/${id}`));
    } catch (err) {
      return mount(host, alertBox('error', errorMessage(err)));
    }
    const lr = r.laboratoryReport;
    const actions = [];
    const s = r.state;
    if (r.current && has('report.review') && ['awaiting_qa', 'correction_required'].includes(s)) {
      const b = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, s === 'awaiting_qa' ? t('rr.start') : t('rr.reopen'));
      b.addEventListener('click', async () => {
        setBusy(b, true);
        try { await api('POST', `/admin/report-review/${id}/start`, {}); mount(note, alertBox('success', t('rr.done.started'))); await load(); } catch (err) { setBusy(b, false); onError(err); }
      });
      actions.push(h('div', { class: 'p-actions' }, b));
    }
    if (s === 'under_review' && has('report.review')) {
      const kit = input({ dir: 'ltr', autocomplete: 'off', maxlength: 60 });
      const assoc = checkbox(t('rr.associationVerified'));
      const privacy = lr.status === 'pending_review' ? checkbox(t('rr.privacyCleared')) : null;
      const notes = notesField();
      actions.push(form(t('rr.qaTitle'), [control(t('rr.confirmKit'), kit, t('rr.confirmKitHint')), assoc.wrap, privacy?.wrap, control(t('rr.notes'), notes, t('rr.notesHint'))], t('rr.approve'), async () => {
        const res = await api('POST', `/admin/report-review/${id}/approve`, { confirmKitId: kit.value.trim(), associationVerified: assoc.box.checked, ...(privacy ? { privacyReviewCleared: privacy.box.checked } : {}), notes: notes.value.trim() || undefined });
        return t('rr.done.approved', { state: t(`rr.state.${res.state}`) });
      }));
    }
    if (s === 'awaiting_physician' && has('report.physician_review')) {
      const confirm = checkbox(t('rr.physicianConfirm'));
      const needsDecision = r.routing.consultationOffer === null && !r.routing.reasons.includes('under_18');
      const offer = needsDecision ? select([['', t('rr.choose')], ['yes', t('admin.yes')], ['no', t('admin.no')]], '') : null;
      const notes = notesField();
      actions.push(form(t('rr.physicianTitle'), [h('p', { class: 'p-small p-muted' }, t('rr.physicianLead')), offer ? control(t('rr.consultDecision'), offer, t('rr.consultDecisionHint')) : null, confirm.wrap, control(t('rr.notes'), notes, t('rr.notesHint'))],
        t('rr.physicianApprove'), async (status) => {
          if (offer && !offer.value) { mount(status, alertBox('error', t('rr.consultDecisionHint'))); return false; }
          await api('POST', `/admin/report-review/${id}/physician-approve`, { reviewConfirmed: confirm.box.checked, ...(offer ? { consultationOffer: offer.value === 'yes' } : {}), notes: notes.value.trim() || undefined });
          return t('rr.done.physician');
        }));
    }
    if (['awaiting_personalisation', 'ready_for_release'].includes(s) && has('report.personalise')) actions.push(personaliseForm());
    if (s === 'ready_for_release' && has('report.release')) {
      const code = input({ inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, dir: 'ltr' });
      actions.push(form(t('rr.releaseTitle'), [h('p', { class: 'p-small p-muted' }, t('rr.releaseLead')), control(t('admin.export.code'), code)], t('rr.release'), async () => {
        await api('POST', `/admin/report-review/${id}/release`, { code: code.value.trim() });
        return t('rr.done.released');
      }));
    }
    const canCorrect = (has('report.review') && ['under_review', 'awaiting_personalisation', 'ready_for_release', 'awaiting_physician'].includes(s)) || (has('report.physician_review') && s === 'awaiting_physician');
    if (r.current && canCorrect) actions.push(correctionForm());
    if (r.review && !['revoked', 'replaced'].includes(s) && (has('report.release') || has('report.correct'))) {
      const reason = textarea({ rows: 2, maxlength: 500 });
      const code = input({ inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, dir: 'ltr' });
      actions.push(h('details', { class: 'p-details' }, h('summary', {}, t('rr.revoke')),
        form(null, [h('p', { class: 'p-small p-muted' }, t('rr.revokeLead')), control(t('report.revokeReason'), reason), control(t('admin.export.code'), code)], t('rr.revoke'), async () => {
          await api('POST', `/admin/report-review/${id}/revoke`, { reason: reason.value.trim(), code: code.value.trim() });
          return t('rr.done.revoked');
        }, { danger: true })));
    }

    const canRead = has('report.read_content');
    const age = r.patient.ageAtReportDate;
    mount(host, h('div', { class: 'p-stack' },
      h('p', {}, h('span', { class: 'p-badge' }, t(`rr.state.${s}`)), r.current ? null : h('span', { class: 'p-badge p-badge--muted' }, ` ${t('rr.notCurrent')}`)),
      r.kitAssociationValid === false ? alertBox('warning', t('rr.kitAssociationInvalidTitle'), t('rr.kitAssociationInvalidBody')) : null,
      h('div', { class: 'p-grid' },
        // D10 (final): exactly the five business identifiers.
        card(t('rr.identifiers'), dl([
          [t('rr.col.kit'), idOrPending(r.identifiers.kitId)], [t('rr.customerId'), idOrPending(r.identifiers.customerId)], [t('rr.col.order'), idOrPending(r.identifiers.orderId)],
          [t('rr.partnerRef'), idOrPending(r.identifiers.partnerRef)], [t('rr.lisId'), idOrPending(r.identifiers.lisId)],
        ])),
        card(t('rr.patient'), dl([
          [t('rr.patientName'), `${r.patient.firstName} ${r.patient.lastName}`], [t('rr.birth'), ltr(r.patient.dateOfBirth)],
          [t('rr.ageAtReport'), age ? formatAge({ years: age.years, months: 0, ...(age.approximate ? { approximate: true } : {}) }) : '–'], [t('rr.gender'), genderText(r.patient.gender)],
          [t('rr.relationship'), t(`admin.relationship.${r.patient.relationship}`)], [t('rr.processing'), r.order.processingPermitted ? t('rr.permitted') : t('rr.notPermitted')],
        ]))),
      card(t('rr.labReport'), dl([
        [t('report.version'), String(lr.version)], [t('admin.col.status'), t(`report.status.${lr.status}`)], [t('report.scan'), t(`report.scan.${lr.scanStatus}`)],
        [t('report.privacy'), t(`report.privacy.${lr.privacyStatus}`)], [t('report.labTestId'), ltr(lr.labTestId)], [t('report.reportDate'), lr.reportDate],
        [t('rr.flagPhysician'), lr.flags.physicianReviewRequired === null ? t('rr.notStated') : yesNo(lr.flags.physicianReviewRequired)],
        [t('rr.flagToxic'), lr.flags.toxicHigh === null ? t('rr.notStated') : yesNo(lr.flags.toxicHigh)],
      ]), canRead && lr.openable ? reportButtons({ h, t, path: `/admin/report-review/${id}/files/laboratory`, canDownload: false, onError }) : h('p', { class: 'p-small p-muted' }, lr.openable ? t('rr.noContentAccess') : t('rr.notOpenable'))),
      card(t('rr.routing'), dl([
        [t('rr.physicianRequired'), r.routing.physicianRequired ? t('admin.yes') : t('admin.no')],
        [t('rr.reasons'), r.routing.reasons.length ? r.routing.reasons.map((x) => t(`rr.why.${x}`)).join(' · ') : '–'],
        [t('rr.consultation'), r.routing.consultationOffer === null ? (r.routing.reasons.includes('under_18') ? t('rr.consultMinor') : t('rr.physicianDecides')) : yesNo(r.routing.consultationOffer)],
      ]), h('p', { class: 'p-small p-muted' }, r.routing.decided ? t('rr.routingDecided') : t('rr.routingPreview'))),
      actions.length ? card(t('rr.actions'), h('div', { class: 'p-stack' }, actions)) : null,
      r.personalised.length ? card(t('rr.personalisedVersions'), h('ul', { class: 'p-list' }, r.personalised.map((p) => h('li', { class: 'p-stack' },
        h('span', {}, `v${p.version} · ${t(`rr.pstatus.${p.status}`)} · ${when(p.uploadedAt)} · ${p.coverTemplate}`, r.review?.releasedId === p.id ? h('strong', {}, ` · ${t('rr.state.released')}`) : null),
        canRead ? reportButtons({ h, t, path: `/admin/report-review/${id}/files/personalised/${p.id}`, canDownload: false, onError }) : null)))) : null,
      card(t('rr.history'), r.history.length ? h('ol', { class: 'p-list' }, r.history.map((e) => h('li', {},
        h('strong', {}, t(`rr.action.${e.action}`)), ` · ${when(e.at)} · `, ltr(e.actor),
        e.reasonCode ? ` · ${t(`rr.reason.${e.reasonCode}`)}` : '', e.notes ? h('p', { class: 'p-small p-muted' }, e.notes) : null))) : h('p', { class: 'p-muted' }, t('rr.noHistory')))));
  }
  await load();
}
