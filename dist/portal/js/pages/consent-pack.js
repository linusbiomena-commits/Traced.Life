// Phase 9 Milestone 2 (restricted pilot): customer consent pack LBM-TRC-CON-001, DRAFT revision r1.
// Renders the pack text exactly as served by the API (Part A notice, Part B consent form, Part C questionnaire),
// in the page language. Never preselects an optional choice.
import { api } from '../core/api.js';
import { h, mount, nextId } from '../core/dom.js';
import { formatDateTime, lang, t } from '../core/i18n.js';
import { alertBox, choiceGroup, errorMessage, field, setBusy, validate } from '../core/ui.js';

/** Picks the page language from a bilingual text { en, ar }. */
export const tx = (o) => (o ? (lang === 'ar' ? o.ar : o.en) : '');

export function draftBanner(pack) {
  return alertBox('warning', t('pack.draftTitle', { v: pack.version }), t('pack.draftBody', { source: pack.sourceVersion }));
}

/** Part A, block by block (headings, numbered paragraphs, lettered lists, tables). */
export function renderNotice(notice) {
  const out = [];
  for (const b of notice.blocks) {
    if (b.kind === 'heading') out.push(h('h3', { class: 'p-h3 p-mt-m' }, tx(b.text)));
    else if (b.kind === 'para') out.push(h('p', { class: 'p-mt-s' }, b.num ? h('strong', {}, `${lang === 'ar' ? b.numAr : b.num} `) : null, tx(b.text)));
    else if (b.kind === 'list') out.push(h('ul', { class: 'p-pack-list p-mt-s' }, b.items.map((i) => h('li', {}, h('span', { class: 'p-pack-label' }, lang === 'ar' ? i.labelAr : i.label), ' ', tx(i.text)))));
    else if (b.kind === 'table') {
      out.push(h('div', { class: 'p-table-wrap p-mt-s' }, h('table', { class: 'p-table' },
        h('thead', {}, h('tr', {}, b.head.map((c) => h('th', { scope: 'col' }, tx(c))))),
        h('tbody', {}, b.rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, tx(c)))))))));
    }
  }
  return out;
}

/** The privacy notice in a collapsible panel with a print button ("keep a copy"). */
export function noticePanel(pack, { open = false } = {}) {
  const body = h('div', { class: 'p-consent-text p-pack-notice', tabindex: '0', role: 'region', 'aria-label': tx(pack.privacyNotice.title) }, renderNotice(pack.privacyNotice));
  const print = h('button', { type: 'button', class: 'p-linkbtn' }, t('pack.printNotice'));
  print.addEventListener('click', () => {
    const w = window.open('', '_blank', 'noopener=no');
    if (!w) return;
    w.document.title = tx(pack.privacyNotice.title);
    w.document.documentElement.lang = lang;
    w.document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    w.document.body.append(h('p', {}, t('pack.draftTitle', { v: pack.version })), h('h1', {}, tx(pack.privacyNotice.title)), ...renderNotice(pack.privacyNotice).map((n) => n.cloneNode(true)));
    w.print();
  });
  return h('details', { class: 'p-pack-details', open: open || undefined },
    h('summary', {}, tx(pack.privacyNotice.title)),
    h('p', { class: 'p-muted p-small p-mt-s' }, t('pack.arabicPrevails')),
    body, h('div', { class: 'p-actions' }, print));
}

/**
 * Registration step: key facts, privacy notice, C1-C4, O1-O3 (Yes/No, nothing preselected), the declaration,
 * the guardian section (customer under 18 or a dependent) and a typed-name signature.
 * `ctx`: { relationship, ageYears, signerName }. Returns { wrap, check(summary) -> boolean, value() }.
 */
export function packConsentStep(pack, saved, ctx) {
  const form = pack.consentForm;
  const isGuardian = ctx.relationship !== 'self';
  const minor = ctx.ageYears < 18;
  const childAge = ctx.ageYears >= pack.childAgreementAge;

  const required = form.required.map((c) => {
    const id = nextId(c.key);
    const input = h('input', { type: 'checkbox', id, checked: saved?.required ? true : undefined, 'aria-describedby': `${id}-e` });
    const error = h('p', { class: 'p-error', id: `${id}-e`, hidden: true });
    const f = {
      key: c.key, input, error, label: `${c.key} ${tx(c.title)}`,
      setError(m) { error.textContent = m; error.hidden = false; input.setAttribute('aria-invalid', 'true'); },
      clearError() { error.hidden = true; input.removeAttribute('aria-invalid'); },
    };
    input.addEventListener('change', () => f.clearError());
    f.wrap = h('div', { class: 'p-consent' },
      h('h4', { class: 'p-h3' }, `${c.key} · ${tx(c.title)}`),
      h('label', { class: 'p-check', for: id }, input, h('span', {}, tx(c.text))), error);
    return f;
  });

  const optional = form.optional.map((o) => {
    const g = choiceGroup({
      legend: `${o.key} · ${tx(o.title)}`, name: `opt-${o.key}`, inline: true,
      value: saved?.optional ? (saved.optional[o.key] ? 'yes' : 'no') : null,
      options: [{ value: 'yes', label: tx(form.yes) }, { value: 'no', label: tx(form.no) }],
    });
    g.key = o.key;
    g.wrap.insertBefore(h('p', { class: 'p-small p-mt-s' }, tx(o.text)), g.wrap.children[1]);
    return g;
  });

  const declId = nextId('decl');
  const declInput = h('input', { type: 'checkbox', id: declId, checked: saved?.declaration ? true : undefined, 'aria-describedby': `${declId}-e` });
  const declError = h('p', { class: 'p-error', id: `${declId}-e`, hidden: true });
  const declaration = {
    input: declInput, error: declError, label: tx(form.declarationTitle),
    setError(m) { declError.textContent = m; declError.hidden = false; declInput.setAttribute('aria-invalid', 'true'); },
    clearError() { declError.hidden = true; declInput.removeAttribute('aria-invalid'); },
  };
  declInput.addEventListener('change', () => declaration.clearError());

  let relationship = null;
  let childAgreement = null;
  if (isGuardian) {
    relationship = choiceGroup({
      legend: t('pack.guardianRelationship'), name: 'guardian-rel', value: saved?.guardian?.relationship ?? null,
      options: form.guardianRelationships.map((r) => ({ value: r.value, label: tx(r.text) })),
    });
    if (minor) {
      childAgreement = choiceGroup({
        legend: tx(form.childAgreement.text), name: 'child-agree', value: saved?.guardian?.childAgreement ?? null,
        options: childAge ? [{ value: 'yes', label: tx(form.childAgreement.yes) }] : [{ value: 'not_applicable', label: tx(form.childAgreement.notApplicable) }],
      });
    }
  }

  const sign = field({ label: t('pack.signLabel'), name: 'signature', value: saved?.signatureName ?? '', maxlength: 200, autocomplete: 'off', hint: t('pack.signHint', { name: ctx.signerName }) });

  const wrap = h('div', {},
    draftBanner(pack),
    h('h2', { class: 'p-h2 p-mt-m' }, tx(form.title)),
    h('p', { class: 'p-muted' }, tx(form.intro)),
    h('h3', { class: 'p-h3 p-mt-m' }, tx(form.keyFactsTitle)),
    h('ul', { class: 'p-pack-list p-mt-s' }, form.keyFacts.map((k) => h('li', {}, h('span', { class: 'p-pack-label' }, lang === 'ar' ? k.labelAr : k.label), ' ', tx(k.text)))),
    h('div', { class: 'p-mt-m' }, noticePanel(pack)),
    h('h3', { class: 'p-h3 p-mt-m' }, tx(form.requiredTitle)),
    h('p', { class: 'p-muted p-small' }, tx(form.requiredIntro)),
    required.map((r) => r.wrap),
    h('h3', { class: 'p-h3 p-mt-m' }, tx(form.optionalTitle)),
    h('p', { class: 'p-muted p-small' }, tx(form.optionalIntro)),
    optional.map((o) => h('div', { class: 'p-mt-m' }, o.wrap)),
    h('h3', { class: 'p-h3 p-mt-m' }, tx(form.declarationTitle)),
    h('ol', { class: 'p-pack-list p-mt-s' }, form.declaration.map((d) => h('li', { value: d.num }, tx(d.text)))),
    h('label', { class: 'p-check p-mt-s', for: declId }, declInput, h('span', {}, t('pack.declarationAccept'))), declError,
    isGuardian ? h('div', { class: 'p-mt-m' },
      h('h3', { class: 'p-h3' }, tx(form.guardianTitle)),
      h('p', { class: 'p-small p-mt-s' }, tx(form.guardianText)),
      h('div', { class: 'p-mt-m' }, relationship.wrap),
      childAgreement ? h('div', { class: 'p-mt-m' }, childAgreement.wrap) : null,
      h('p', { class: 'p-muted p-small p-mt-s' }, t('pack.guardianIdNote'))) : null,
    h('div', { class: 'p-mt-m' }, sign.wrap));

  const fold = (s) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
  return {
    wrap,
    check(summary) {
      return validate(summary, [
        ...required.map((r) => [r, r.input.checked ? null : t('pack.v.required')]),
        ...optional.map((o) => [o, o.value ? null : t('pack.v.choose')]),
        [declaration, declInput.checked ? null : t('pack.v.declaration')],
        ...(relationship ? [[relationship, relationship.value ? null : t('v.requiredChoice')]] : []),
        ...(childAgreement ? [[childAgreement, childAgreement.value ? null : (childAge ? t('pack.v.childAgreement') : t('v.requiredChoice'))]] : []),
        [sign, fold(sign.input.value) === fold(ctx.signerName) ? null : t('pack.v.signature', { name: ctx.signerName })],
      ]);
    },
    value() {
      return {
        packVersionId: pack.id, contentSha256: pack.contentSha256,
        required: { C1: true, C2: true, C3: true, C4: true },
        optional: Object.fromEntries(optional.map((o) => [o.key, o.value === 'yes'])),
        declaration: true,
        signatureName: sign.input.value.trim().replace(/\s+/g, ' '),
        guardian: isGuardian ? { relationship: relationship.value, childAgreement: childAgreement ? childAgreement.value : null } : null,
      };
    },
  };
}

/** Review rows for the consent step. */
export function packReviewRows(pack, v) {
  const f = pack.consentForm;
  return [
    [t('pack.version'), `${pack.reference} ${pack.version} (${t('pack.draft')})`],
    ...f.required.map((c) => [`${c.key} · ${tx(c.title)}`, t('reg.accepted')]),
    ...f.optional.map((o) => [`${o.key} · ${tx(o.title)}`, v.optional[o.key] ? tx(f.yes) : tx(f.no)]),
    [tx(f.declarationTitle), t('reg.accepted')],
    ...(v.guardian ? [[t('pack.guardianRelationship'), tx(f.guardianRelationships.find((r) => r.value === v.guardian.relationship)?.text)]] : []),
    [t('pack.signLabel'), v.signatureName],
  ];
}

// ---- Registration detail: consent card and questionnaire --------------------------------------------

const ITEMS = ['C1', 'C2', 'C3', 'C4', 'O1', 'O2', 'O3'];

export async function consentCard(regId, pack) {
  const holder = h('div', {}, h('p', { class: 'p-muted' }, t('app.loading')));
  const status = h('div', { 'aria-live': 'polite' });
  const draw = ({ consent, checks }) => {
    const f = pack.consentForm;
    const title = (k) => tx((k.startsWith('C') ? f.required : f.optional).find((x) => x.key === k)?.title);
    const rows = ITEMS.map((k) => {
      const it = consent.items[k];
      const label = k.startsWith('C') ? (it.value ? t('pack.inForce') : t('pack.withdrawn')) : (it.value ? tx(f.yes) : tx(f.no));
      let action = null;
      if (k.startsWith('O')) {
        const b = h('button', { type: 'button', class: 'p-linkbtn' }, it.value ? t('pack.changeToNo') : t('pack.changeToYes'));
        b.addEventListener('click', () => change(k, !it.value, false, b));
        action = b;
      } else if (it.value) {
        const b = h('button', { type: 'button', class: 'p-linkbtn' }, t('pack.withdraw'));
        const confirm = h('button', { type: 'button', class: 'p-btn p-btn--dark', hidden: true }, t('pack.withdrawConfirm'));
        b.addEventListener('click', () => { b.hidden = true; confirm.hidden = false; confirm.focus(); });
        confirm.addEventListener('click', () => change(k, false, true, confirm));
        action = h('span', {}, b, confirm);
      }
      return h('li', { class: 'p-item' },
        h('div', {}, h('p', { class: 'p-item__title' }, `${k} · ${title(k)}`),
          h('p', { class: 'p-item__meta' }, h('span', {}, label), it.changedAt ? h('span', {}, t('pack.changedOn', { date: formatDateTime(it.changedAt) })) : null)),
        action);
    });
    mount(holder,
      draftBanner(pack),
      h('dl', { class: 'p-dl' },
        h('dt', {}, t('pack.version')), h('dd', {}, `${consent.packReference} ${consent.packVersion}`),
        h('dt', {}, t('pack.signedOn')), h('dd', {}, formatDateTime(consent.signedAt)),
        h('dt', {}, t('pack.signLabel')), h('dd', {}, consent.signer.name),
        consent.customerId ? [h('dt', {}, t('dash.customerId')), h('dd', { class: 'p-ltr' }, consent.customerId)] : null),
      checks.consent === 'withdrawn' ? alertBox('warning', null, t('pack.withdrawnNote')) : null,
      h('ul', { class: 'p-list p-mt-m' }, rows),
      h('p', { class: 'p-muted p-small p-mt-s' }, t('pack.withdrawHelp')));
  };
  async function change(item, value, confirm, btn) {
    setBusy(btn, true);
    try {
      draw(await api('POST', `/me/registrations/${regId}/consent/changes`, { item, value, ...(confirm ? { confirm: true } : {}) }));
      mount(status, alertBox('success', t('pack.saved')));
    } catch (err) {
      setBusy(btn, false);
      mount(status, alertBox('error', errorMessage(err)));
    }
  }
  api('GET', `/me/registrations/${regId}/consent`).then(draw, (err) => mount(holder, alertBox('error', errorMessage(err))));
  return h('section', { class: 'p-card', 'aria-labelledby': 'pack-consent-title' },
    h('h2', { class: 'p-h2', id: 'pack-consent-title' }, t('pack.consentCard')), status, h('div', { class: 'p-mt-m' }, holder));
}

export function questionnaireCard(regId, pack) {
  const q = pack.questionnaire;
  const holder = h('div', {}, h('p', { class: 'p-muted' }, t('app.loading')));
  const status = h('div', { 'aria-live': 'polite' });

  function sampleForm(cur, editable) {
    const s1 = q.section1;
    const summary = h('div');
    const postal = field({ label: tx(s1.items.find((i) => i.key === 'postal_code').text), name: 'postal-code', value: cur?.postalCode ?? '', inputmode: 'numeric', maxlength: 10, autocomplete: 'postal-code', dir: 'ltr' });
    const treat = choiceGroup({
      legend: tx(s1.items.find((i) => i.key === 'hair_treatments_4w').text), name: 'treat', inline: true, value: cur?.hairTreatments4w?.answer ?? null,
      options: [{ value: 'no', label: tx(s1.treatmentOptions.no) }, { value: 'yes', label: tx(s1.treatmentOptions.yes) }],
    });
    const kinds = s1.treatmentOptions.kinds.map((k) => {
      const id = nextId(k.value);
      const input = h('input', { type: 'checkbox', id, value: k.value, checked: cur?.hairTreatments4w?.kinds?.includes(k.value) || undefined });
      return { input, wrap: h('label', { class: 'p-check', for: id }, input, h('span', {}, tx(k.text))) };
    });
    const kindError = h('p', { class: 'p-error', hidden: true });
    const kindBox = h('div', { class: 'p-choices p-choices--inline p-mt-s', hidden: treat.value !== 'yes' }, kinds.map((k) => k.wrap));
    const kindField = { input: kinds[0].input, label: t('pack.q.treatKinds'), setError(m) { kindError.textContent = m; kindError.hidden = false; }, clearError() { kindError.hidden = true; } };
    treat.onChange((v) => { kindBox.hidden = v !== 'yes'; });
    const productsItem = s1.items.find((i) => i.key === 'hair_products_48h');
    const products = choiceGroup({ legend: tx(productsItem.text), name: 'products48', value: cur?.hairProducts48h ?? null, options: productsItem.options.map((o) => ({ value: o.value, label: tx(o.text) })) });
    const save = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('pack.q.save'));
    const form = h('form', { novalidate: true }, summary,
      h('p', { class: 'p-muted p-small' }, tx(s1.intro)),
      h('p', { class: 'p-small p-mt-s' }, t('pack.q.fromRecord')),
      postal.wrap, h('div', { class: 'p-mt-m' }, treat.wrap), kindBox, kindError, h('div', { class: 'p-mt-m' }, products.wrap),
      editable ? h('div', { class: 'p-actions' }, save) : null);
    if (!editable) form.querySelectorAll('input').forEach((i) => { i.disabled = true; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const chosen = kinds.filter((k) => k.input.checked).map((k) => k.input.value);
      const digits = postal.input.value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\s/g, '');
      if (!validate(summary, [
        [postal, /^\d{5}$/.test(digits) ? null : t('pack.v.postal')],
        [treat, treat.value ? null : t('v.requiredChoice')],
        [kindField, treat.value !== 'yes' || chosen.length ? null : t('pack.v.treatKinds')],
        [products, products.value ? null : t('v.requiredChoice')],
      ])) return;
      setBusy(save, true, t('common.saving'));
      try {
        const res = await api('PUT', `/me/registrations/${regId}/questionnaire`, { section: 'sample', answers: {
          postalCode: digits, hairTreatments4w: treat.value === 'yes' ? { answer: 'yes', kinds: chosen } : { answer: 'no' }, hairProducts48h: products.value } });
        draw(res, true);
        mount(status, alertBox(res.checks.hairProducts48h ? 'warning' : 'success', res.checks.hairProducts48h ? t('pack.q.products48Warn') : t('pack.saved')));
      } catch (err) {
        setBusy(save, false);
        mount(status, alertBox('error', errorMessage(err)));
      }
    });
    return form;
  }

  function lifestyleForm(cur, editable) {
    const s2 = q.section2;
    const groups = s2.items.map((it) => {
      const g = choiceGroup({ legend: `${it.key}. ${tx(it.text)}`, name: `life-${it.key}`, value: cur?.[it.key] ?? null, options: it.options.map((o) => ({ value: o.value, label: tx(o.text) })) });
      g.key = it.key;
      return g;
    });
    const save = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('pack.q.save'));
    const form = h('form', { novalidate: true },
      h('p', { class: 'p-muted p-small' }, tx(s2.intro)),
      groups.map((g) => h('div', { class: 'p-mt-m' }, g.wrap)),
      editable ? h('div', { class: 'p-actions' }, save) : null,
      h('p', { class: 'p-muted p-small p-mt-m' }, tx(q.closing)));
    if (!editable) form.querySelectorAll('input').forEach((i) => { i.disabled = true; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      setBusy(save, true, t('common.saving'));
      try {
        const res = await api('PUT', `/me/registrations/${regId}/questionnaire`, { section: 'lifestyle', answers: Object.fromEntries(groups.map((g) => [g.key, g.value])) });
        draw(res, true);
        mount(status, alertBox('success', t('pack.saved')));
      } catch (err) {
        setBusy(save, false);
        mount(status, alertBox('error', errorMessage(err)));
      }
    });
    return form;
  }

  let editable = false;
  function draw(res, keepEditable) {
    if (!keepEditable) editable = res.editable;
    const sample = res.answers.sample;
    mount(holder,
      res.checks.sampleQuestionnaire === 'missing' ? alertBox('info', null, t('pack.q.sampleNeeded')) : null,
      res.checks.hairProducts48h ? alertBox('warning', null, t('pack.q.products48Warn')) : null,
      h('h3', { class: 'p-h3' }, tx(q.section1.title)),
      sampleForm(sample?.answers, editable),
      h('h3', { class: 'p-h3 p-mt-l' }, tx(q.section2.title)),
      lifestyleForm(res.answers.lifestyle?.answers, editable),
      editable ? null : h('p', { class: 'p-muted p-small p-mt-s' }, t('pack.q.locked')));
  }
  api('GET', `/me/registrations/${regId}/questionnaire`).then((r) => draw(r), (err) => mount(holder, alertBox('error', errorMessage(err))));
  return h('section', { class: 'p-card', 'aria-labelledby': 'pack-q-title' },
    h('h2', { class: 'p-h2', id: 'pack-q-title' }, tx(q.title)), status, h('div', { class: 'p-mt-m' }, holder));
}
