import { api, ApiError, newIdempotencyKey } from '../core/api.js';
import { h, icon, mount, nextId } from '../core/dom.js';
import { formatAge, formatDate, lang, t } from '../core/i18n.js';
import { go, pageUrl } from '../core/paths.js';
import {
  ageParts, dateOfBirthProblem, formatSaudiMobile, isValidName, normaliseName, normaliseSaudiMobile, requiredConsentTypes,
} from '../core/rules.js';
import { alertBox, birthMonthField, choiceGroup, errorMessage, field, setBusy, validate } from '../core/ui.js';
import { branchName, isCustomer } from './common.js';
import { noticePanel, packConsentStep, packReviewRows, TITLE, usePack } from './consent-pack.js';
import { lifestyleQuestionnaire, lifestyleStatus, requiredQuestionnaire, residenceSummary } from './questionnaire-steps.js';

// Named steps. Consent-pack mode (Milestone 4 correction): privacy notice first, then the person, contact, collection,
// consent + signature, the REQUIRED questionnaire (section 1 + current residence), the OPTIONAL lifestyle questions
// (answer or skip), then review. Legacy mode is unchanged.
const LEGACY_STEPS = ['who', 'patient', 'contact', 'collection', 'consent', 'review'];
const PACK_STEPS = ['notice', 'who', 'patient', 'contact', 'collection', 'consent', 'questionnaire', 'lifestyle', 'review'];

export default async function render({ app, session }) {
  if (!isCustomer(session)) {
    mount(app, alertBox('info', t('dash.staffTitle'), t('dash.staffBody')));
    return;
  }

  let config;
  let savedPeople = [];
  try {
    config = await api('GET', `/me/registration-form?locale=${lang}`); usePack(config.consentPack ?? null);
    // Package 2C: people registered before on this account, to pick the right patient or dependent.
    try { savedPeople = (await api('GET', '/me/patients')).items || []; } catch { savedPeople = []; }
  } catch (err) {
    // Registration closed by a Super Administrator, or not yet available: information, not an error of the customer.
    const notice = err instanceof ApiError && (err.code === 'REGISTRATION_CLOSED' || err.code === 'CONSENT_NOT_CONFIGURED');
    mount(app, h('div', { class: 'p-medium' }, h('h1', { class: 'p-h1' }, t('reg.title')), alertBox(notice ? 'info' : 'error', errorMessage(err)),
      notice ? h('p', { class: 'p-mt-m' }, h('a', { href: pageUrl('registrations') }, t('regset.myRegistrations'))) : null));
    return;
  }
  const directoryMode = config.branchMode === 'directory_preview' && Array.isArray(config.directory) && config.directory.length > 0;
  if (!config.branches.length && !directoryMode) {
    // 8 Dec 2026 (owner): no selectable branch → the same neutral "not available yet" text, no internal configuration.
    mount(app, h('div', { class: 'p-medium' }, h('h1', { class: 'p-h1' }, t('reg.title')), alertBox('info', t('error.CONSENT_NOT_CONFIGURED'))));
    return;
  }

  // All answers live in memory only (not in storage), and leave with the page.
  const state = {
    step: null,
    relationship: null,
    patient: { firstName: '', lastName: '', dateOfBirth: '', gender: null },
    contact: { fullName: config.profile.fullName || '', phone: config.profile.phone ? formatSaudiMobile(config.profile.phone) : '' },
    saveToProfile: true,
    branchId: config.branches.length === 1 ? config.branches[0].id : null,
    accepted: new Set(),
    pack: null, // Phase 9 Milestone 2: the signed consent pack choices (pilot)
    collectionMethod: 'wareed_branch', // Package 2C (approved B2 values)
    homeLocation: null, // 7 Dec 2026: Wareed home visit location (kept in memory only, never in the saved draft)
    homeKitHandover: null,
    q: { sample: null, residence: null, lifestyle: null, lifestyleSkipped: false }, // Part C questionnaire (pack mode)
    noticeRead: false,
    savedPersonId: null,
    idempotencyKey: newIdempotencyKey(), // kept for retries so a resubmission can't duplicate
    submitted: false,
    dirty: false,
  };

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty && !state.submitted) {
      e.preventDefault();
      e.returnValue = t('reg.leaveWarning');
    }
  });

  const container = h('div', { class: 'p-medium' });
  mount(app, container);

  const packMode = () => config.consentMode === 'pack' && config.consentPack;
  // The r2 draft has a residence section; the approved v1.0 does not (8 Dec 2026).
  const hasResidence = () => Boolean(config.consentPack?.questionnaire?.residence);
  const requiredDone = () => Boolean(state.q.sample && (!hasResidence() || state.q.residence));
  const STEPS = packMode() ? PACK_STEPS : LEGACY_STEPS;
  const TOTAL = STEPS.length - 1; // the review is not counted
  const stepNo = () => STEPS.indexOf(state.step) + 1;
  const title = (name) => ({
    notice: TITLE.notice(),
    who: t('reg.step1'),
    patient: state.relationship === 'child' ? t('reg.step2Child') : t('reg.step2'),
    contact: t('reg.step3'),
    collection: t('reg.step4'),
    consent: packMode() ? TITLE.consent() : t('reg.step5'),
    questionnaire: TITLE.questionnaire(),
    lifestyle: t('reg.stepLifestyle'),
  })[name];
  const LABEL = { notice: 'reg.stepLabelNotice', who: 'reg.stepLabel1', patient: 'reg.stepLabel2', contact: 'reg.stepLabel3', collection: 'reg.stepLabel4', consent: 'reg.stepLabel5', questionnaire: 'reg.stepLabelQuestionnaire', lifestyle: 'reg.stepLabelLifestyle' };

  function progress() {
    const now = stepNo();
    return h('ol', { class: 'p-steps', 'aria-label': t('reg.stepOf', { n: Math.min(now, TOTAL), total: TOTAL }) },
      STEPS.slice(0, TOTAL).map((name, i) => {
        const n = i + 1;
        const st = n < now ? 'done' : n === now || (now > TOTAL && n === TOTAL) ? 'current' : 'todo';
        return h('li', { dataset: { state: st }, 'aria-current': st === 'current' ? 'step' : undefined },
          h('span', { class: 'p-steps__bar' }), h('span', { class: 'p-steps__label' }, t(LABEL[name])));
      }));
  }

  function shell(title, body, actions, { isReview = false } = {}) {
    const stepText = isReview ? t('reg.review') : t('reg.stepOf', { n: stepNo(), total: TOTAL });
    mount(container,
      h('p', { class: 'p-muted p-small' }, t('reg.title')),
      h('h1', { class: 'p-h1', id: 'page-title', tabindex: '-1' }, title),
      h('p', { class: 'p-muted p-small p-mt-s' }, isReview ? t('reg.reviewLead') : stepText),
      h('div', { class: 'p-mt-m' }, progress()),
      h('div', { class: 'p-card' }, body, actions));
    document.title = `${title} | TRACED`;
    document.getElementById('page-title').focus();
    window.scrollTo({ top: 0 });
  }

  function nav(onNext, { nextLabel = t('common.continue'), backTo } = {}) {
    const next = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, nextLabel);
    const prev = STEPS[STEPS.indexOf(state.step) - 1];
    const back = prev || backTo
      ? h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: () => show(backTo ?? prev) }, t('common.back'))
      : h('a', { class: 'p-btn p-btn--ghost', href: pageUrl('dashboard') }, t('common.back'));
    return { next, row: h('div', { class: 'p-actions p-actions--split' }, back, next) };
  }

  function form(children, onSubmit) {
    const f = h('form', { novalidate: true }, children);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      onSubmit();
    });
    f.addEventListener('input', () => { state.dirty = true; });
    return f;
  }

  // ---- Step 1: relationship ----------------------------------------------------------------
  function step1() {
    const summary = h('div');
    const group = choiceGroup({
      legend: t('reg.rel.legend'), name: 'relationship', value: state.relationship,
      options: [
        { value: 'self', label: t('reg.rel.self'), description: t('reg.rel.selfDesc') },
        { value: 'child', label: t('reg.rel.child'), description: t('reg.rel.childDesc') },
        { value: 'authorized_dependent', label: t('reg.rel.dependent'), description: t('reg.rel.dependentDesc') },
      ],
    });
    group.onChange(() => group.clearError());
    const { row } = nav();
    const f = form([summary, group.wrap, row], () => {
      if (!validate(summary, [[group, group.value ? null : t('v.requiredChoice')]])) return;
      if (state.relationship && state.relationship !== group.value) state.accepted.clear();
      state.relationship = group.value;
      state.dirty = true;
      show('patient');
    });
    shell(title('who'), f);
  }

  // ---- Step 2: patient -----------------------------------------------------------------------
  function step2() {
    const summary = h('div');
    const first = field({ label: t('reg.firstName'), name: 'given-name', autocomplete: state.relationship === 'self' ? 'given-name' : 'off', value: state.patient.firstName, maxlength: 100 });
    const last = field({ label: t('reg.lastName'), name: 'family-name', autocomplete: state.relationship === 'self' ? 'family-name' : 'off', value: state.patient.lastName, maxlength: 100 });
    // Birth date as selects: day + month + year (full date; owner decision 7 Dec 2026), or month + year only when the
    // server still asks for month precision.
    const monthMode = config.rules.birthPrecision === 'month';
    const dob = birthMonthField(monthMode
      ? { label: t('reg.dobMonth'), hint: t('reg.dobMonthHint'), value: state.patient.dateOfBirth, today: config.rules.today }
      : { label: t('reg.dob'), hint: t('reg.dobHint'), value: state.patient.dateOfBirth, today: config.rules.today, withDay: true });
    const dobValue = () => dob.value;
    const ageOut = h('p', { class: 'p-age', 'aria-live': 'polite', hidden: true });
    const gender = choiceGroup({
      legend: t('reg.gender'), name: 'gender', value: state.patient.gender, inline: true,
      options: [{ value: 'female', label: t('reg.gender.female') }, { value: 'male', label: t('reg.gender.male') }],
    });
    gender.onChange(() => gender.clearError());

    const dobMessage = (value) => {
      if (!value) return t('v.required', { field: monthMode ? t('reg.dobMonth') : t('reg.dob') });
      const p = dateOfBirthProblem(value, state.relationship, config.rules.today);
      return { INVALID_DATE: t('v.dob'), FUTURE_DATE: t('v.dobFuture'), TOO_OLD: t('v.dobOld'), CHILD_MUST_BE_UNDER_18: t('v.dobChild'), SELF_MUST_BE_ADULT: t('v.dobSelf') }[p] || null;
    };
    const updateAge = () => {
      const v = dobValue();
      const a = v && !dateOfBirthProblem(v, 'authorized_dependent', config.rules.today) ? ageParts(v, config.rules.today) : null;
      ageOut.hidden = !a;
      ageOut.textContent = a ? t('reg.age', { age: formatAge(a) }) + (a.approximate ? ` ${t('reg.ageApproxNote')}` : '') : '';
    };
    for (const el of [dob.day, dob.month, dob.year].filter(Boolean)) { el.addEventListener('input', updateAge); el.addEventListener('change', updateAge); }
    updateAge();

    // Package 2C: choose someone registered before. Owner decision 8 Dec 2026: the saved details are used as they are
    // (shown as a summary, not asked again); "Edit details" opens the fields. Registering yourself with exactly one saved
    // record of yourself preselects it. The server reuses that person's record.
    const people = savedPeople.filter((p) => p.relationship === state.relationship);
    let picker = null;
    const fieldsBox = h('div', {});
    const savedBox = h('div', { class: 'p-mt-s', hidden: true });
    const showFields = (on) => { fieldsBox.hidden = !on; savedBox.hidden = on; };
    const fill = (p) => {
      first.input.value = p ? p.firstName : '';
      last.input.value = p ? p.lastName : '';
      dob.setValue(p ? p.dateOfBirth : '');
      gender.wrap.querySelectorAll('input').forEach((i) => { i.checked = Boolean(p) && i.value === p.gender; });
      state.savedPersonId = p ? p.id : null;
      updateAge();
    };
    const drawSaved = (p) => {
      const a = ageParts(p.dateOfBirth, config.rules.today);
      const edit = h('button', { type: 'button', class: 'p-linkbtn' }, t('orders.editDetails'));
      edit.addEventListener('click', () => { showFields(true); first.input.focus(); });
      mount(savedBox, h('div', { class: 'p-saved-person' },
        h('p', { class: 'p-muted p-small' }, t('orders.savedDetailsLead')),
        h('dl', { class: 'p-dl' },
          h('dt', {}, t('orders.savedName')), h('dd', {}, `${p.firstName} ${p.lastName}`),
          h('dt', {}, monthMode ? t('reg.dobMonth') : t('reg.dob')), h('dd', { class: 'p-ltr' }, formatDate(monthMode ? String(p.dateOfBirth).slice(0, 7) : p.dateOfBirth)),
          a ? h('dt', {}, t('orders.savedAge')) : null, a ? h('dd', {}, formatAge(a)) : null,
          h('dt', {}, t('reg.gender')), h('dd', {}, t(`reg.gender.${p.gender}`))),
        h('div', { class: 'p-actions' }, edit)));
    };
    if (people.length) {
      const sel = h('select', { class: 'p-select', id: nextId('person') },
        h('option', { value: '' }, t('orders.newPerson')),
        people.map((p) => h('option', { value: p.id }, `${p.firstName} ${p.lastName}`)));
      const choose = (id) => {
        const p = people.find((x) => x.id === id);
        fill(p ?? null);
        if (p) { drawSaved(p); showFields(false); } else showFields(true);
      };
      sel.addEventListener('change', () => choose(sel.value));
      picker = h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: sel.id }, t('orders.savedPerson')), sel, h('p', { class: 'p-hint' }, t('orders.savedPersonHint')));
      const preset = people.find((x) => x.id === state.savedPersonId)
        ?? (state.relationship === 'self' && people.length === 1 && !state.patient.firstName ? people[0] : null);
      const edited = preset && state.patient.firstName && (state.patient.firstName !== preset.firstName || state.patient.lastName !== preset.lastName
        || state.patient.dateOfBirth !== preset.dateOfBirth || state.patient.gender !== preset.gender);
      if (preset && edited) { sel.value = preset.id; drawSaved(preset); showFields(true); } // keep the customer's own edits
      else if (preset) { sel.value = preset.id; choose(preset.id); }
    }
    fieldsBox.append(first.wrap, last.wrap, dob.wrap, ageOut, h('div', { class: 'p-mt-m' }, gender.wrap));

    const { row } = nav();
    const f = form([summary, picker, savedBox, fieldsBox, row], () => {
      const fn = normaliseName(first.input.value);
      const ln = normaliseName(last.input.value);
      const ok = validate(summary, [
        [first, !fn ? t('v.required', { field: t('reg.firstName') }) : isValidName(fn) ? null : t('v.name')],
        [last, !ln ? t('v.required', { field: t('reg.lastName') }) : isValidName(ln) ? null : t('v.name')],
        [dob, dobMessage(dobValue())],
        [gender, gender.value ? null : t('v.requiredChoice')],
      ]);
      if (!ok) return;
      state.patient = { firstName: fn, lastName: ln, dateOfBirth: dobValue(), gender: gender.value };
      show('contact');
    });
    shell(title('patient'), f);
  }

  // ---- Step 3: contact ----------------------------------------------------------------------
  function step3() {
    const summary = h('div');
    const dependent = state.relationship !== 'self';
    const name = field({ label: dependent ? t('reg.guardianName') : t('reg.holderName'), name: 'name', autocomplete: 'name', value: state.contact.fullName, maxlength: 200 });
    const email = field({ label: t('field.email'), name: 'email', type: 'email', value: config.profile.email, readonly: true, required: false, hint: t('reg.emailNote') });
    const mobileRequired = config.rules.mobileRequired !== false; // Phase 9 (pilot only): optional mobile
    const phone = field({ label: mobileRequired ? t('field.mobile') : t('reg.mobileOptional'), name: 'tel', type: 'tel', autocomplete: 'tel-national', inputmode: 'tel', hint: mobileRequired ? t('field.mobileHint') : t('reg.mobileOptionalHint'), value: state.contact.phone, maxlength: 20, required: mobileRequired });
    const saveId = nextId('save');
    const save = h('input', { type: 'checkbox', id: saveId, checked: state.saveToProfile || undefined });
    const { row } = nav();
    const f = form([
      summary,
      h('p', { class: 'p-muted' }, t('reg.contactLead')),
      dependent ? h('div', { class: 'p-mt-s' }, alertBox('info', null, t('reg.guardianNote'))) : null,
      h('div', { class: 'p-mt-m' }, name.wrap), email.wrap, phone.wrap,
      h('label', { class: 'p-check p-mt-m', for: saveId }, save, h('span', {}, t('reg.saveProfile'))),
      row,
    ], () => {
      const n = normaliseName(name.input.value);
      const p = normaliseSaudiMobile(phone.input.value);
      const ok = validate(summary, [
        [name, !n ? t('v.required', { field: name.label }) : isValidName(n, 200) ? null : t('v.name')],
        [phone, !phone.input.value.trim() ? (mobileRequired ? t('v.required', { field: t('field.mobile') }) : null) : p ? null : t('v.mobile')],
      ]);
      if (!ok) return;
      state.contact = { fullName: n, phone: p ? formatSaudiMobile(p) : '' };
      state.saveToProfile = save.checked;
      show('collection');
    });
    shell(title('contact'), f);
  }

  /**
   * 7 Dec 2026 (owner correction): a branch is chosen only where the customer goes to one: a Wareed branch collection or
   * a home kit handed in at a branch. A Wareed home visit (and a home kit returned by DHL/Aramex) has no branch field and
   * no branch validation; Wareed assigns the branch internally after registration. The server applies the same rule.
   */
  const branchRequired = (m, handover) => m === 'wareed_branch' || (m === 'home_kit' && handover === 'wareed_dropoff');
  const collectionDone = () => Boolean(state.collectionMethod)
    && (!branchRequired(state.collectionMethod, state.homeKitHandover) || Boolean(state.branchId))
    && (state.collectionMethod !== 'wareed_home' || Boolean(state.homeLocation));

  // ---- Step 4: collection ------------------------------------------------------------------
  function step4() {
    const summary = h('div');
    const branch = directoryMode ? directoryPicker() : branchFinder();
    // Package 2C: collection method (approved B2/B3/B13). No home kit under 18; a home visit needs a mobile number.
    const age = ageParts(state.patient.dateOfBirth, config.rules.today);
    const minor = !age || age.years < 18;
    const method = choiceGroup({
      legend: t('orders.method'), name: 'method', value: state.collectionMethod,
      options: [
        { value: 'wareed_branch', label: t('orders.method.wareed_branch'), description: t('orders.method.wareed_branchDesc') },
        { value: 'wareed_home', label: t('orders.method.wareed_home'), description: t('orders.method.wareed_homeDesc') },
        ...(minor ? [] : [{ value: 'home_kit', label: t('orders.method.home_kit'), description: t('orders.method.home_kitDesc') }]),
      ],
    });
    const handover = choiceGroup({
      legend: t('orders.handover'), name: 'handover', value: state.homeKitHandover, inline: true,
      options: ['wareed_dropoff', 'dhl', 'aramex'].map((v) => ({ value: v, label: t(`orders.handover.${v}`) })),
    });
    const handoverBox = h('div', { class: 'p-mt-m', hidden: method.value !== 'home_kit' }, handover.wrap);
    const loc = homeLocationBox(state.homeLocation);
    const locationBox = h('div', { class: 'p-mt-m', hidden: method.value !== 'wareed_home' }, loc.wrap);
    const methodNote = h('div', { class: 'p-mt-s' });
    const branchHint = h('p', { class: 'p-hint' }, t('reg.branchHint'));
    const branchBox = h('div', { class: 'p-mt-m', 'data-branch-section': '' }, branchHint, h('div', { class: 'p-mt-s' }, branch.wrap));
    const drawNote = (v) => {
      handoverBox.hidden = v !== 'home_kit';
      locationBox.hidden = v !== 'wareed_home';
      // The branch section is shown (and required) only where the customer goes to a branch; hidden fields never block.
      branchBox.hidden = !branchRequired(v, handover.value);
      if (!directoryMode) branch.setService(v === 'home_kit' ? 'dropoff' : 'collection');
      mount(branchHint, t(v === 'home_kit' ? 'reg.branchHintDropoff' : 'reg.branchHint'));
      mount(methodNote, v && v !== 'wareed_branch' ? alertBox('info', null, t(`orders.method.${v}Note`)) : null);
    };
    method.onChange((v) => { method.clearError(); drawNote(v); });
    handover.onChange(() => { handover.clearError(); drawNote(method.value); });
    drawNote(method.value);
    const { row } = nav();
    const f = form([
      summary,
      h('dl', { class: 'p-dl' },
        h('dt', {}, t('reg.product')), h('dd', {}, t('reg.productValue')),
        h('dt', {}, t('reg.sampleType')), h('dd', {}, t('reg.sampleValue')),
        h('dt', {}, t('reg.country')), h('dd', {}, t('reg.countryValue'))),
      h('div', { class: 'p-mt-m' }, method.wrap), methodNote, handoverBox, locationBox,
      minor ? h('p', { class: 'p-hint p-mt-s' }, t('orders.noHomeKitMinor')) : null,
      branchBox,
      row,
    ], () => {
      const m = method.value;
      if (!validate(summary, [
        [method, m ? (m === 'wareed_home' && !state.contact.phone ? t('orders.v.homeMobile') : null) : t('v.requiredChoice')],
        ...(m === 'home_kit' ? [[handover, handover.value ? null : t('v.requiredChoice')]] : []),
        ...(m === 'wareed_home' ? [[loc, loc.problem()]] : []),
        ...(branchRequired(m, handover.value) ? [[branch, branch.value ? null : t('v.branch')]] : []),
      ])) return;
      state.collectionMethod = m;
      state.homeKitHandover = m === 'home_kit' ? handover.value : null;
      state.homeLocation = m === 'wareed_home' ? loc.value() : null;
      // A branch picked before switching to a home visit is dropped: it never decides the assignment.
      state.branchId = branchRequired(m, state.homeKitHandover) ? branch.value : null;
      show('consent');
    });
    shell(title('collection'), f);
  }

  /**
   * 7 Dec 2026: home location for a Wareed home visit. "Use my current location" (browser location, only after the
   * customer allows it) or a pasted Google Maps / Apple Maps link, plus optional address and directions. The server
   * validates again and stores it encrypted.
   */
  function homeLocationBox(saved) {
    let pin = saved && saved.latitude != null ? { latitude: saved.latitude, longitude: saved.longitude, accuracyM: saved.accuracyM ?? null } : null;
    const status = h('p', { class: 'p-small', 'aria-live': 'polite' });
    const useBtn = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('loc.useCurrent'));
    const clearBtn = h('button', { type: 'button', class: 'p-linkbtn', hidden: true }, t('loc.clear'));
    const link = field({ label: t('loc.mapUrl'), name: 'map-link', type: 'url', inputmode: 'url', dir: 'ltr', required: false, hint: t('loc.mapUrlHint'), value: saved?.mapUrl || '', maxlength: 500 });
    const dirId = nextId('directions');
    const directions = h('textarea', { class: 'p-input', id: dirId, rows: 2, maxlength: 500 });
    directions.value = saved?.directions || '';
    const drawPin = () => {
      clearBtn.hidden = !pin;
      status.textContent = pin ? (pin.accuracyM ? t('loc.captured', { m: pin.accuracyM }) : t('loc.capturedNoAcc')) : '';
    };
    useBtn.addEventListener('click', () => {
      if (!('geolocation' in navigator)) { status.textContent = t('loc.unsupported'); return; }
      status.textContent = t('loc.locating');
      setBusy(useBtn, true);
      navigator.geolocation.getCurrentPosition((p) => {
        setBusy(useBtn, false);
        pin = { latitude: Math.round(p.coords.latitude * 1e6) / 1e6, longitude: Math.round(p.coords.longitude * 1e6) / 1e6, accuracyM: Math.round(p.coords.accuracy || 0) || null };
        f.clearError();
        drawPin();
      }, (err) => {
        setBusy(useBtn, false);
        status.textContent = t(err && err.code === 1 ? 'loc.denied' : 'loc.unavailable');
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
    clearBtn.addEventListener('click', () => { pin = null; drawPin(); });
    link.input.addEventListener('input', () => f.clearError());
    const error = h('p', { class: 'p-error', id: `${dirId}-locerr`, hidden: true });
    const wrap = h('fieldset', { class: 'p-field p-review-section' },
      h('legend', { class: 'p-label' }, t('loc.title')),
      h('p', { class: 'p-hint' }, t('loc.lead')),
      h('div', { class: 'p-actions' }, useBtn, clearBtn), status,
      link.wrap,
      h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: dirId }, t('loc.directionsLabel')), h('p', { class: 'p-hint' }, t('loc.directionsHint')), directions),
      h('p', { class: 'p-small p-muted' }, t('loc.privacy')), error);
    const validLink = (v) => /^https:\/\/((www\.)?google\.[a-z.]{2,6}\/maps|maps\.google\.[a-z.]{2,6}\/|maps\.app\.goo\.gl\/|goo\.gl\/maps|maps\.apple\.com\/)/i.test(v);
    const f = {
      wrap, input: useBtn,
      setError(msg) { error.textContent = msg; error.hidden = false; },
      clearError() { error.hidden = true; error.textContent = ''; },
      problem() {
        const v = link.input.value.trim();
        if (v && !validLink(v)) return t('loc.linkInvalid');
        return pin || v ? null : t('loc.required');
      },
      value() {
        const v = link.input.value.trim();
        return { ...(pin || {}), mapUrl: v || null, directions: directions.value.trim() || null };
      },
    };
    drawPin();
    return f;
  }

  /**
   * Migration 0038: the customer's PREFERRED Wareed branch, from the central branch directory (active branches authorised
   * for TRACED only, as sent by the server). Wareed is the only partner and is selected automatically. Region, city and
   * search filters; map link; opening hours only where an administrator has verified them. The preferred branch is not
   * an appointment: the sample may be collected at any authorised Wareed branch, which TRACED records separately.
   * Works with validate() like a choiceGroup.
   */
  function branchFinder() {
    const L = (b, en, ar) => (lang === 'ar' ? b[ar] || b[en] : b[en] || b[ar]) || '';
    const partner = (config.partners || [])[0] || null;
    let service = 'collection';
    let current = state.branchId;
    const pool = () => config.branches.filter((b) => !b.services || b.services[service]);
    const sel = (opts, value) => h('select', { class: 'p-select' }, opts.map(([v, l]) => h('option', { value: v, selected: v === value || undefined }, l)));
    const regionSel = sel([], '');
    const citySel = sel([], '');
    const search = h('input', { class: 'p-input', type: 'search', autocomplete: 'off', placeholder: t('branches.searchPlaceholder') });
    const holder = h('div', { class: 'p-mt-s' });
    const countLine = h('p', { class: 'p-hint', 'aria-live': 'polite' });
    const error = h('p', { class: 'p-error', hidden: true });
    let group = null;
    const uniq = (list, key, label) => { const m = new Map(); for (const b of list) if (b[key] && !m.has(b[key])) m.set(b[key], label(b)); return [...m]; };
    const drawRegions = () => {
      const chosen = config.branches.find((b) => b.id === current);
      const regions = uniq(pool(), 'regionKey', (b) => L(b, 'regionEn', 'regionAr'));
      const keep = regions.some(([k]) => k === regionSel.value) ? regionSel.value : (chosen?.regionKey || '');
      mount(regionSel, [['', t('branches.allRegions')], ...regions].map(([v, l]) => h('option', { value: v, selected: v === keep || undefined }, l)));
      regionSel.value = keep;
      drawCities(chosen?.cityKey);
    };
    const drawCities = (prefer) => {
      const cities = uniq(pool().filter((b) => !regionSel.value || b.regionKey === regionSel.value), 'cityKey', (b) => L(b, 'cityEn', 'cityAr'));
      const keep = cities.some(([k]) => k === (prefer ?? citySel.value)) ? (prefer ?? citySel.value) : '';
      mount(citySel, [['', t('branches.allCities')], ...cities].map(([v, l]) => h('option', { value: v, selected: v === keep || undefined }, l)));
      citySel.value = keep;
      drawList();
    };
    const norm = (x) => String(x || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
    const MAX = 25;
    const drawList = () => {
      const q = norm(search.value.trim());
      const list = pool().filter((b) => (!regionSel.value || b.regionKey === regionSel.value) && (!citySel.value || b.cityKey === citySel.value)
        && (!q || norm([b.nameEn, b.nameAr, b.cityEn, b.cityAr, b.districtEn, b.districtAr, b.addressEn, b.addressAr, b.code].join(' ')).includes(q)));
      if (current && !pool().some((b) => b.id === current)) current = null; // not offered for this service
      const shown = list.slice(0, MAX);
      if (current && !shown.some((b) => b.id === current)) { const c = pool().find((b) => b.id === current); if (c) shown.unshift(c); }
      countLine.textContent = list.length > MAX ? t('reg.branchCountMore', { n: list.length, shown: MAX }) : t('reg.branchCount', { n: list.length });
      if (!shown.length) { group = null; mount(holder, h('p', { class: 'p-muted' }, t('branches.noMatch'))); return; }
      group = choiceGroup({
        legend: t('reg.branchLegend'), name: 'branch', value: current,
        options: shown.map((b) => {
          const district = L(b, 'districtEn', 'districtAr');
          const hours = b.hours ? (lang === 'ar' ? b.hours.ar || b.hours.en : b.hours.en || b.hours.ar) : null;
          return {
            value: b.id,
            label: h('span', {}, L(b, 'nameEn', 'nameAr'), ' ', h('span', { class: 'p-muted p-small p-ltr', dir: 'ltr' }, `(${b.code})`)),
            description: h('span', {}, [
              [district, L(b, 'cityEn', 'cityAr'), L(b, 'regionEn', 'regionAr')].filter(Boolean).join(' · '),
              L(b, 'addressEn', 'addressAr'),
              hours ? `${t('reg.branchHours')}: ${hours}` : null,
              b.mapUrl ? h('a', { href: b.mapUrl, target: '_blank', rel: 'noopener noreferrer' }, t('branches.openMap')) : null,
            ].filter(Boolean).flatMap((part, i) => (i ? [h('br'), part] : [part]))),
          };
        }),
      });
      group.onChange((v) => { current = v; group.clearError(); error.hidden = true; });
      mount(holder, group.wrap);
    };
    regionSel.addEventListener('change', () => drawCities(''));
    citySel.addEventListener('change', drawList);
    search.addEventListener('input', drawList);
    drawRegions();
    const field = (label, el) => { el.id = nextId('branch-filter'); return h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: el.id }, label), el); };
    const wrap = h('div', { class: 'p-stack' },
      partner ? h('dl', { class: 'p-dl' }, h('dt', {}, t('reg.laboratory')), h('dd', {}, lang === 'ar' ? partner.nameAr : partner.nameEn, ' · ', h('span', { class: 'p-muted' }, t('reg.laboratoryAuto')))) : null,
      h('div', { class: 'p-filter-grid' }, field(t('branches.region'), regionSel), field(t('branches.city'), citySel), field(t('branches.search'), search)),
      countLine, holder, h('p', { class: 'p-hint' }, t('reg.branchAnyNote')), error);
    return {
      wrap, input: regionSel, error, label: t('reg.branch'),
      get value() { return current && pool().some((b) => b.id === current) ? current : null; },
      setService(s) { if (s !== service) { service = s; drawRegions(); } },
      setError(msg) { if (group) group.setError(msg); else { error.textContent = msg; error.hidden = false; } },
      clearError() { error.hidden = true; error.textContent = ''; group?.clearError(); },
    };
  }

  /**
   * Phase 9 restricted pilot: Wareed's published branch directory (region → city page → branch), Arabic names
   * exactly as published, Google Maps links. A clearly marked preview: these branches are not yet authorised
   * for TRACED and choosing one is not an appointment. Works with validate() like a choiceGroup.
   */
  function directoryPicker() {
    const byRegion = new Map();
    for (const b of config.directory) {
      if (!byRegion.has(b.region)) byRegion.set(b.region, new Map());
      const areas = byRegion.get(b.region);
      if (!areas.has(b.areaAr)) areas.set(b.areaAr, []);
      areas.get(b.areaAr).push(b);
    }
    const chosen = config.directory.find((b) => b.id === state.branchId) || null;
    const regionLabel = (r) => { const k = `reg.region.${r}`; const v = t(k); return v === k ? r : v; };
    const sel = (opts, value) => h('select', { class: 'p-select' }, opts.map(([v, l]) => h('option', { value: v, selected: v === value || undefined }, l)));
    const regionSel = sel([['', t('reg.dir.chooseRegion')], ...[...byRegion.keys()].map((r) => [r, regionLabel(r)])], chosen?.region || '');
    const areaSel = sel([['', t('reg.dir.chooseArea')]], '');
    areaSel.dir = 'rtl';
    const holder = h('div', { class: 'p-mt-s' });
    let group = null;
    const drawBranches = () => {
      const list = byRegion.get(regionSel.value)?.get(areaSel.value) || [];
      if (!list.length) { group = null; mount(holder); return; }
      group = choiceGroup({
        legend: t('reg.dir.branchLegend'), name: 'branch', value: state.branchId,
        options: list.map((b) => ({ value: b.id, label: h('span', { dir: 'rtl', lang: 'ar' }, b.nameAr), description: b.mapUrl ? h('a', { href: b.mapUrl, target: '_blank', rel: 'noopener noreferrer' }, t('reg.dir.map')) : null })),
      });
      group.onChange(() => group.clearError());
      mount(holder, group.wrap);
    };
    const drawAreas = () => {
      const areas = [...(byRegion.get(regionSel.value)?.keys() || [])];
      mount(areaSel, [['', t('reg.dir.chooseArea')], ...areas.map((a) => [a, a])].map(([v, l]) => h('option', { value: v, selected: (chosen && v === chosen.areaAr) || undefined }, l)));
      if (areas.length === 1) areaSel.value = areas[0];
      drawBranches();
    };
    regionSel.addEventListener('change', drawAreas);
    areaSel.addEventListener('change', drawBranches);
    if (chosen) drawAreas();
    const error = h('p', { class: 'p-error', hidden: true });
    const wrap = h('div', { class: 'p-stack' },
      alertBox('info', t('reg.dir.noticeTitle'), t('reg.dir.notice')),
      h('div', { class: 'p-filter-grid' },
        h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('reg.dir.region'), regionSel)),
        h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('reg.dir.area'), areaSel))),
      holder, h('p', { class: 'p-hint' }, t('reg.dir.namesNote')), error);
    return {
      wrap, input: regionSel, error, label: t('reg.branch'),
      get value() { return group?.value ?? null; },
      setError(msg) { if (group) group.setError(msg); else { error.textContent = msg; error.hidden = false; } },
      clearError() { error.hidden = true; error.textContent = ''; group?.clearError(); },
    };
  }

  // ---- Step 5: consent ----------------------------------------------------------------------
  const neededDocs = () => {
    const types = requiredConsentTypes(state.relationship);
    return types.map((type) => config.consents.find((d) => d.type === type)).filter(Boolean);
  };

  function step5(message) {
    if (packMode()) return step5Pack(message);
    const summary = h('div');
    const checks = neededDocs().map((doc) => {
      const id = nextId('consent');
      const errorId = `${id}-error`;
      const input = h('input', { type: 'checkbox', id, checked: state.accepted.has(doc.id) || undefined, 'aria-describedby': errorId, required: true });
      const error = h('p', { class: 'p-error', id: errorId, hidden: true });
      const api = {
        input, error, doc, label: doc.title,
        setError(msg) { error.textContent = msg; error.hidden = false; input.setAttribute('aria-invalid', 'true'); },
        clearError() { error.hidden = true; input.removeAttribute('aria-invalid'); },
      };
      input.addEventListener('change', () => api.clearError());
      const textId = `${id}-text`;
      api.wrap = h('div', { class: 'p-consent' },
        h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h3' }, doc.title)), // owner correction (1 Dec 2026): no orange provisional badge for customers
        h('div', { class: 'p-consent-text', id: textId, tabindex: '0', role: 'region', 'aria-label': doc.title }, doc.body),
        h('label', { class: 'p-check', for: id }, input, h('span', {}, t('reg.accept', { title: doc.title }))),
        error);
      return api;
    });
    const { row } = nav();
    const f = form([
      summary,
      message ? alertBox('warning', message) : null,
      h('p', { class: 'p-muted' }, t('reg.consentLead')),
      h('div', { class: 'p-mt-m' }, checks.map((c) => c.wrap)),
      row,
    ], () => {
      if (!validate(summary, checks.map((c) => [c, c.input.checked ? null : t('v.consent')]))) return;
      state.accepted = new Set(checks.map((c) => c.doc.id));
      show('review');
    });
    shell(title('consent'), f);
  }

  // Phase 9 Milestone 2 (pilot): consent pack LBM-TRC-CON-001 draft r1 replaces the separate legacy statements.
  function step5Pack(message) {
    const summary = h('div');
    const age = ageParts(state.patient.dateOfBirth, config.rules.today);
    const step = packConsentStep(config.consentPack, state.pack, { relationship: state.relationship, ageYears: age ? age.years : 0, signerName: state.contact.fullName });
    const { row } = nav();
    const f = form([summary, message ? alertBox('warning', message) : null, step.wrap, row], () => {
      if (!step.check(summary)) return;
      state.pack = step.value();
      // After signing, Continue opens the required questionnaire.
      show('questionnaire');
    });
    shell(title('consent'), f);
  }

  // ---- Privacy notice (pack mode): presented before any personal information is collected --------------
  function stepNotice() {
    const summary = h('div');
    const ackId = nextId('notice-ack');
    const ack = h('input', { type: 'checkbox', id: ackId, checked: state.noticeRead || undefined, 'aria-describedby': `${ackId}-e` });
    const ackError = h('p', { class: 'p-error', id: `${ackId}-e`, hidden: true });
    const ackField = { input: ack, error: ackError, label: t('pack.noticeRead'),
      setError(m) { ackError.textContent = m; ackError.hidden = false; ack.setAttribute('aria-invalid', 'true'); },
      clearError() { ackError.hidden = true; ack.removeAttribute('aria-invalid'); } };
    ack.addEventListener('change', () => ackField.clearError());
    const { row } = nav();
    const f = form([summary, h('p', { class: 'p-muted' }, t('pack.noticeLead')), h('div', { class: 'p-mt-m' }, noticePanel(config.consentPack, { open: true })),
      h('label', { class: 'p-check p-mt-m', for: ackId }, ack, h('span', {}, t('pack.noticeRead'))), ackError, row], () => {
      if (!validate(summary, [[ackField, ack.checked ? null : t('pack.v.noticeRead')]])) return;
      state.noticeRead = true;
      show('who');
    });
    shell(title('notice'), f);
  }

  // ---- Required questionnaire: section 1 + current residential location -----------------------------
  function stepQuestionnaire() {
    const summary = h('div');
    // Approved v1.0: date of birth (day / month / year); the r2 draft: month and year only.
    const birth = !hasResidence() || /^\d{4}-\d{2}$/.test(state.patient.dateOfBirth) ? formatDate(state.patient.dateOfBirth) : formatDate(state.patient.dateOfBirth.slice(0, 7));
    const q = requiredQuestionnaire(config.consentPack, state.q, { gender: state.patient.gender, birthText: birth, method: state.collectionMethod });
    // A person registered before: offer the residence saved with their latest order (confirm or correct it).
    const reuse = h('div');
    if (hasResidence() && !state.q.residence && state.savedPersonId) {
      api('GET', `/me/patients/${state.savedPersonId}/last-residence`).then((r) => {
        if (!r.residence) return;
        const use = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('pack.res.reuse'));
        use.addEventListener('click', () => { q.prefillResidence(r.residence, r.postalCode); mount(reuse, alertBox('success', null, t('pack.res.reused'))); });
        mount(reuse, alertBox('info', t('pack.res.reuseTitle'), residenceSummary(config.consentPack.geo, r.residence), use));
      }, () => {});
    }
    const { row } = nav();
    const f = form([summary, h('p', { class: 'p-muted' }, t('pack.q.requiredLead')), reuse, h('div', { class: 'p-mt-m' }, q.wrap), row], () => {
      if (!q.check(summary)) return;
      const v = q.value();
      state.q.sample = v.sample;
      state.q.residence = v.residence;
      // After the required questionnaire, Continue opens the optional lifestyle questions.
      show('lifestyle');
    });
    shell(title('questionnaire'), f);
  }

  // ---- Optional lifestyle questions Q1–Q10: answer any, or skip them all -------------------------------
  function stepLifestyle() {
    const summary = h('div');
    const life = lifestyleQuestionnaire(config.consentPack, state.q.lifestyleSkipped ? null : state.q.lifestyle);
    const { row } = nav();
    // 7 Dec 2026 (owner): "Skip the questionnaire" sits at the top, before the questions.
    const skip = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('pack.q.skipOptional'));
    skip.addEventListener('click', () => {
      state.q.lifestyle = null;
      state.q.lifestyleSkipped = true;
      state.dirty = true;
      show('review');
    });
    const f = form([summary, h('div', { class: 'p-actions' }, skip), h('div', { class: 'p-mt-m' }, life.wrap), row], () => {
      const v = life.value();
      const any = Object.values(v).some(Boolean);
      state.q.lifestyle = any ? v : null;
      state.q.lifestyleSkipped = !any;
      show('review');
    });
    shell(title('lifestyle'), f);
  }

  // ---- Review & submit ---------------------------------------------------------------------
  function review() {
    const dirBranch = directoryMode ? config.directory.find((b) => b.id === state.branchId) : null;
    const branch = dirBranch ? null : config.branches.find((b) => b.id === state.branchId);
    const rel = { self: t('reg.rel.self'), child: t('reg.rel.child'), authorized_dependent: t('reg.rel.dependent') }[state.relationship];
    const age = ageParts(state.patient.dateOfBirth, config.rules.today);
    const status = h('div', { 'aria-live': 'assertive' });
    const block = (heading, step, rows) => h('section', { class: 'p-review-section' },
      h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h3' }, heading),
        h('button', { type: 'button', class: 'p-linkbtn', onclick: () => show(step), 'aria-label': `${t('common.edit')}: ${heading}` }, t('common.edit'))),
      h('dl', { class: 'p-dl p-mt-s' }, rows.map(([k, v, attrs]) => [h('dt', {}, k), h('dd', attrs || {}, v)])));

    // Mandatory parts must be complete before confirming (the server checks again).
    const pack = packMode();
    const qDone = !pack || requiredDone();
    const consentDone = pack ? Boolean(state.pack) : state.accepted.size > 0;
    const { next, row } = nav(null, { nextLabel: t('reg.submit'), backTo: pack ? 'lifestyle' : 'consent' });
    const life = lifestyleStatus(state.q.lifestyle, state.q.lifestyleSkipped);
    const S1 = pack ? config.consentPack.questionnaire.section1 : null;
    const treatText = () => {
      const tr = state.q.sample.hairTreatments4w;
      if (tr.answer === 'no') return lang === 'ar' ? S1.treatmentOptions.no.ar : S1.treatmentOptions.no.en;
      const k = tr.kinds.map((v) => S1.treatmentOptions.kinds.find((x) => x.value === v)).map((x) => (lang === 'ar' ? x.text.ar : x.text.en));
      return `${lang === 'ar' ? S1.treatmentOptions.yes.ar : S1.treatmentOptions.yes.en} ${k.join(lang === 'ar' ? '، ' : ', ')}`;
    };
    const productsText = () => {
      const o = S1.items.find((i) => i.key === 'hair_products_48h').options.find((x) => x.value === state.q.sample.hairProducts48h);
      return lang === 'ar' ? o.text.ar : o.text.en;
    };
    const body = h('div', {},
      status,
      block(title('who'), 'who', [[t('reg.relationship'), rel]]),
      block(title('patient'), 'patient', [
        [t('detail.name'), `${state.patient.firstName} ${state.patient.lastName}`],
        [/^\d{4}-\d{2}$/.test(state.patient.dateOfBirth) ? t('reg.dobMonth') : t('reg.dob'), formatDate(state.patient.dateOfBirth)],
        [t('detail.age'), formatAge(age)],
        [t('reg.gender'), t(`reg.gender.${state.patient.gender}`)],
      ]),
      block(title('contact'), 'contact', [
        [state.relationship === 'self' ? t('reg.holderName') : t('reg.guardianName'), state.contact.fullName],
        [t('field.email'), config.profile.email, { class: 'p-ltr' }],
        [t('field.mobile'), state.contact.phone || t('reg.notProvided'), state.contact.phone ? { dir: 'ltr' } : {}],
      ]),
      block(title('collection'), 'collection', [
        [t('reg.product'), t('reg.productValue')],
        [t('reg.sampleType'), t('reg.sampleValue')],
        [t('reg.country'), t('reg.countryValue')],
        [t('orders.method'), t(`orders.method.${state.collectionMethod}`) + (state.homeKitHandover ? ` · ${t(`orders.handover.${state.homeKitHandover}`)}` : '')],
        ...(state.collectionMethod === 'wareed_home' && state.homeLocation ? [[t('loc.title'),
          [state.homeLocation.latitude != null ? t('loc.summaryDevice') : t('loc.summaryLink'), state.homeLocation.directions].filter(Boolean).join(' · ')]] : []),
        ...(branchRequired(state.collectionMethod, state.homeKitHandover)
          ? [[t('reg.branch'), dirBranch ? h('span', {}, h('span', { dir: 'rtl', lang: 'ar' }, dirBranch.nameAr), ' · ', t('reg.dir.previewBadge')) : branch ? h('span', {}, branchName(branch), ' ', h('span', { class: 'p-ltr p-muted', dir: 'ltr' }, `(${branch.code})`)) : '']]
          : state.collectionMethod === 'wareed_home' ? [[t('orders.homeVisitNext'), t('orders.method.wareed_homeNote')]] : []),
      ]),
      block(title('consent'), 'consent', pack && state.pack ? [[t('pack.statusLabel'), t('pack.status.signed')], ...packReviewRows(config.consentPack, state.pack)]
        : pack ? [[t('pack.statusLabel'), t('pack.status.notSigned')]] : neededDocs().map((d) => [d.title, t('reg.accepted')])),
      pack ? block(TITLE.questionnaire(), 'questionnaire', requiredDone() ? [
        [t('pack.q.requiredStatus'), t('pack.q.status.completed')],
        ...(hasResidence() ? [[config.consentPack.questionnaire.residence.title[lang === 'ar' ? 'ar' : 'en'], residenceSummary(config.consentPack.geo, state.q.residence)]] : []),
        [t('pack.res.postal'), state.q.sample.postalCode || t('reg.notProvided'), { dir: 'ltr' }],
        [t('pack.q.treatShort'), treatText()],
        [t('pack.q.productsShort'), productsText()],
      ] : [[t('pack.q.requiredStatus'), t('pack.q.status.incomplete')]]) : null,
      pack && state.q.sample?.hairProducts48h === 'yes' ? alertBox('warning', t('pack.q.products48Title'), t('pack.q.products48Order')) : null,
      pack ? block(t('reg.stepLifestyle'), 'lifestyle', [[t('pack.q.optionalStatus'),
        life.state === 'skipped' ? t('pack.q.status.skipped') : t('pack.q.status.answered', { n: life.answered, total: config.consentPack.questionnaire.section2.items.length })]]) : null,
      !qDone || !consentDone ? alertBox('error', t('pack.q.reviewIncomplete')) : null);
    if (!qDone || !consentDone) next.disabled = true;

    // Owner instruction (1 Dec 2026): a permanently visible, neutral information note directly above Submit. It is not a
    // validation error, needs no checkbox and never blocks submission.
    const note = h('div', { class: 'p-alert p-alert--info p-reg-note', role: 'note' }, icon('info'),
      h('div', {}, h('strong', { class: 'p-alert__title' }, t('reg.importantTitle')), h('p', {}, t('reg.importantBody'))));
    const f = form([body, note, row], async () => {
      setBusy(next, true, t('reg.submitting'));
      mount(status);
      const payload = {
        relationship: state.relationship,
        patient: state.patient,
        contact: { fullName: state.contact.fullName, phone: state.contact.phone || null },
        branchId: branchRequired(state.collectionMethod, state.homeKitHandover) ? state.branchId : null,
        ...(packMode() ? { consentDocumentIds: [], consentPack: state.pack } : { consentDocumentIds: [...state.accepted] }),
        collectionMethod: state.collectionMethod,
        homeKitHandover: state.collectionMethod === 'home_kit' ? state.homeKitHandover : null,
        ...(state.collectionMethod === 'wareed_home' ? { homeLocation: state.homeLocation } : {}),
        ...(packMode() ? { questionnaire: { sample: state.q.sample, ...(hasResidence() ? { residence: state.q.residence } : {}), lifestyle: state.q.lifestyle } } : {}),
        saveToProfile: state.saveToProfile,
      };
      // Same details → same key (a retry can't duplicate). Edited after a failure → new key.
      const serialized = JSON.stringify(payload);
      if (state.lastPayload && state.lastPayload !== serialized) state.idempotencyKey = newIdempotencyKey();
      state.lastPayload = serialized;
      try {
        const res = await api('POST', '/me/registrations', payload, { idempotencyKey: state.idempotencyKey });
        state.submitted = true;
        go(pageUrl('registration', { id: res.registration.id, created: '1' }));
      } catch (err) {
        setBusy(next, false);
        if (err instanceof ApiError && err.code === 'CONSENT_OUTDATED') {
          config = await api('GET', `/me/registration-form?locale=${lang}`); usePack(config.consentPack ?? null);
          state.accepted.clear();
          state.pack = null;
          state.idempotencyKey = newIdempotencyKey();
          state.step = 'consent';
          step5(t('error.CONSENT_OUTDATED'));
          return;
        }
        if (err instanceof ApiError && err.code === 'INVALID_BRANCH') {
          config = await api('GET', `/me/registration-form?locale=${lang}`); usePack(config.consentPack ?? null);
          state.branchId = null;
          state.idempotencyKey = newIdempotencyKey();
        }
        if (err instanceof ApiError && err.code === 'PATIENT_DETAILS_DIFFER') {
          // A real validation error: name the details that differ and offer the patient step to fix them.
          const label = { firstName: t('reg.firstName'), lastName: t('reg.lastName'), dateOfBirth: t('reg.dob'), gender: t('reg.gender') };
          const fields = (err.details?.fields || []).map((f) => label[f] || f).join(lang === 'ar' ? '، ' : ', ');
          mount(status, alertBox('error', t('error.PATIENT_DETAILS_DIFFER.title'), t('error.PATIENT_DETAILS_DIFFER', { fields }),
            h('p', { class: 'p-mt-s' }, h('button', { type: 'button', class: 'p-btn p-btn--ghost', onclick: () => show('patient') }, t('reg.editPatient')))));
          status.scrollIntoView({ block: 'center' });
          return;
        }
        mount(status, alertBox('error', errorMessage(err)));
        status.scrollIntoView({ block: 'center' });
      }
    });
    shell(t('reg.review'), f, null, { isReview: true });
  }

  const VIEWS = { notice: stepNotice, who: step1, patient: step2, contact: step3, collection: step4, consent: () => step5(), questionnaire: stepQuestionnaire, lifestyle: stepLifestyle, review };
  function show(step) {
    state.step = step;
    VIEWS[step]();
    saveDraft();
  }

  // ---- Unfinished order: encrypted server-side draft (pack mode), never the URL or browser storage -------
  const DRAFT_KEYS = ['step', 'relationship', 'patient', 'contact', 'saveToProfile', 'branchId', 'collectionMethod', 'homeKitHandover', 'pack', 'q', 'noticeRead', 'savedPersonId', 'idempotencyKey'];
  function saveDraft() {
    if (!packMode() || !state.dirty || state.submitted) return;
    const data = Object.fromEntries(DRAFT_KEYS.map((k) => [k, state[k]]));
    api('PUT', '/me/order-draft', { data: { v: 1, packId: config.consentPack.id, ...data } }).catch(() => {});
  }
  function restore(d) {
    for (const k of DRAFT_KEYS) if (k in d && k !== 'step') state[k] = d[k];
    // A newer consent pack means the earlier signature is not valid for it: sign again.
    if (d.packId !== config.consentPack.id || state.pack?.packVersionId !== config.consentPack.id) state.pack = null;
    const branches = directoryMode ? config.directory : config.branches;
    if (state.branchId && !branches.some((b) => b.id === state.branchId)) state.branchId = null;
    state.dirty = true;
    const order = PACK_STEPS.indexOf(d.step) >= 0 ? d.step : 'notice';
    // Resume at the saved step, but never past the first incomplete one.
    const firstGap = !state.noticeRead ? 'notice' : !state.relationship ? 'who' : !state.patient.firstName ? 'patient' : !state.contact.fullName ? 'contact'
      : !collectionDone() ? 'collection' : !state.pack ? 'consent' : !requiredDone() ? 'questionnaire' : null;
    show(firstGap && PACK_STEPS.indexOf(firstGap) < PACK_STEPS.indexOf(order) ? firstGap : order);
  }

  if (packMode()) {
    let draft = null;
    try { draft = (await api('GET', '/me/order-draft')).draft; } catch { draft = null; }
    if (draft?.data?.v === 1) {
      const resume = h('button', { type: 'button', class: 'p-btn p-btn--dark' }, t('orders.draft.resume'));
      const fresh = h('button', { type: 'button', class: 'p-btn p-btn--ghost' }, t('orders.draft.startAgain'));
      resume.addEventListener('click', () => restore(draft.data));
      fresh.addEventListener('click', async () => { setBusy(fresh, true); try { await api('DELETE', '/me/order-draft'); } catch { /* starts fresh anyway */ } show('notice'); });
      mount(container, h('h1', { class: 'p-h1', id: 'page-title', tabindex: '-1' }, t('reg.title')),
        h('div', { class: 'p-card' }, alertBox('info', t('orders.draft.title'), t('orders.draft.body', { date: formatDate(draft.updatedAt.slice(0, 10)) })),
          h('div', { class: 'p-actions p-actions--split' }, fresh, resume)));
      document.getElementById('page-title').focus();
      return;
    }
  }
  show(STEPS[0]);
}
