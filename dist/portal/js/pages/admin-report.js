import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatAge, t } from '../core/i18n.js';
import { stepUp } from '../core/step-up.js';
import { pageUrl } from '../core/paths.js';
import { reportButtons } from '../core/report-file.js';
import { alertBox, errorMessage, loading, setBusy } from '../core/ui.js';
import { adminPage, card, checkbox, control, dl, genderText, idOrPending, input, ltr, select, textarea, when, yesNo } from './admin-common.js';

// Phase 9 Milestone 5: one laboratory report version through QA review, physician review, local personalisation and
// authorised release. The server decides every step; this page only offers the actions the account may take.
const CORRECTIONS = ['wrong_association', 'file_unreadable', 'missing_information', 'laboratory_flags', 'personalisation_error', 'other'];
const REFERRAL_REASONS = ['clinical_assessment', 'laboratory_flag_query', 'further_investigation_follow_up', 'other'];
const DECISIONS = ['approved', 'further_investigation', 'corrections_required', 'not_approved'];
const ACTIVE = ['under_review', 'correction_required', 'awaiting_physician', 'physician_returned', 'awaiting_personalisation', 'ready_for_release'];
const staffCache = {};
function staff(kind) {
  if (!staffCache[kind]) staffCache[kind] = api('GET', `/admin/report-review/staff/${kind}`).then((r) => r.items).catch(() => []);
  return staffCache[kind];
}
const staffLabel = (p) => (p.name ? `${p.name} (${p.email})` : p.email);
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
    const submit = h('button', { type: 'submit', class: `p-btn ${danger ? 'p-btn--danger' : 'p-btn--dark'}` }, submitLabel);
    const f = h('form', { class: 'p-stack', novalidate: true }, title ? h('h3', { class: 'p-h3' }, title) : null, fields, status, h('div', { class: 'p-actions' }, submit));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      mount(status);
      mount(note); // Audit UI-14: no stale message next to a new result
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
    return h('details', { class: 'p-details' }, h('summary', {}, t('rr.returnToLab')),
      form(null, [control(t('rr.reasonCode'), reason), control(t('rr.notes'), notes, t('rr.notesHint'))], t('rr.sendCorrection'),
        async () => { await api('POST', `/admin/report-review/${id}/correction`, { reasonCode: reason.value, notes: notes.value.trim() || undefined }); return t('rr.done.correction'); }, { danger: true }));
  }

  /** Physician choice (active physicians only), reason and remarks. */
  async function referralFields() {
    const people = await staff('physicians');
    const physician = select([['', t('rr.anyPhysician')], ...people.map((p) => [p.id, staffLabel(p)])], '');
    const reason = select(REFERRAL_REASONS.map((c) => [c, t(`rr.referral.${c}`)]), REFERRAL_REASONS[0]);
    const remarks = notesField();
    return {
      fields: [control(t('rr.referPhysician'), physician, people.length ? t('rr.referPhysicianHint') : t('rr.noPhysicians')), control(t('rr.referReason'), reason), control(t('rr.referRemarks'), remarks, t('rr.notesHint'))],
      value: () => ({ ...(physician.value ? { physicianId: physician.value } : {}), reasonCode: reason.value, notes: remarks.value.trim() || undefined }),
      check: (status) => {
        if (reason.value === 'other' && !remarks.value.trim()) { mount(status, alertBox('error', t('error.NOTES_REQUIRED'))); return false; }
        return true;
      },
    };
  }

  async function referForm() {
    const rf = await referralFields();
    return h('details', { class: 'p-details' }, h('summary', {}, t('rr.referToPhysician')),
      form(null, [h('p', { class: 'p-small p-muted' }, t('rr.referLead')), ...rf.fields], t('rr.referSubmit'), async (status) => {
        if (!rf.check(status)) return false;
        await api('POST', `/admin/report-review/${id}/refer`, rf.value());
        return t('rr.done.referred');
      }));
  }

  async function reassignForm(r) {
    const people = (await staff('reviewers')).filter((p) => p.id !== r.review?.ownerId);
    const who = select([['', t('rr.choose')], ...people.map((p) => [p.id, staffLabel(p)])], '');
    const reason = textarea({ rows: 2, maxlength: 500 });
    return h('details', { class: 'p-details' }, h('summary', {}, t('rr.reassign')),
      form(null, [h('p', { class: 'p-small p-muted' }, t('rr.reassignLead')), control(t('rr.reassignTo'), who), control(t('rr.reassignReason'), reason)], t('rr.reassignSubmit'), async (status) => {
        if (!who.value || reason.value.trim().length < 5) { mount(status, alertBox('error', t('rr.reassignNeeds'))); return false; }
        await api('POST', `/admin/report-review/${id}/reassign`, { reviewerId: who.value, reason: reason.value.trim() });
        return t('rr.done.reassigned');
      }, { danger: true }));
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
      const refer = checkbox(t('rr.qaRefer'));
      const rf = await referralFields();
      const referBox = h('div', { class: 'p-stack', hidden: true }, rf.fields);
      refer.box.addEventListener('change', () => { referBox.hidden = !refer.box.checked; });
      actions.push(form(t('rr.qaTitle'), [control(t('rr.confirmKit'), kit, t('rr.confirmKitHint')), assoc.wrap, privacy?.wrap, control(t('rr.notes'), notes, t('rr.notesHint')),
        r.routing.physicianRequired ? alertBox('info', null, t('rr.ruleRefers')) : null, refer.wrap, referBox], t('rr.approve'), async (status) => {
        if (refer.box.checked && !rf.check(status)) return false;
        const res = await api('POST', `/admin/report-review/${id}/approve`, { confirmKitId: kit.value.trim(), associationVerified: assoc.box.checked, ...(privacy ? { privacyReviewCleared: privacy.box.checked } : {}),
          notes: notes.value.trim() || undefined, ...(refer.box.checked ? { referral: rf.value() } : {}) });
        return t('rr.done.approved', { state: t(`rr.state.${res.state}`) });
      }));
    }
    if (s === 'awaiting_physician' && has('report.physician_review')) {
      const confirm = checkbox(t('rr.physicianConfirm'));
      const needsDecision = r.routing.consultationOffer === null && !r.routing.reasons.includes('under_18');
      const offer = needsDecision ? select([['', t('rr.choose')], ['yes', t('admin.yes')], ['no', t('admin.no')]], '') : null;
      const notes = notesField();
      const decision = select([['', t('rr.choose')], ...DECISIONS.map((d) => [d, t(`rr.decision.${d}`)])], '');
      const referral = r.review?.referralReason ? h('p', { class: 'p-small' }, h('strong', {}, t('rr.referReason')), ' ', t(`rr.referral.${r.review.referralReason}`)) : null;
      actions.push(form(t('rr.physicianTitle'), [h('p', { class: 'p-small p-muted' }, t('rr.physicianLead')), referral, control(t('rr.decisionLabel'), decision, t('rr.decisionHint')),
        offer ? control(t('rr.consultDecision'), offer, t('rr.consultDecisionHint')) : null, confirm.wrap, control(t('rr.clinicalNotes'), notes, t('rr.clinicalNotesHint'))],
        t('rr.physicianSubmit'), async (status) => {
          if (!decision.value) { mount(status, alertBox('error', t('rr.decisionHint'))); return false; }
          if (offer && decision.value === 'approved' && !offer.value) { mount(status, alertBox('error', t('rr.consultDecisionHint'))); return false; }
          if (decision.value !== 'approved' && !notes.value.trim()) { mount(status, alertBox('error', t('error.NOTES_REQUIRED'))); return false; }
          await api('POST', `/admin/report-review/${id}/physician-decision`, { decision: decision.value, reviewConfirmed: confirm.box.checked,
            ...(offer && offer.value ? { consultationOffer: offer.value === 'yes' } : {}), notes: notes.value.trim() || undefined });
          return t('rr.done.physician');
        }));
    }
    // LinusBio MENA decision after the physician's return: accept an approval; any other decision blocks release.
    if (s === 'physician_returned' && has('report.review')) {
      const dec = r.review?.physicianDecision;
      const last = [...r.history].reverse().find((e) => e.action === 'physician_decision');
      const summary = h('div', { class: 'p-stack' },
        dl([[t('rr.col.physicianDecision'), dec ? t(`rr.decision.${dec}`) : '–'], [t('rr.physicianBy'), r.review?.physicianBy ? ltr(r.review.physicianBy) : '–'], [t('rr.returnedAt'), when(r.review?.physicianReturnedAt)]]),
        last?.notes ? h('p', { class: 'p-small' }, h('strong', {}, t('rr.clinicalNotes')), ' ', last.notes) : null);
      if (dec === 'approved') {
        actions.push(form(t('rr.menaDecisionTitle'), [summary, h('p', { class: 'p-small p-muted' }, t('rr.acceptLead'))], t('rr.acceptPhysician'), async () => {
          const res = await api('POST', `/admin/report-review/${id}/physician-accept`, {});
          return t('rr.done.accepted', { state: t(`rr.state.${res.state}`) });
        }));
      } else {
        actions.push(h('div', { class: 'p-stack' }, h('h3', { class: 'p-h3' }, t('rr.menaDecisionTitle')), summary, alertBox('warning', t('rr.blockedTitle'), t('rr.blockedBody'))));
      }
    }
    if (r.current && ['awaiting_personalisation', 'ready_for_release', 'physician_returned'].includes(s) && has('report.review')) actions.push(await referForm());
    if (['awaiting_personalisation', 'ready_for_release'].includes(s) && has('report.personalise')) actions.push(personaliseForm());
    if (s === 'ready_for_release' && has('report.release')) {
      const su = stepUp(session, 'report.release');
      const pol = r.releasePolicy ?? {};
      const problems = pol.problems ?? [];
      const current = r.personalised.find((p) => p.status === 'current');
      const checked = checkbox(t('rr.releaseChecked'));
      const summary = card(t('rr.releaseSummary'), dl([
        [t('rr.col.order'), idOrPending(r.identifiers.orderId)], [t('rr.col.kit'), idOrPending(r.identifiers.kitId)],
        [t('rr.patientName'), `${r.patient.firstName} ${r.patient.lastName}`], [t('report.version'), String(lr.version)],
        [t('rr.finalVersion'), current ? `v${current.version} · ${current.coverTemplate}` : '–'],
        [t('rr.col.physicianDecision'), r.review?.physicianDecision ? t(`rr.decision.${r.review.physicianDecision}`) : t('rr.notRequired')],
        [t('rr.consultation'), r.routing.consultationOffer === null ? '–' : yesNo(r.routing.consultationOffer)],
        [t('rr.policy'), pol.singleReviewerEligible ? t('rr.policy.synthetic_single_reviewer') : t('rr.policy.two_person')],
      ]));
      actions.push(form(t('rr.releaseTitle'), [h('p', { class: 'p-small p-muted' }, t('rr.releaseLead')), summary,
        problems.length ? alertBox('warning', t('rr.releaseProblems'), problems.map((p) => t(`rr.problem.${p}`)).join(' · ')) : null,
        checked.wrap, control(su.label, su.input, su.hint)], t('rr.release'), async (status) => {
        if (!checked.box.checked) { mount(status, alertBox('error', t('admin.confirmRequired'))); return false; }
        const res = await api('POST', `/admin/report-review/${id}/release`, await su.body());
        return t(res.releasePolicy === 'synthetic_single_reviewer' ? 'rr.done.releasedSingle' : 'rr.done.released');
      }));
    }
    // Only LinusBio MENA returns a report to the laboratory; a physician records "corrections required" as a decision.
    if (r.current && has('report.review') && ['under_review', 'physician_returned', 'awaiting_personalisation', 'ready_for_release'].includes(s)) actions.push(correctionForm());
    // Controlled reassignment (the server allows it for the responsible reviewer, or when that reviewer is no longer active).
    if (r.current && has('report.review') && r.review && ACTIVE.includes(s)) actions.push(await reassignForm(r));
    if (r.review && !['revoked', 'replaced'].includes(s) && (has('report.release') || has('report.correct'))) {
      const reason = textarea({ rows: 2, maxlength: 500 });
      const su = stepUp(session, 'report.review_revoke');
      actions.push(h('details', { class: 'p-details' }, h('summary', {}, t('rr.revoke')),
        form(null, [h('p', { class: 'p-small p-muted' }, t('rr.revokeLead')), control(t('report.revokeReason'), reason), control(su.label, su.input, su.hint)], t('rr.revoke'), async () => {
          await api('POST', `/admin/report-review/${id}/revoke`, { reason: reason.value.trim(), ...(await su.body()) });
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
      r.review ? card(t('rr.workflow'), dl([
        [t('rr.col.owner'), r.review.owner ? ltr(r.review.owner) : '–'], [t('rr.qaBy'), r.review.qaBy ? ltr(r.review.qaBy) : '–'],
        [t('rr.col.assignedPhysician'), r.review.assignedPhysician ? ltr(r.review.assignedPhysician) : (r.routing.physicianRequired ? t('rr.anyPhysician') : '–')],
        [t('rr.referReason'), r.review.referralReason ? t(`rr.referral.${r.review.referralReason}`) : '–'],
        [t('rr.col.physicianDecision'), r.review.physicianDecision ? t(`rr.decision.${r.review.physicianDecision}`) : '–'],
        [t('rr.acceptedBy'), r.review.physicianAcceptedBy ? ltr(r.review.physicianAcceptedBy) : '–'],
        [t('rr.policy'), r.review.releasePolicy ? t(`rr.policy.${r.review.releasePolicy}`) : '–'],
      ])) : null,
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
