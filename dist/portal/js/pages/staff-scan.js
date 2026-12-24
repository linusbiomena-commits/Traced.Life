import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatAge, formatDate, formatDateTime, t, statusLabel } from '../core/i18n.js';
import { pageUrl } from '../core/paths.js';
import { extractCustomerToken, isTrackingIdOnly, QrScanner, ScannerError } from '../core/scanner.js';
import { alertBox, errorMessage, focusTitle, pageHeading, setBusy } from '../core/ui.js';
import { branchLabel, branchPicker, genderLabel, loadStaff } from './staff-common.js';
import { kitCodeFrom, kitStatus } from './kit-common.js';

// Scan the customer's QR → order → Partner ID + kit (one action) → eligibility → checklist → collect. Staff only ever receive the patient's
// age, date of birth and gender plus operational data (the API enforces this). Raw QR content is never logged,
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
  let clinicalOpen = false; // the clinical collection section stays open across the order card's refreshes
  const scanner = new QrScanner(video, (text) => handleScanned(text));

  // Release the camera whenever the page is left or hidden.
  const release = () => scanner.stop();
  window.addEventListener('pagehide', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });

  // ---- Idle / scanning ----------------------------------------------------------------------
  function scanStage(message) {
    busy = false;
    clinicalOpen = false; // a new customer starts on the kit receipt view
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

  // ---- Valid: details, order (Partner ID + kit link, eligibility), checklist, confirm ----------------
  // Owner instruction (1 Dec 2026): Partner ID first, then the permanent kit (camera / USB / typed), ONE "Link kit"
  // action that saves both together. No separate identity card: a requirement that is still open is shown, with its
  // action, inside the order card's eligibility list (never hidden, never bypassed).
  function resultStage(v, notice) {
    const status = h('div', { 'aria-live': 'polite' }, notice || null);
    const details = h('section', { class: 'p-card', 'aria-labelledby': 'res-title' },
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h2', id: 'res-title' }, t('scan.valid')), h('span', { class: 'p-badge' }, '✓')),
      h('dl', { class: 'p-dl p-dl--strong p-mt-m' },
        h('dt', {}, t('detail.trackingId')), h('dd', { class: 'p-ltr p-tracking-id' }, v.trackingId),
        h('dt', {}, t('staff.age')), h('dd', {}, formatAge(v.patientAge)),
        h('dt', {}, t('field.dateOfBirth')), h('dd', {}, formatDate(v.patientDateOfBirth)),
        h('dt', {}, t('staff.gender')), h('dd', {}, genderLabel(v.patientGender)),
        h('dt', {}, t('staff.sampleType')), h('dd', {}, t('staff.sampleHair')),
        h('dt', {}, t('staff.status')), h('dd', {}, statusLabel(v.sampleStatus)),
        h('dt', {}, t('staff.actualBranch')), h('dd', {}, branchLabel(v.branch)),
        v.crossBranch && v.preferredBranch ? [h('dt', {}, t('staff.preferredBranch')), h('dd', {}, branchLabel(v.preferredBranch))] : null),
      // Migration 0038: registered for another branch of the same organisation. Collection here is allowed and recorded.
      v.crossBranch ? alertBox('info', null, t('staff.crossBranchNotice')) : null);

    // Eligibility comes from the server's order view (the same conditions the collection endpoint enforces).
    const elig = { eligible: false, known: false, kitId: null };
    const sessionError = (err) => (err.code === 'QR_REPLACED' || err.code === 'SESSION_EXPIRED' || err.code === 'ALREADY_COLLECTED' ? h('div', { class: 'p-actions' }, againButton()) : null);

    // ---- Physical kit receipt (owner decision 8 Dec 2026) -------------------------------------------------------------
    // The partner portal's primary job: the customer hands over the kit; staff link the Partner ID and the permanent kit
    // (order card), then acknowledge receipt. No clinical instructions or hair-collection checklist: staff did not collect
    // the sample. Package condition is recorded on the first custody event.
    const condName = nextId('cond');
    const condRadios = ['intact', 'damaged'].map((c) => {
      const id = nextId('cond');
      const input = h('input', { type: 'radio', name: condName, id, value: c });
      return { input, row: h('label', { class: 'p-check', for: id }, input, h('span', {}, t(`kitrx.cond.${c}`))) };
    });
    const rxNotes = h('textarea', { class: 'p-input', id: nextId('rxn'), maxlength: 500, rows: 2 });
    const rxAckId = nextId('rxa');
    const rxAck = h('input', { type: 'checkbox', id: rxAckId });
    const rxAckText = h('span', {}, t('kitrx.ack', { kit: '–', order: v.trackingId }));
    const rxBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark p-btn--lg p-btn--block', 'data-action': 'receive-kit' }, t('kitrx.confirm'));
    const rxGate = h('p', { class: 'p-small p-muted', 'aria-live': 'polite' });
    const condition = () => condRadios.find((c) => c.input.checked)?.input.value ?? null;
    const refreshRx = () => {
      const ok = v.sampleStatus === 'awaiting_sample_collection' && elig.eligible && Boolean(elig.kitId) && Boolean(condition()) && rxAck.checked;
      rxBtn.disabled = !ok;
      rxBtn.setAttribute('aria-disabled', String(!ok));
      rxGate.textContent = !elig.known ? '' : !elig.eligible ? t('elig.notEligible') : !condition() ? t('kitrx.needCondition') : !rxAck.checked ? t('kitrx.needAck') : '';
    };
    condRadios.forEach((c) => c.input.addEventListener('change', refreshRx));
    rxAck.addEventListener('change', refreshRx);
    let receiving = false;
    rxBtn.addEventListener('click', async () => {
      if (rxBtn.disabled || receiving) return;
      receiving = true;
      setBusy(rxBtn, true, t('kitrx.confirming'));
      try {
        const res = await api('POST', `/staff/collection-sessions/${v.collectionSessionId}/receive-kit`, {
          kitId: elig.kitId, kitCondition: condition(), ...(rxNotes.value.trim() ? { notes: rxNotes.value.trim() } : {}),
        });
        doneStage(res.collection);
      } catch (err) {
        receiving = false;
        setBusy(rxBtn, false);
        refreshRx();
        mount(status, alertBox('error', errorMessage(err)), sessionError(err));
      }
    });
    const rxCard = h('section', { class: 'p-card', 'aria-labelledby': 'rx-title', 'data-card': 'kit-receipt' },
      h('h2', { class: 'p-h3', id: 'rx-title' }, t('kitrx.title')),
      h('p', { class: 'p-muted p-small p-mt-s' }, t('kitrx.lead')),
      h('fieldset', { class: 'p-mt-m' }, h('legend', {}, t('kitrx.condition')), h('div', { class: 'p-stack' }, condRadios.map((c) => c.row))),
      h('div', { class: 'p-field p-mt-m' }, h('label', { class: 'p-label', for: rxNotes.id }, t('kitrx.notes')), rxNotes),
      h('label', { class: 'p-check p-mt-m', for: rxAckId }, rxAck, rxAckText),
      h('div', { class: 'p-mt-m' }, rxBtn, rxGate));

    // ---- Clinical collection (staff collect the hair sample): approved instructions + checklist are mandatory ---------
    const ins = v.collectionInstructions;
    const checks = !ins ? [] : ins.checklist.map((item) => {
      const id = nextId('chk');
      const input = h('input', { type: 'checkbox', id, value: item.id });
      return { item, input, row: h('label', { class: 'p-check', for: id }, input, h('span', {}, item.label)) };
    });
    // Area of collection: LBM-TRC-CON-001 v1.0 Part C §1 (staff, required). Shown only while the server policy requires
    // it; never defaulted. It disappears once an approved amendment switches the policy to "not collected".
    const areaOn = v.collectionAreaRequired !== false;
    const area = h('select', { class: 'p-input', id: 'collection-area' }, h('option', { value: '' }, t('m4.area.choose')),
      h('option', { value: 'back_of_head' }, t('m4.area.back_of_head')), h('option', { value: 'other' }, t('m4.area.other')));
    const areaNote = h('input', { class: 'p-input', id: 'collection-area-note', maxlength: 200, autocomplete: 'off' });
    const areaNoteBox = h('div', { class: 'p-field p-mt-s', hidden: true }, h('label', { class: 'p-label', for: 'collection-area-note' }, t('m4.area.otherNote')), areaNote);
    const confirm = h('button', { type: 'button', class: 'p-btn p-btn--dark p-btn--lg p-btn--block' }, t('check.confirm'));
    const gate = h('p', { class: 'p-small p-muted', 'aria-live': 'polite' });
    const areaOk = () => !areaOn || area.value === 'back_of_head' || (area.value === 'other' && areaNote.value.trim().length >= 2);
    const refreshGate = () => {
      const allTicked = checks.every((c) => c.input.checked);
      const ok = v.sampleStatus === 'awaiting_sample_collection' && elig.eligible && allTicked && areaOk();
      confirm.disabled = !ok;
      confirm.setAttribute('aria-disabled', String(!ok));
      gate.textContent = !elig.known ? '' : !elig.eligible ? t('elig.notEligible') : !allTicked ? t('check.needAll') : !areaOk() ? t('m4.area.choose') : '';
    };
    checks.forEach((c) => c.input.addEventListener('change', refreshGate));
    area.addEventListener('change', () => { areaNoteBox.hidden = area.value !== 'other'; if (area.value === 'other') areaNote.focus(); refreshGate(); });
    areaNote.addEventListener('input', refreshGate);
    let collecting = false;
    confirm.addEventListener('click', async () => {
      if (confirm.disabled || collecting) return;
      collecting = true;
      setBusy(confirm, true, t('check.confirming'));
      try {
        const res = await api('POST', `/staff/collection-sessions/${v.collectionSessionId}/collect`, {
          instructionsId: ins.id, checklist: checks.filter((c) => c.input.checked).map((c) => c.item.id),
          ...(areaOn && area.value ? { collectionArea: area.value } : {}),
          ...(areaOn && area.value === 'other' ? { collectionAreaNote: areaNote.value.trim() } : {}),
        });
        doneStage(res.collection);
      } catch (err) {
        collecting = false;
        setBusy(confirm, false);
        refreshGate();
        mount(status, alertBox('error', errorMessage(err)), sessionError(err));
      }
    });

    const insCard = !ins ? h('section', { class: 'p-card', 'aria-labelledby': 'ins-title', 'data-card': 'clinical-unavailable' },
      h('h2', { class: 'p-h3', id: 'ins-title' }, t('kitrx.clinicalTitle')),
      alertBox('info', null, t('kitrx.clinicalUnavailable'))) : h('details', { class: 'p-card', 'data-card': 'clinical', open: clinicalOpen, ontoggle: (e) => { clinicalOpen = e.currentTarget.open; } },
      h('summary', {}, h('span', { class: 'p-h3' }, t('kitrx.clinicalTitle'))),
      h('p', { class: 'p-muted p-small p-mt-s' }, t('kitrx.clinicalLead')),
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h3', id: 'ins-title' }, t('scan.instructions')),
        ins.provisional ? h('span', { class: 'p-badge p-badge--warning' }, t('scan.notApproved')) : null),
      h('p', { class: 'p-muted p-small p-mt-s' }, ins.title, ' · ', t('scan.version', { v: ins.version })),
      h('ol', { class: 'p-steps-list p-mt-m' }, ins.steps.map((s) => h('li', {}, s))),
      h('fieldset', { class: 'p-mt-m' }, h('legend', {}, t('check.title')), h('div', { class: 'p-stack' }, checks.map((c) => c.row))),
      areaOn ? h('div', { class: 'p-field p-mt-m' }, h('label', { class: 'p-label', for: 'collection-area' }, t('m4.area.label')), area) : null, areaOn ? areaNoteBox : null,
      h('div', { class: 'p-mt-m' }, confirm, gate));

    const onEligibility = (eligible, kitId) => {
      elig.eligible = eligible; elig.known = true; elig.kitId = kitId || null;
      rxAckText.textContent = t('kitrx.ack', { kit: elig.kitId || '–', order: v.trackingId });
      refreshGate(); refreshRx();
    };
    mount(stage, status, details, orderCard(v, onEligibility), rxCard, insCard, h('div', { class: 'p-actions' }, h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: () => scanStage() }, t('scan.again'))));
    refreshGate();
    refreshRx();
    focusStage();
  }

  // Permanent Kit QR field: camera (existing QrScanner), USB keyboard-wedge scanners and typed Kit ID. A scanned QR holds
  // only an opaque token: it is resolved to the Kit ID at the staff member's branch and the Kit ID is shown.
  function kitField() {
    const id = nextId('kit');
    const input = h('input', { class: 'p-input p-ltr', id, dir: 'ltr', type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', maxlength: 300, placeholder: 'TRC-SA-00000', 'aria-describedby': `${id}-hint` });
    const feedback = h('div', { 'aria-live': 'polite' });
    const kvideo = h('video', { class: 'p-scanner__video', playsinline: true, muted: true, 'aria-label': t('scan.videoLabel') });
    const frame = h('div', { class: 'p-scanner', hidden: true }, kvideo, h('div', { class: 'p-scanner__guide', 'aria-hidden': 'true' }));
    const camBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('staffkit.scanKit'));
    const stopBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost', hidden: true }, t('scan.stop'));
    let kscanner = null;
    // The scanned QR's opaque token, kept (never shown) while the field still shows the Kit ID it resolved to. Link kit sends
    // the TOKEN, not the displayed Kit ID: production refuses a typed Kit ID in the reused pilot range (KIT_QR_SCAN_REQUIRED),
    // so sending the displayed text made every scanned production kit TRC-SA-00001…00197 fail (8 Dec 2026).
    let scanned = null;
    const stopCam = () => { kscanner?.stop(); frame.hidden = true; stopBtn.hidden = true; camBtn.hidden = false; };
    const accept = async (text) => {
      const code = kitCodeFrom(text);
      scanned = null;
      if (!code) { mount(feedback, alertBox('error', t('kit.notALabel'))); return; }
      if (!/^k[12]_/.test(code)) { input.value = code; mount(feedback); return; }
      input.value = code; // stays a valid code while the Kit ID is looked up (Link kit accepts either)
      try {
        const res = await api('POST', '/staff/kits/lookup', { code });
        scanned = { token: code, kitId: res.kit.kitId };
        input.value = res.kit.kitId;
        mount(feedback, alertBox('success', t('staffkit.scanOk', { kit: res.kit.kitId, status: kitStatus(res.kit.status) })));
      } catch (err) { mount(feedback, alertBox('error', errorMessage(err))); }
    };
    kscanner = new QrScanner(kvideo, (text) => { stopCam(); accept(text); });
    camBtn.addEventListener('click', async () => {
      setBusy(camBtn, true);
      mount(feedback);
      try { await kscanner.start(); frame.hidden = false; camBtn.hidden = true; stopBtn.hidden = false; }
      catch (err) { mount(feedback, alertBox('error', t(`scan.err.${err instanceof ScannerError ? err.kind : 'camera'}`))); }
      finally { setBusy(camBtn, false); }
    });
    stopBtn.addEventListener('click', stopCam);
    window.addEventListener('pagehide', stopCam);
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopCam(); });
    // USB scanners type the QR content and press Enter: resolve it in place (Enter never submits the link).
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (input.value.trim()) accept(input.value); } });
    input.addEventListener('change', () => { if (/k[12]_/.test(input.value)) accept(input.value); });
    // Any edit that changes the shown Kit ID drops the scanned token: what is sent is then what was typed.
    input.addEventListener('input', () => { if (scanned && input.value.trim().toUpperCase() !== scanned.kitId) scanned = null; });
    const current = () => (scanned && input.value.trim().toUpperCase() === scanned.kitId ? scanned.token : kitCodeFrom(input.value));
    const el = h('div', { class: 'p-field' },
      h('label', { class: 'p-label', for: id }, t('staffkit.code')), h('p', { class: 'p-hint', id: `${id}-hint` }, t('staffkit.kitHint')),
      input, h('div', { class: 'p-actions' }, camBtn, stopBtn), frame, feedback);
    return { el, input, stop: stopCam, value: current };
  }

  // ---- Order: identifiers, single Partner ID + kit link, eligibility with its open requirements ---------------
  function orderCard(v, onEligibility) {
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
      const open = v.sampleStatus === 'awaiting_sample_collection';
      const blocked = o.collection.blockedReasons;
      onEligibility(open && o.collection.eligible, o.identifiers.kitId);

      // Single linking action: Partner ID (1), Kit QR / Kit ID (2), Link kit (3).
      const ref = h('input', { class: 'p-input p-ltr', id: nextId('pref'), autocomplete: 'off', dir: 'ltr', maxlength: 40, value: o.identifiers.partnerRef || '' });
      const refReason = h('input', { class: 'p-input p-mt-s', maxlength: 500, hidden: true, 'aria-label': t('staffkit.correctReason'), placeholder: t('staffkit.correctReason') });
      const kit = kitField();
      const kitReason = h('input', { class: 'p-input', maxlength: 500, hidden: true, 'aria-label': t('staffkit.replaceReason'), placeholder: t('staffkit.replaceReason') });
      const linkBtn = h('button', { type: 'button', class: 'p-btn p-btn--dark p-btn--lg', 'data-action': 'link-kit' }, t('staffkit.link'));
      let linking = false; // duplicate-submission guard (the server is idempotent as well)
      linkBtn.addEventListener('click', async () => {
        if (linking) return;
        const partnerRef = ref.value.trim();
        const code = kit.value();
        if (partnerRef.length < 2) { mount(status, alertBox('error', t('staffkit.needPartner'))); ref.focus(); return; }
        if (!code) { mount(status, alertBox('error', t(kit.input.value.trim() ? 'kit.notALabel' : 'staffkit.needKit'))); kit.input.focus(); return; }
        linking = true;
        kit.stop();
        setBusy(linkBtn, true);
        mount(status);
        try {
          const res = await api('POST', `/staff/collection-sessions/${sid}/link`, {
            partnerRef, code,
            ...(kitReason.value.trim() ? { replaceReason: kitReason.value.trim() } : {}),
            ...(refReason.value.trim() ? { partnerRefCorrectionReason: refReason.value.trim() } : {}),
          });
          await reload(alertBox('success', t('staffkit.linkedBoth', { kit: res.kitId, ref: res.partnerRef, order: res.orderId })));
        } catch (err) {
          linking = false;
          setBusy(linkBtn, false);
          if (err.code === 'ORDER_HAS_KIT') kitReason.hidden = false;
          if (err.code === 'PARTNER_REF_EXISTS') refReason.hidden = false;
          mount(status, alertBox('error', errorMessage(err)));
        }
      });
      const linkForm = h('div', { class: 'p-stack' },
        h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: ref.id }, t('staffkit.partnerRef')), ref, refReason),
        kit.el, kitReason, h('div', { class: 'p-actions' }, linkBtn));
      const linked = i.kitAssociation === 'valid' && Boolean(o.identifiers.partnerRef); // active link only (a rejected kit at recollection is not)
      const linkSection = !open ? null : linked
        ? h('details', { class: 'p-review-section' }, h('summary', {}, t('staffkit.linkTitle')), linkForm)
        : h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('staffkit.linkTitle')), h('p', { class: 'p-muted p-small' }, t('staffkit.linkLead')), linkForm);

      const payRef = h('input', { class: 'p-input', maxlength: 60, dir: 'ltr', placeholder: t('pay.reference'), 'aria-label': t('pay.reference') });
      const payBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('pay.markPaid'));
      payBtn.addEventListener('click', () => post(payBtn, 'payment', { status: 'paid', ...(payRef.value.trim() ? { reference: payRef.value.trim() } : {}) }, () => ['success', t('pay.saved')]));

      // Eligibility: exactly the server's outstanding conditions, in plain words.
      const eligibility = !open ? null : o.collection.eligible
        ? h('div', { 'data-eligibility': 'eligible' }, alertBox('success', t('elig.eligible')))
        : h('div', { 'data-eligibility': 'blocked' }, alertBox('warning', t('elig.notEligible'), t('elig.outstanding'),
            h('ul', { class: 'p-list' }, blocked.map((p) => h('li', { 'data-reason': p }, t(`elig.reason.${p}`))))));
      const rows = [
        [t('m4.mandatory'), i.mandatoryConsent.status === 'not_applicable' ? ind('not_applicable')
          : `${i.mandatoryConsent.given}/${i.mandatoryConsent.total} ${ind(i.mandatoryConsent.status)}`, i.mandatoryConsent.status === 'completed' || i.mandatoryConsent.status === 'not_applicable'],
        [t('m4.requiredQ'), ind(i.requiredQuestionnaire), i.requiredQuestionnaire !== 'incomplete'],
        ...(i.residenceSection ? [[t('m4.residenceQ'), ind(i.residenceSection), i.residenceSection !== 'incomplete']] : []),
        [t('m4.optionalQ'), i.optionalQuestionnaire === 'skipped' ? t('m4.skippedOk') : ind(i.optionalQuestionnaire), true],
        [t('m4.guardianAuth'), ind(i.guardianAuthorization), true],
        [t('m4.kit'), ind(i.kitAssociation), i.kitAssociation === 'valid'],
        [t('pay.status'), t(`pay.s.${o.payment.status}`), null],
      ];
      mount(body,
        eligibility,
        h('h3', { class: 'p-h3 p-mt-m' }, t('staffkit.linkedIds')),
        h('dl', { class: 'p-dl', 'data-identifiers': '' },
          h('dt', {}, t('m4.kitId')), h('dd', { class: 'p-ltr' }, o.identifiers.kitId || '–'),
          h('dt', {}, t('dash.customerId')), h('dd', { class: 'p-ltr' }, o.identifiers.customerId || '–'),
          h('dt', {}, t('orders.orderId')), h('dd', { class: 'p-ltr' }, o.identifiers.orderId),
          h('dt', {}, t('staffkit.partnerRef')), h('dd', { class: 'p-ltr' }, o.identifiers.partnerRef || '–'),
          h('dt', {}, t('m4.lisId')), h('dd', { class: 'p-ltr' }, o.identifiers.lisId || '–'),
          h('dt', {}, t('m4.initials')), h('dd', {}, o.patient.initials),
          h('dt', {}, t('orders.method')), h('dd', {}, t(`orders.method.${o.collectionMethod}`))),
        linkSection,
        open && blocked.includes('HAIR_PRODUCTS_48H') ? reassessBox() : null,
        open && o.payment.status === 'unpaid' ? h('div', { class: 'p-review-section' }, h('h3', { class: 'p-h3' }, t('pay.title')), h('div', { class: 'p-actions' }, payRef, payBtn)) : null,
        h('details', { class: 'p-mt-m' }, h('summary', {}, t('m4.verification')),
          h('dl', { class: 'p-dl p-mt-s' }, rows.map(([k, val, ok]) => [h('dt', {}, k), h('dd', {}, badge(ok, val))])),
          h('p', { class: 'p-muted p-small p-mt-s' }, t('m4.indicatorsOnly'))));
    }).catch((err) => mount(body, alertBox('error', errorMessage(err))));
    return h('section', { class: 'p-card', 'aria-labelledby': `${sid}-order-title` },
      h('h2', { class: 'p-h3', id: `${sid}-order-title` }, t('staffkit.order')), status, body);
  }

  function doneStage(c) {
    mount(stage, h('section', { class: 'p-card p-stack', 'aria-labelledby': 'done-title' },
      h('h2', { class: 'p-h2', id: 'done-title' }, t(c.collectionMode === 'kit_received' ? 'kitrx.done.title' : 'done.title')),
      alertBox('success', null, t(c.collectionMode === 'kit_received' ? 'kitrx.done.body' : 'done.body', { id: c.trackingId, branch: branchLabel(c.branch) })),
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
