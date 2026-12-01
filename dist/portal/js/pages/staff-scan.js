import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatAge, formatDateTime, t, statusLabel } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { extractCustomerToken, isTrackingIdOnly, QrScanner, ScannerError } from '../core/scanner.js';
import { alertBox, errorMessage, focusTitle, pageHeading, setBusy } from '../core/ui.js';
import { branchLabel, branchPicker, genderLabel, loadStaff } from './staff-common.js';

// Scan → validate → verify identity → checklist → confirm. Staff only ever receive the patient's
// age and gender plus operational data (the API enforces this). Raw QR content is never logged,
// displayed or stored; it is sent once to the validation API.
export default async function render({ app }) {
  const staff = await loadStaff();
  if (!staff.branch) {
    mount(app, h('div', { class: 'p-medium' }, pageHeading(t('scan.title')), h('div', { class: 'p-card' }, alertBox('info', null, t('staff.noBranch')))));
    return;
  }

  const stage = h('div', { class: 'p-stack p-mt-m' });
  const video = h('video', { class: 'p-scanner__video', playsinline: true, muted: true, 'aria-label': t('scan.videoLabel') });
  let busy = false; // a scan is being checked: ignore further detections (no duplicate requests)
  const scanner = new QrScanner(video, (text) => handleScanned(text));

  // Release the camera whenever the page is left or hidden.
  const release = () => scanner.stop();
  window.addEventListener('pagehide', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });

  // ---- Idle / scanning ----------------------------------------------------------------------
  function scanStage(message) {
    busy = false;
    const status = h('div', { 'aria-live': 'polite' }, message || null);
    const start = h('button', { type: 'button', class: 'p-btn p-btn--dark p-btn--lg' }, t('scan.start'));
    const stop = h('button', { type: 'button', class: 'p-btn p-btn--ghost', hidden: true }, t('scan.stop'));
    const camId = nextId('camera');
    const camSelect = h('select', { class: 'p-select', id: camId });
    const camField = h('div', { class: 'p-field', hidden: true }, h('label', { class: 'p-label', for: camId }, t('scan.camera')), camSelect);
    const frame = h('div', { class: 'p-scanner', hidden: true }, video, h('div', { class: 'p-scanner__guide', 'aria-hidden': 'true' }));
    const hint = h('p', { class: 'p-muted p-small', hidden: true }, t('scan.scanning'));

    const begin = async (deviceId) => {
      setBusy(start, true);
      mount(status);
      try {
        await scanner.start(deviceId);
        frame.hidden = false;
        hint.hidden = false;
        start.hidden = true;
        stop.hidden = false;
        const cams = await scanner.cameras();
        if (cams.length > 1) {
          mount(camSelect, cams.map((c, i) => h('option', { value: c.deviceId, selected: c.deviceId === scanner.activeDeviceId || undefined }, c.label || `${t('scan.camera')} ${i + 1}`)));
          camField.hidden = false;
        }
      } catch (err) {
        const kind = err instanceof ScannerError ? err.kind : 'camera';
        mount(status, alertBox('error', t(`scan.err.${kind}`)));
      } finally {
        setBusy(start, false);
      }
    };
    start.addEventListener('click', () => begin());
    stop.addEventListener('click', () => {
      scanner.stop();
      scanStage();
    });
    camSelect.addEventListener('change', () => begin(camSelect.value));

    // Manual entry / USB keyboard-wedge scanners (they type the code and press Enter).
    const manualId = nextId('manual');
    const manual = h('input', { class: 'p-input p-ltr', id: manualId, type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', maxlength: 300, 'aria-describedby': `${manualId}-hint` });
    const manualForm = h('form', { novalidate: true, class: 'p-mt-s' },
      h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: manualId }, t('scan.manualLabel')), h('p', { class: 'p-hint', id: `${manualId}-hint` }, t('scan.manualHint')), manual),
      h('div', { class: 'p-actions' }, h('button', { type: 'submit', class: 'p-btn p-btn--ghost' }, t('scan.manualSubmit'))));
    manualForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = manual.value;
      manual.value = ''; // don't keep the code on screen
      handleScanned(value);
    });

    mount(stage,
      h('section', { class: 'p-card', 'aria-labelledby': 'cam-title' },
        h('h2', { class: 'p-h2', id: 'cam-title' }, t('scan.camera')),
        h('p', { class: 'p-muted p-mt-s' }, t('scan.lead')),
        h('div', { class: 'p-mt-m' }, status),
        frame, hint, camField,
        h('div', { class: 'p-actions' }, start, stop)),
      h('section', { class: 'p-card', 'aria-labelledby': 'manual-title' },
        h('h2', { class: 'p-h3', id: 'manual-title' }, t('scan.manualTitle')), manualForm));
  }

  // ---- Checking -----------------------------------------------------------------------------
  async function handleScanned(text) {
    if (busy) return;
    busy = true;
    scanner.stop(); // a code was read: release the camera immediately
    if (isTrackingIdOnly(text)) return scanStage(alertBox('error', t('scan.err.trackingOnly')));
    const token = extractCustomerToken(text);
    if (!token) return scanStage(alertBox('error', t('scan.reason.UNRECOGNISED')));
    mount(stage, h('div', { class: 'p-card' }, h('p', { class: 'p-loading', role: 'status' }, t('scan.checking'))));
    try {
      const result = await api('POST', '/staff/qr/validate', { code: token, branchId: staff.branch.id });
      if (!result.qrValid) return invalidStage(result);
      resultStage(result);
    } catch (err) {
      scanStage(alertBox('error', errorMessage(err)));
    }
  }

  function againButton() {
    return h('button', { type: 'button', class: 'p-btn p-btn--dark', onclick: () => scanStage() }, t('scan.again'));
  }

  function invalidStage(result) {
    mount(stage, h('div', { class: 'p-card p-stack' },
      alertBox(result.reason === 'ALREADY_COLLECTED' ? 'warning' : 'error', t(`scan.reason.${result.reason}`),
        result.trackingId ? `${t('detail.trackingId')}: ${result.trackingId}` : null),
      h('div', { class: 'p-actions' }, againButton())));
    focusStage();
  }

  // ---- Valid: details, identity, checklist, confirm -----------------------------------------
  function resultStage(v, notice) {
    const status = h('div', { 'aria-live': 'polite' }, notice || null);
    const details = h('section', { class: 'p-card', 'aria-labelledby': 'res-title' },
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h2', id: 'res-title' }, t('scan.valid')), h('span', { class: 'p-badge' }, '✓')),
      h('dl', { class: 'p-dl p-dl--strong p-mt-m' },
        h('dt', {}, t('detail.trackingId')), h('dd', { class: 'p-ltr p-tracking-id' }, v.trackingId),
        h('dt', {}, t('staff.age')), h('dd', {}, formatAge(v.patientAge)),
        h('dt', {}, t('staff.gender')), h('dd', {}, genderLabel(v.patientGender)),
        h('dt', {}, t('staff.sampleType')), h('dd', {}, t('staff.sampleHair')),
        h('dt', {}, t('staff.status')), h('dd', {}, statusLabel(v.sampleStatus)),
        h('dt', {}, t('staff.branch')), h('dd', {}, branchLabel(v.branch))));

    // Identity verification (QR possession is NOT identity).
    const idStatus = v.identityVerification.status;
    const idCard = h('section', { class: 'p-card', 'aria-labelledby': 'id-title' },
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h3', id: 'id-title' }, t('id.title')),
        h('span', { class: `p-badge${idStatus === 'verified' ? '' : idStatus === 'failed' ? ' p-badge--warning' : ' p-badge--muted'}` }, t(`id.status.${idStatus}`))),
      h('p', { class: 'p-muted p-small p-mt-s' }, t('id.lead')),
      v.devVerificationAvailable
        ? h('div', { class: 'p-dev-panel p-mt-m', role: 'group', 'aria-labelledby': 'dev-title' },
            h('p', { class: 'p-h3', id: 'dev-title' }, t('id.devTitle')),
            h('p', { class: 'p-small p-mt-s' }, t('id.devNote')),
            h('div', { class: 'p-actions' }, ['verified', 'pending', 'failed'].map((o) =>
              h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: (e) => devVerify(v, o, e.currentTarget) }, t(`id.dev.${o}`)))))
        : h('div', { class: 'p-mt-m' }, alertBox('warning', null, t('id.noMethod'))));

    // Instructions + checklist.
    const ins = v.collectionInstructions;
    const checks = ins.checklist.map((item) => {
      const id = nextId('chk');
      const input = h('input', { type: 'checkbox', id, value: item.id });
      return { item, input, row: h('label', { class: 'p-check', for: id }, input, h('span', {}, item.label)) };
    });
    const confirm = h('button', { type: 'button', class: 'p-btn p-btn--dark p-btn--lg p-btn--block' }, t('check.confirm'));
    const gate = h('p', { class: 'p-small p-muted', 'aria-live': 'polite' });
    const refreshGate = () => {
      const allTicked = checks.every((c) => c.input.checked);
      const ok = v.canCollect && allTicked;
      confirm.disabled = !ok;
      confirm.setAttribute('aria-disabled', String(!ok));
      const blocked = v.orderChecks?.problems?.length ? v.orderChecks.problems.map((p) => t(`error.${p}`)).join(' ') : null;
      gate.textContent = blocked || (!v.canCollect ? t('check.needId') : allTicked ? '' : t('check.needAll'));
    };
    checks.forEach((c) => c.input.addEventListener('change', refreshGate));
    confirm.addEventListener('click', async () => {
      if (confirm.disabled) return;
      setBusy(confirm, true, t('check.confirming'));
      try {
        const res = await api('POST', `/staff/collection-sessions/${v.collectionSessionId}/collect`, {
          instructionsId: ins.id, checklist: checks.filter((c) => c.input.checked).map((c) => c.item.id),
          ...(area.value ? { collectionArea: area.value } : {}),
          ...(area.value === 'other' ? { collectionAreaNote: areaNote.value.trim() } : {}),
        });
        doneStage(res.collection);
      } catch (err) {
        setBusy(confirm, false);
        refreshGate();
        mount(status, alertBox('error', errorMessage(err)), err.code === 'QR_REPLACED' || err.code === 'SESSION_EXPIRED' || err.code === 'ALREADY_COLLECTED' ? h('div', { class: 'p-actions' }, againButton()) : null);
      }
    });

    // Milestone 4: area of collection (Part C §1, staff field), recorded at collection.
    const area = h('select', { class: 'p-input', id: 'collection-area' }, h('option', { value: '' }, t('m4.area.choose')),
      h('option', { value: 'back_of_head' }, t('m4.area.back_of_head')), h('option', { value: 'other' }, t('m4.area.other')));
    const areaNote = h('input', { class: 'p-input', id: 'collection-area-note', maxlength: 200, autocomplete: 'off' });
    const areaNoteBox = h('div', { class: 'p-field p-mt-s', hidden: true }, h('label', { class: 'p-label', for: 'collection-area-note' }, t('m4.area.otherNote')), areaNote);
    area.addEventListener('change', () => { areaNoteBox.hidden = area.value !== 'other'; if (area.value === 'other') areaNote.focus(); });
    const insCard = h('section', { class: 'p-card', 'aria-labelledby': 'ins-title' },
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h3', id: 'ins-title' }, t('scan.instructions')),
        ins.provisional ? h('span', { class: 'p-badge p-badge--warning' }, t('scan.notApproved')) : null),
      h('p', { class: 'p-muted p-small p-mt-s' }, ins.title, ' · ', t('scan.version', { v: ins.version })),
      h('ol', { class: 'p-steps-list p-mt-m' }, ins.steps.map((s) => h('li', {}, s))),
      h('fieldset', { class: 'p-mt-m' }, h('legend', {}, t('check.title')), h('div', { class: 'p-stack' }, checks.map((c) => c.row))),
      h('div', { class: 'p-field p-mt-m' }, h('label', { class: 'p-label', for: 'collection-area' }, t('m4.area.label')), area), areaNoteBox,
      h('div', { class: 'p-mt-m' }, confirm, gate));

    mount(stage, status, details, orderCard(v), idCard, insCard, h('div', { class: 'p-actions' }, h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: () => scanStage() }, t('scan.again'))));
    refreshGate();
    focusStage();
  }

  // ---- Package 2C: order, kit link, partner ID, read-only consent/questionnaire status -------------
  function orderCard(v) {
    const body = h('div', {}, h('p', { class: 'p-muted p-small' }, t('app.loading')));
    const status = h('div', { 'aria-live': 'polite' });
    const sid = v.collectionSessionId;
    const reload = async (notice) => {
      try { resultStage(await api('GET', `/staff/collection-sessions/${sid}`), notice); } catch (err) { mount(status, alertBox('error', errorMessage(err))); }
    };
    const post = async (btn, path, payload, ok) => {
      setBusy(btn, true);
      try { const res = await api('POST', `/staff/collection-sessions/${sid}/${path}`, payload); await reload(ok ? alertBox(ok(res)[0], ok(res)[1]) : undefined); }
      catch (err) { setBusy(btn, false); mount(status, alertBox('error', errorMessage(err))); }
    };
    const badge = (ok, text) => h('span', { class: `p-badge${ok === true ? '' : ok === false ? ' p-badge--warning' : ' p-badge--muted'}` }, text);
    const ind = (k) => t(`m4.ind.${k}`);
    // Part C §1: the hair-product restriction is cleared only by an authorised reassessment (never by time).
    const reassessBox = () => {
      const c = nextId('re');
      const input = h('input', { type: 'checkbox', id: c });
      const btn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('m4.reassess.button'));
      btn.addEventListener('click', () => { if (!input.checked) { input.focus(); return; } post(btn, 'hair-products-reassessment', { customerConfirmsNoProducts48h: true }, () => ['success', t('m4.reassess.done')]); });
      return h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('m4.reassess.title')), h('p', { class: 'p-muted p-small' }, t('m4.reassess.lead')),
        h('label', { class: 'p-check', for: c }, input, h('span', {}, t('m4.reassess.confirm'))), h('div', { class: 'p-actions' }, btn));
    };
    api('GET', `/staff/collection-sessions/${sid}/order`).then(({ order: o }) => {
      const i = o.indicators;
      const rows = [
        [t('m4.mandatory'), i.mandatoryConsent.status === 'not_applicable' ? ind('not_applicable')
          : `${i.mandatoryConsent.given}/${i.mandatoryConsent.total} ${ind(i.mandatoryConsent.status)}`, i.mandatoryConsent.status === 'completed' || i.mandatoryConsent.status === 'not_applicable'],
        [t('m4.requiredQ'), ind(i.requiredQuestionnaire), i.requiredQuestionnaire !== 'incomplete'],
        ...(i.residenceSection ? [[t('m4.residenceQ'), ind(i.residenceSection), i.residenceSection !== 'incomplete']] : []),
        [t('m4.optionalQ'), i.optionalQuestionnaire === 'skipped' ? t('m4.skippedOk') : ind(i.optionalQuestionnaire), true],
        [t('m4.guardianAuth'), ind(i.guardianAuthorization), true],
        [t('m4.guardianVer'), ind(i.guardianVerification), i.guardianVerification === 'verified' || i.guardianVerification === 'not_applicable'],
        [t('m4.identity'), ind(i.identityVerification || 'pending'), i.identityVerification === 'verified'],
        [t('m4.kit'), ind(i.kitAssociation), i.kitAssociation === 'valid'],
        [t('m4.paymentElig'), o.payment.eligible ? t('staffkit.eligible') : t('m4.blocked'), o.payment.eligible],
        [t('pay.status'), t(`pay.s.${o.payment.status}`), null],
        [t('m4.collectionElig'), o.collection.eligible ? t('staffkit.eligible') : t('m4.blocked'), o.collection.eligible],
      ];
      const code = h('input', { class: 'p-input', id: nextId('kit'), autocomplete: 'off', dir: 'ltr' });
      const reason = h('input', { class: 'p-input', maxlength: 500, hidden: true, 'aria-label': t('staffkit.replaceReason'), placeholder: t('staffkit.replaceReason') });
      const linkBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('staffkit.link'));
      linkBtn.addEventListener('click', async () => {
        if (!code.value.trim()) return code.focus();
        setBusy(linkBtn, true);
        try {
          const res = await api('POST', `/staff/collection-sessions/${sid}/kit`, { code: code.value.trim(), ...(reason.value.trim() ? { replaceReason: reason.value.trim() } : {}) });
          await reload(alertBox('success', t('staffkit.linked', { kit: res.kitId, order: res.orderId })));
        } catch (err) { setBusy(linkBtn, false); if (err.code === 'ORDER_HAS_KIT') reason.hidden = false; mount(status, alertBox('error', errorMessage(err))); }
      });
      const ref = h('input', { class: 'p-input', id: nextId('pref'), autocomplete: 'off', dir: 'ltr', value: o.identifiers.partnerRef || '' });
      const refBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('common.save'));
      refBtn.addEventListener('click', () => post(refBtn, 'partner-ref', { externalRef: ref.value.trim(), ...(o.identifiers.partnerRef && o.identifiers.partnerRef !== ref.value.trim() ? { correctionReason: 'corrected at the branch' } : {}) }));
      // Identity (patient) and guardian blind match: staff type what the original document shows; the server answers only matched / not matched.
      const docSel = () => h('select', { class: 'p-input', 'aria-label': t('m4.docType') }, ['national_id', 'iqama', 'passport', 'gcc_id', 'family_card', 'birth_certificate'].map((d) => h('option', { value: d }, t(`m4.doc.${d}`))));
      const chk = (label) => { const id = nextId('c'); const input = h('input', { type: 'checkbox', id }); return { input, wrap: h('label', { class: 'p-check', for: id }, input, h('span', {}, label)) }; };
      const pDoc = docSel(); const pPhoto = chk(t('m4.photoMatches'));
      const pFirst = h('input', { class: 'p-input', placeholder: t('reg.firstName'), 'aria-label': t('reg.firstName'), autocomplete: 'off' });
      const pLast = h('input', { class: 'p-input', placeholder: t('reg.lastName'), 'aria-label': t('reg.lastName'), autocomplete: 'off' });
      const pMonth = h('input', { class: 'p-input', type: 'number', min: 1, max: 12, placeholder: t('reg.birthMonth'), 'aria-label': t('reg.birthMonth'), dir: 'ltr' });
      const pYear = h('input', { class: 'p-input', type: 'number', min: 1900, max: 2100, placeholder: t('reg.birthYear'), 'aria-label': t('reg.birthYear'), dir: 'ltr' });
      const pBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('m4.checkIdentity'));
      const verdict = (res) => (res.status === 'verified' ? ['success', t('m4.matched')] : ['error', t('m4.notMatched', { n: res.attemptsLeft })]);
      pBtn.addEventListener('click', () => post(pBtn, 'identity/check', { subject: 'patient', documentType: pDoc.value, photoMatches: pPhoto.input.checked,
        firstName: pFirst.value, lastName: pLast.value, birthMonth: Number(pMonth.value) || undefined, birthYear: Number(pYear.value) || undefined }, verdict));
      const gDoc = docSel(); const gPhoto = chk(t('m4.photoMatches')); const gRel = chk(t('m4.relationshipConfirmed'));
      const gName = h('input', { class: 'p-input', placeholder: t('m4.guardianName'), 'aria-label': t('m4.guardianName'), autocomplete: 'off' });
      const gBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('m4.checkGuardian'));
      gBtn.addEventListener('click', () => post(gBtn, 'identity/check', { subject: 'guardian', documentType: gDoc.value, photoMatches: gPhoto.input.checked, relationshipConfirmed: gRel.input.checked, fullName: gName.value }, verdict));
      const payRef = h('input', { class: 'p-input', maxlength: 60, dir: 'ltr', placeholder: t('pay.reference'), 'aria-label': t('pay.reference') });
      const payBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('pay.markPaid'));
      payBtn.addEventListener('click', () => post(payBtn, 'payment', { status: 'paid', ...(payRef.value.trim() ? { reference: payRef.value.trim() } : {}) }, () => ['success', t('pay.saved')]));
      const open = v.sampleStatus === 'awaiting_sample_collection';
      mount(body,
        h('dl', { class: 'p-dl' },
          h('dt', {}, t('orders.orderId')), h('dd', { class: 'p-ltr' }, o.identifiers.orderId),
          h('dt', {}, t('dash.customerId')), h('dd', { class: 'p-ltr' }, o.identifiers.customerId || '–'),
          h('dt', {}, t('staffkit.title')), h('dd', { class: 'p-ltr' }, o.identifiers.kitId || '–'),
          h('dt', {}, t('staffkit.partnerRef')), h('dd', { class: 'p-ltr' }, o.identifiers.partnerRef || '–'),
          h('dt', {}, t('m4.lisId')), h('dd', { class: 'p-ltr' }, o.identifiers.lisId || '–'),
          h('dt', {}, t('m4.initials')), h('dd', {}, o.patient.initials),
          h('dt', {}, t('orders.method')), h('dd', {}, t(`orders.method.${o.collectionMethod}`))),
        h('h3', { class: 'p-h3 p-mt-m' }, t('m4.verification')),
        h('dl', { class: 'p-dl p-mt-s' }, rows.map(([k, val, ok]) => [h('dt', {}, k), h('dd', {}, badge(ok, val))])),
        o.collection.blockedReasons.length ? alertBox('warning', t('m4.blockedTitle'), o.collection.blockedReasons.map((p) => t(`error.${p}`)).join(' ')) : null,
        h('p', { class: 'p-muted p-small p-mt-s' }, t('m4.indicatorsOnly')),
        open ? h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('staffkit.title')), h('p', { class: 'p-muted p-small' }, t('staffkit.lead')),
          h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: code.id }, t('staffkit.code')), code), reason, h('div', { class: 'p-actions' }, linkBtn)) : null,
        h('div', { class: 'p-review-section' }, h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: ref.id }, t('staffkit.partnerRef')), ref), h('div', { class: 'p-actions' }, refBtn)),
        open && i.identityVerification !== 'verified' ? h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('m4.identityTitle')), h('p', { class: 'p-muted p-small' }, t('m4.identityLead')),
          h('div', { class: 'p-actions' }, pDoc, pFirst, pLast, pMonth, pYear), pPhoto.wrap, h('div', { class: 'p-actions' }, pBtn)) : null,
        open && i.guardianVerification !== 'verified' && i.guardianVerification !== 'not_applicable' ? h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('m4.guardianTitle')),
          h('p', { class: 'p-muted p-small' }, t('m4.guardianLead')), h('div', { class: 'p-actions' }, gDoc, gName), gRel.wrap, gPhoto.wrap, h('div', { class: 'p-actions' }, gBtn)) : null,
        open && o.collection.blockedReasons.includes('HAIR_PRODUCTS_48H') ? reassessBox() : null,
        open && o.payment.status === 'unpaid' ? h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('pay.title')), h('div', { class: 'p-actions' }, payRef, payBtn)) : null);
    }).catch((err) => mount(body, alertBox('error', errorMessage(err))));
    return h('section', { class: 'p-card', 'aria-labelledby': `${sid}-order-title` },
      h('h2', { class: 'p-h3', id: `${sid}-order-title` }, t('staffkit.order')), status, body);
  }

  async function devVerify(v, outcome, button) {
    setBusy(button, true);
    try {
      resultStage(await api('POST', `/staff/collection-sessions/${v.collectionSessionId}/identity/dev`, { outcome }));
    } catch (err) {
      setBusy(button, false);
      resultStage(v, alertBox('error', errorMessage(err)));
    }
  }

  function doneStage(c) {
    mount(stage, h('section', { class: 'p-card p-stack', 'aria-labelledby': 'done-title' },
      h('h2', { class: 'p-h2', id: 'done-title' }, t('done.title')),
      alertBox('success', null, t('done.body', { id: c.trackingId, branch: branchLabel(c.branch) })),
      h('p', { class: 'p-muted p-small' }, formatDateTime(c.collectedAt)),
      // D10: the permanent kit label already on the tube is the only physical label; nothing else is printed.
      c.sample?.kitId ? h('p', {}, `${t('m4.kitId')}: `, h('strong', { class: 'p-ltr', dir: 'ltr' }, c.sample.kitId)) : null,
      c.sample?.kitId ? h('p', { class: 'p-small p-muted' }, t('done.kitLabelNote')) : null,
      h('div', { class: 'p-actions' },
        againButton(), h('a', { class: 'p-btn p-btn--ghost', href: pageUrl('staff-dashboard') }, t('staff.nav.dashboard')))));
    focusStage();
  }

  function focusStage() {
    stage.querySelector('h2, [role="alert"]')?.setAttribute('tabindex', '-1');
    stage.querySelector('h2, [role="alert"]')?.focus();
  }

  mount(app, h('div', { class: 'p-medium' },
    h('p', { class: 'p-badge p-badge--muted' }, t('staff.portal')),
    h('div', { class: 'p-mt-s' }, pageHeading(t('scan.title'))),
    h('div', { class: 'p-card' }, branchPicker(staff, (b) => { staff.branch = b; scanStage(); })),
    stage));
  scanStage();
  focusTitle();
}
