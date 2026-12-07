// Phase 9 Milestone 4 correction (restricted pilot, synthetic data only): the Part C customer questionnaire
// inside the order wizard. Section 1 (required) + current residential location (r2-2) + section 2 (optional Q1–Q10).
// Exact source wording comes from the API (consent pack); nothing is preselected; answers stay in memory and in the
// encrypted server-side draft only (never in the URL or browser storage).
import { h, mount, nextId } from '../core/dom.js';
import { lang, t } from '../core/i18n.js';
import { alertBox, choiceGroup, field, validate } from '../core/ui.js';
import { tx } from './consent-pack.js';

const OTHER = '__other';
const toAscii = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const fold = (s) => String(s).normalize('NFKD').replace(/[̀-ًͯ-ْ]/g, '').toLocaleLowerCase(lang);

let names = null;
function countryName(code) {
  try { names ??= new Intl.DisplayNames([lang], { type: 'region' }); return names.of(code) ?? code; } catch { return code; }
}

/** A labelled <select> with an optional search box that filters its options; same error contract as field(). */
function selectField({ label, name, hint, search = false, required = true }) {
  const id = nextId(name);
  const errorId = `${id}-error`;
  const hintId = hint ? `${id}-hint` : null;
  const select = h('select', { class: 'p-input', id, 'aria-required': required ? 'true' : undefined, 'aria-describedby': hintId || undefined });
  const error = h('p', { class: 'p-error', id: errorId, hidden: true });
  const filter = search ? h('input', { class: 'p-input p-mt-s', type: 'search', autocomplete: 'off', 'aria-label': `${t('pack.res.search')}: ${label}`, placeholder: t('pack.res.search') }) : null;
  let all = [];
  let placeholder = '';
  const draw = () => {
    const keep = select.value;
    const q = filter ? fold(filter.value.trim()) : '';
    const shown = q ? all.filter((o) => o.always || fold(o.label).includes(q) || fold(o.alt ?? '').includes(q) || o.value === keep) : all;
    mount(select, h('option', { value: '' }, placeholder), shown.map((o) => h('option', { value: o.value, selected: o.value === keep || undefined }, o.label)));
    select.value = shown.some((o) => o.value === keep) ? keep : '';
  };
  filter?.addEventListener('input', draw);
  const f = {
    wrap: h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: id }, label), hint ? h('p', { class: 'p-hint', id: hintId }, hint) : null, select, filter, error),
    input: select, error, label,
    get value() { return select.value || null; },
    set(options, value, ph) { all = options; placeholder = ph; if (filter) filter.value = ''; select.value = ''; draw(); select.value = value && options.some((o) => o.value === value) ? value : ''; },
    setError(msg) { error.textContent = msg; error.hidden = false; select.setAttribute('aria-invalid', 'true'); select.setAttribute('aria-describedby', [hintId, errorId].filter(Boolean).join(' ')); },
    clearError() { error.hidden = true; error.textContent = ''; select.removeAttribute('aria-invalid'); select.setAttribute('aria-describedby', hintId || ''); },
  };
  select.addEventListener('change', () => f.clearError());
  return f;
}

/** Text shown for a stored or in-progress residence (review page). District included for the customer. */
export function residenceSummary(geo, r) {
  if (!r?.country) return '';
  const region = r.country === 'SA' ? geo.saRegions.find((x) => x.id === r.regionId) : null;
  const city = region?.cities.find((c) => c.id === r.cityId);
  const pick = (o) => (lang === 'ar' ? o.ar : o.en);
  return [r.district, city ? pick(city) : r.cityText, region ? pick(region) : r.regionText, countryName(r.country)].filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
}

/**
 * Current residential location of the person tested, plus the ONE home postal code (Part C §1 item 5, reused here,
 * never duplicated). Saudi Arabia: region (13, ISO 3166-2) → city (filtered; "Other city" lets the customer type it)
 * → optional district (free text: no verified district directory). Other countries: state/region and city as text.
 */
export function residenceFields(pack, saved) {
  const geo = pack.geo;
  const R = pack.questionnaire.residence;
  const postalItem = pack.questionnaire.section1.items.find((i) => i.key === 'postal_code');
  const r0 = saved?.residence ?? {};
  const summary = h('div');

  // Owner correction (1 Dec 2026): no separate search inputs for Country and City (the lists remain, with "Other city").
  const country = selectField({ label: tx(R.fields.country), name: 'res-country' });
  const sorted = geo.countries.filter((c) => c !== 'SA').map((c) => ({ value: c, label: countryName(c), alt: c })).sort((a, b) => a.label.localeCompare(b.label, lang));
  country.set([{ value: 'SA', label: countryName('SA'), alt: 'SA Saudi KSA السعودية', always: true }, ...sorted], r0.country ?? 'SA', t('pack.res.chooseCountry'));

  const region = selectField({ label: tx(R.fields.region), name: 'res-region' });
  const city = selectField({ label: tx(R.fields.city), name: 'res-city', hint: t('pack.res.cityHint') });
  const otherCity = field({ label: t('pack.res.otherCity'), name: 'res-city-other', value: r0.cityId ? '' : (r0.cityText ?? ''), maxlength: 100, autocomplete: 'off' });
  const regionText = field({ label: t('pack.res.regionText'), name: 'res-region-text', value: r0.regionText ?? '', maxlength: 100, required: false, autocomplete: 'address-level1' });
  const cityText = field({ label: tx(R.fields.city), name: 'res-city-text', value: r0.country !== 'SA' ? (r0.cityText ?? '') : '', maxlength: 100, autocomplete: 'address-level2' });
  const district = field({ label: tx(R.fields.district), name: 'res-district', value: r0.district ?? '', maxlength: 100, required: false, autocomplete: 'off', hint: t('pack.res.districtHint') });
  // 7 Dec 2026 (owner): the home postal code is optional in every country (checked only when entered).
  const postal = field({ label: tx(postalItem.text), name: 'postal-code', value: saved?.postalCode ?? '', inputmode: 'numeric', maxlength: 12, autocomplete: 'postal-code', dir: 'ltr', required: false });
  const postalLabel = postal.wrap.querySelector('label');

  const saBox = h('div', {}, region.wrap, city.wrap, otherCity.wrap);
  const foreignBox = h('div', {}, alertBox('info', null, t('pack.res.foreignNote')), regionText.wrap, cityText.wrap);
  const pick = (o) => (lang === 'ar' ? o.ar : o.en);
  const drawCities = (value) => {
    const reg = geo.saRegions.find((x) => x.id === region.value);
    city.set(reg ? [...reg.cities.map((c) => ({ value: c.id, label: pick(c), alt: `${c.en} ${c.ar}` })).sort((a, b) => a.label.localeCompare(b.label, lang)),
      { value: OTHER, label: t('pack.res.otherCityOption'), always: true }] : [], value, reg ? t('pack.res.chooseCity') : t('pack.res.chooseRegionFirst'));
    city.input.disabled = !reg;
    otherCity.wrap.hidden = city.value !== OTHER;
  };
  const drawCountry = () => {
    const sa = country.value === 'SA';
    saBox.hidden = !sa;
    foreignBox.hidden = sa || !country.value;
    postalLabel.textContent = `${sa ? tx(postalItem.text) : tx(R.fields.postalCode)} ${t('pack.res.optional')}`;
    postal.input.inputMode = sa ? 'numeric' : 'text';
    postal.input.removeAttribute('required');
  };
  region.set(geo.saRegions.map((x) => ({ value: x.id, label: pick(x) })).sort((a, b) => a.label.localeCompare(b.label, lang)), r0.country === 'SA' ? r0.regionId : null, t('pack.res.chooseRegion'));
  drawCities(r0.country === 'SA' ? (r0.cityId ?? (r0.cityText ? OTHER : null)) : null);
  if (r0.country === 'SA' && !r0.cityId && r0.cityText) otherCity.input.value = r0.cityText;
  drawCountry();
  // Incompatible selections are cleared: a new country resets region/city; a new region resets the city.
  country.input.addEventListener('change', () => { region.input.value = ''; drawCities(null); regionText.input.value = ''; cityText.input.value = ''; drawCountry(); });
  region.input.addEventListener('change', () => drawCities(null));
  city.input.addEventListener('change', () => { otherCity.wrap.hidden = city.value !== OTHER; if (city.value === OTHER) otherCity.input.focus(); });

  const wrap = h('section', { class: 'p-mt-l', 'aria-labelledby': 'res-title' },
    h('h3', { class: 'p-h3', id: 'res-title' }, tx(R.title)),
    h('p', { class: 'p-muted p-small' }, tx(R.intro)),
    summary, h('div', { class: 'p-mt-m' }, country.wrap), saBox, foreignBox, district.wrap, postal.wrap);

  const clean = (s) => s.normalize('NFC').trim().replace(/\s+/g, ' ');
  return {
    wrap,
    checks() {
      const sa = country.value === 'SA';
      const pc = toAscii(postal.input.value).trim();
      return [
        [country, country.value ? null : t('pack.res.v.country')],
        ...(sa ? [
          [region, region.value ? null : t('pack.res.v.region')],
          [city, city.value ? null : t('pack.res.v.city')],
          ...(city.value === OTHER ? [[otherCity, clean(otherCity.input.value).length >= 2 ? null : t('pack.res.v.otherCity')]] : []),
          [postal, !pc || /^\d{5}$/.test(pc.replace(/\s/g, '')) ? null : t('pack.v.postal')],
        ] : country.value ? [
          [cityText, clean(cityText.input.value).length >= 2 ? null : t('pack.res.v.cityText')],
          [postal, !pc || /^[A-Za-z0-9][A-Za-z0-9 -]{0,10}[A-Za-z0-9]$/.test(pc) ? null : t('pack.res.v.postalForeign')],
        ] : []),
      ];
    },
    value() {
      const sa = country.value === 'SA';
      const pc = toAscii(postal.input.value).trim();
      return {
        residence: sa
          ? { country: 'SA', regionId: region.value, regionText: null, cityId: city.value === OTHER ? null : city.value, cityText: city.value === OTHER ? clean(otherCity.input.value) : null, district: clean(district.input.value) || null }
          : { country: country.value, regionId: null, regionText: clean(regionText.input.value) || null, cityId: null, cityText: clean(cityText.input.value), district: clean(district.input.value) || null },
        postalCode: sa ? pc.replace(/\s/g, '') : pc.toUpperCase().replace(/\s+/g, ' '),
      };
    },
    /** Fills the fields from a saved residence (reuse from the person's previous order; customer confirms or corrects). */
    prefill(res, postalCode) {
      if (!res?.country) return;
      country.set([{ value: 'SA', label: countryName('SA'), alt: 'SA Saudi KSA السعودية', always: true }, ...sorted], res.country, t('pack.res.chooseCountry'));
      drawCountry();
      if (res.country === 'SA') {
        region.input.value = res.regionId ?? '';
        drawCities(res.cityId ?? (res.cityText ? OTHER : null));
        otherCity.input.value = res.cityId ? '' : (res.cityText ?? '');
      } else { regionText.input.value = res.regionText ?? ''; cityText.input.value = res.cityText ?? ''; }
      district.input.value = res.district ?? '';
      if (postalCode) postal.input.value = postalCode;
    },
  };
}

/** Approved v1.0: the home postal code is item 5 of section 1 (no residence section). Optional since 7 Dec 2026 (owner). */
function postalOnly(pack, saved) {
  const postalItem = pack.questionnaire.section1.items.find((i) => i.key === 'postal_code');
  const postal = field({ label: `5. ${tx(postalItem.text)} ${t('pack.res.optional')}`, name: 'postal-code', value: saved?.postalCode ?? '', inputmode: 'numeric', maxlength: 12, autocomplete: 'postal-code', dir: 'ltr', required: false });
  return {
    wrap: h('div', { class: 'p-mt-m' }, postal.wrap),
    checks() {
      const pc = toAscii(postal.input.value).trim().replace(/\s/g, '');
      return [[postal, !pc || /^\d{5}$/.test(pc) ? null : t('pack.v.postal')]];
    },
    value() { return { residence: null, postalCode: toAscii(postal.input.value).trim().replace(/\s/g, '') }; },
    prefill() {},
  };
}

/**
 * Section 1 (required). Items filled from the record (Kit ID, gender, birth month/year, collection date) and the
 * staff item (area of collection) are shown read-only with where they come from; the customer answers the home
 * postal code (in the residence block), hair treatments (4 weeks) and hair products (48 hours).
 * ctx: { gender, birthText, method }.
 */
export function requiredQuestionnaire(pack, saved, ctx) {
  const q = pack.questionnaire;
  const s1 = q.section1;
  const item = (k) => s1.items.find((i) => i.key === k);
  const cur = saved?.sample ?? {};
  // The r2 draft adds a residence section holding the postal code; the approved v1.0 asks only for the postal code.
  const withResidence = Boolean(q.residence);

  const auto = h('dl', { class: 'p-dl p-mt-s' },
    h('dt', {}, `1. ${tx(item('kit_id').text)}`), h('dd', {}, ctx.method === 'home_kit' ? t('pack.q.kitAutoHome') : t('pack.q.kitAuto')),
    h('dt', {}, `2. ${tx(item('gender').text)}`), h('dd', {}, ctx.gender ? t(`reg.gender.${ctx.gender}`) : '—', ' ', h('span', { class: 'p-muted p-small' }, t('pack.q.fromProfile'))),
    h('dt', {}, `3. ${withResidence ? t('pack.q.birthMonthYear') : tx(item('date_of_birth').text)}`), h('dd', {}, ctx.birthText, ' ', h('span', { class: 'p-muted p-small' }, t('pack.q.fromProfile'))),
    h('dt', {}, `4. ${tx(item('collection_date').text)}`), h('dd', {}, t('pack.q.collectionDateAuto')),
    h('dt', {}, `8. ${tx(item('collection_area').text)}`), h('dd', {}, ctx.method === 'home_kit' ? t('pack.q.areaHomeKit') : t('pack.q.areaAuto')));

  const residence = withResidence ? residenceFields(pack, { residence: saved?.residence, postalCode: cur.postalCode }) : postalOnly(pack, { postalCode: cur.postalCode });

  const treat = choiceGroup({
    legend: `6. ${tx(item('hair_treatments_4w').text)} ${t('pack.q.requiredMark')}`, name: 'treat', inline: true, value: cur.hairTreatments4w?.answer ?? null,
    options: [{ value: 'no', label: tx(s1.treatmentOptions.no) }, { value: 'yes', label: tx(s1.treatmentOptions.yes) }],
  });
  const kinds = s1.treatmentOptions.kinds.map((k) => {
    const id = nextId(k.value);
    const input = h('input', { type: 'checkbox', id, value: k.value, checked: cur.hairTreatments4w?.kinds?.includes(k.value) || undefined });
    return { input, wrap: h('label', { class: 'p-check', for: id }, input, h('span', {}, tx(k.text))) };
  });
  const kindError = h('p', { class: 'p-error', hidden: true });
  const kindBox = h('fieldset', { class: 'p-mt-s', hidden: treat.value !== 'yes' }, h('legend', { class: 'p-small' }, t('pack.q.treatKindsLegend')),
    h('div', { class: 'p-choices p-choices--inline' }, kinds.map((k) => k.wrap)), kindError);
  const kindField = { input: kinds[0].input, label: t('pack.q.treatKinds'), setError(m) { kindError.textContent = m; kindError.hidden = false; }, clearError() { kindError.hidden = true; } };
  // Hidden checkboxes are cleared so a "No" answer never carries treatment kinds.
  treat.onChange((v) => { treat.clearError(); kindBox.hidden = v !== 'yes'; if (v !== 'yes') kinds.forEach((k) => { k.input.checked = false; }); });

  const productsItem = item('hair_products_48h');
  const products = choiceGroup({ legend: `7. ${tx(productsItem.text)} ${t('pack.q.requiredMark')}`, name: 'products48', value: cur.hairProducts48h ?? null, options: productsItem.options.map((o) => ({ value: o.value, label: tx(o.text) })) });
  const productsNote = h('div', { class: 'p-mt-s', 'aria-live': 'polite' });
  const drawProducts = (v) => mount(productsNote, v === 'yes' ? alertBox('warning', t('pack.q.products48Title'), t('pack.q.products48Order')) : null);
  products.onChange((v) => { products.clearError(); drawProducts(v); });
  drawProducts(products.value);

  const wrap = h('div', {},
    h('h3', { class: 'p-h3' }, tx(s1.title)),
    h('p', { class: 'p-muted p-small' }, tx(s1.intro)),
    h('h4', { class: 'p-h3 p-mt-m' }, t('pack.q.autoTitle')),
    h('p', { class: 'p-small p-muted' }, t('pack.q.autoLead')),
    auto,
    residence.wrap,
    withResidence ? h('p', { class: 'p-hint' }, t('pack.q.postalIsItem5')) : null,
    h('div', { class: 'p-mt-l' }, treat.wrap), kindBox,
    h('div', { class: 'p-mt-m' }, products.wrap), productsNote);

  return {
    wrap,
    prefillResidence: residence.prefill,
    check(summary) {
      const chosen = kinds.filter((k) => k.input.checked);
      return validate(summary, [
        ...residence.checks(),
        [treat, treat.value ? null : t('v.requiredChoice')],
        [kindField, treat.value !== 'yes' || chosen.length ? null : t('pack.v.treatKinds')],
        [products, products.value ? null : t('v.requiredChoice')],
      ]);
    },
    value() {
      const r = residence.value();
      const chosen = kinds.filter((k) => k.input.checked).map((k) => k.input.value);
      return {
        residence: r.residence,
        sample: { postalCode: r.postalCode, hairTreatments4w: treat.value === 'yes' ? { answer: 'yes', kinds: chosen } : { answer: 'no' }, hairProducts48h: products.value },
      };
    },
  };
}

/**
 * Section 2 (optional) Q1–Q10: nothing preselected; each question can be left unanswered or cleared again.
 * Returns { wrap, value() -> { Q1: value|null, … } }.
 */
export function lifestyleQuestionnaire(pack, saved) {
  const s2 = pack.questionnaire.section2;
  const groups = s2.items.map((it) => {
    const g = choiceGroup({ legend: `${it.key.replace('Q', lang === 'ar' ? 'س' : 'Q')}. ${tx(it.text)} ${t('pack.q.optionalMark')}`, name: `life-${it.key}`, value: saved?.[it.key] ?? null, options: it.options.map((o) => ({ value: o.value, label: tx(o.text) })) });
    g.key = it.key;
    const clear = h('button', { type: 'button', class: 'p-linkbtn p-small', hidden: !g.value }, t('pack.q.clearAnswer'));
    clear.addEventListener('click', () => { g.wrap.querySelectorAll('input').forEach((i) => { i.checked = false; }); clear.hidden = true; g.wrap.querySelector('input')?.focus(); });
    g.onChange((v) => { clear.hidden = !v; });
    g.box = h('div', { class: 'p-mt-m' }, g.wrap, clear);
    return g;
  });
  const wrap = h('div', {},
    h('h3', { class: 'p-h3' }, tx(s2.title)),
    h('p', { class: 'p-muted p-small' }, tx(s2.intro)),
    alertBox('info', null, t('pack.q.optionalLead')),
    groups.map((g) => g.box),
    h('p', { class: 'p-muted p-small p-mt-m' }, tx(pack.questionnaire.closing)));
  return { wrap, value: () => Object.fromEntries(groups.map((g) => [g.key, g.value])) };
}

/** Answered / unanswered count for the review page. */
export function lifestyleStatus(life, skipped) {
  if (skipped || !life) return { state: 'skipped', answered: 0 };
  const answered = Object.values(life).filter(Boolean).length;
  return { state: answered === 0 ? 'skipped' : answered === Object.keys(life).length ? 'completed' : 'partial', answered };
}
