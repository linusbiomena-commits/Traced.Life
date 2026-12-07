// Three TRACED MENA service packages (owner's table, 1 Dec 2026). Owner, 7 Dec 2026: no public pricing — every price,
// price label, per-test price and the VAT statement were removed from the cards and the comparison table; no
// "contact for pricing" placeholder replaces them. Duo wording: "Two doctor reviews" / "One blood panel".
// Only what the owner's table lists is shown; "—" in the comparison means "not listed in this package".
export const PACKAGES = [
  {
    id: 'single',
    name: { en: 'Traced Single (Essential)', ar: 'تريسد الفردي (الأساسي)' },
    tests: { en: '1 test', ar: 'اختبار واحد' },
    frequency: { en: 'One test', ar: 'اختبار واحد' },
    includes: {
      en: ['One test', 'Branch or home collection', 'Full report', 'Arabic summary in the partner app'],
      ar: ['اختبار واحد.', 'جمع العينة في الفرع أو المنزل.', 'تقرير كامل.', 'ملخص باللغة العربية في تطبيق الشريك.'],
    },
    compare: { reviews: null, panels: null, coordinator: false },
  },
  {
    id: 'duo',
    name: { en: 'Traced Duo', ar: 'تريسد الثنائي' },
    tests: { en: '2 tests per year', ar: 'اختباران سنويًا' },
    frequency: { en: 'One test every six months', ar: 'اختبار كل ستة أشهر' },
    includes: {
      en: ['Two tests per year, one test every six months', 'Two doctor reviews', 'One blood panel'],
      ar: ['اختباران سنويًا، بمعدل اختبار كل ستة أشهر.', 'مراجعتان طبيتان.', 'مجموعة واحدة من فحوصات الدم.'],
    },
    compare: { reviews: { en: '2', ar: '2' }, panels: { en: '1', ar: '1' }, coordinator: false },
  },
  {
    id: 'care',
    name: { en: 'Traced Care Membership', ar: 'عضوية تريسد للرعاية' },
    tests: { en: '4 tests per year', ar: 'أربعة اختبارات سنويًا' },
    frequency: { en: 'Quarterly (one test every three months)', ar: 'كل ثلاثة أشهر' },
    includes: {
      en: ['Four tests per year, quarterly testing', 'Four doctor reviews', 'Two blood panels', 'Care coordinator', 'Annual or monthly payment option'],
      ar: ['أربعة اختبارات سنويًا، بمعدل اختبار كل ثلاثة أشهر.', 'أربع مراجعات طبية.', 'مجموعتان من فحوصات الدم.', 'منسق رعاية.', 'إمكانية الدفع السنوي أو الشهري.'],
    },
    compare: { reviews: { en: '4', ar: '4' }, panels: { en: '2', ar: '2' }, coordinator: true },
  },
];

const T = {
  en: {
    eyebrow: 'Packages', title: 'Choose your Traced package',
    tests: 'Tests', frequency: 'Frequency', includes: 'Included', cta: 'Enquire about this package',
    compareTitle: 'Compare packages', feature: 'Package', reviews: 'Doctor reviews', panels: 'Blood panels', coordinator: 'Care coordinator',
    yes: 'Included', none: '—', legend: '— = not listed in this package.',
    note: 'Send an enquiry and our team will contact you about availability.',
  },
  ar: {
    eyebrow: 'الباقات', title: 'اختر باقة تريسد المناسبة لك',
    tests: 'عدد الاختبارات', frequency: 'التكرار', includes: 'تشمل', cta: 'استفسر عن هذه الباقة',
    compareTitle: 'مقارنة الباقات', feature: 'الباقة', reviews: 'المراجعات الطبية', panels: 'فحوصات الدم', coordinator: 'منسق رعاية',
    yes: 'مشمول', none: '—', legend: '— = غير مذكور في هذه الباقة.',
    note: 'أرسل استفسارًا وسيتواصل معك فريقنا بشأن التوفر.',
  },
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function packagesSection(lang) {
  const t = T[lang];
  const card = (p) => `
      <article class="tpk-card" aria-labelledby="tpk-${p.id}">
        <h3 class="tpk-card__name" id="tpk-${p.id}">${esc(p.name[lang])}</h3>
        <dl class="tpk-card__facts">
          <div><dt>${t.tests}</dt><dd>${esc(p.tests[lang])}</dd></div>
          <div><dt>${t.frequency}</dt><dd>${esc(p.frequency[lang])}</dd></div>
        </dl>
        <p class="tpk-card__label">${t.includes}</p>
        <ul class="tpk-card__list">${p.includes[lang].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <a class="btn btn--green tpk-card__cta" href="#traced-enquiry-form" data-traced-package="${esc(p.name[lang])}">${t.cta}</a>
      </article>`;
  const cell = (v) => (v == null ? t.none : typeof v === 'boolean' ? (v ? t.yes : t.none) : esc(v[lang]));
  const rows = [
    [t.tests, PACKAGES.map((p) => esc(p.tests[lang]))],
    [t.frequency, PACKAGES.map((p) => esc(p.frequency[lang]))],
    [t.reviews, PACKAGES.map((p) => cell(p.compare.reviews))],
    [t.panels, PACKAGES.map((p) => cell(p.compare.panels))],
    [t.coordinator, PACKAGES.map((p) => cell(p.compare.coordinator))],
  ];
  return `
<!-- traced-packages-2026-12 (no public pricing, owner 7 Dec 2026) -->
<section class="tpk" id="traced-packages" aria-labelledby="tpk-title">
  <div class="tpk__inner">
    <p class="pill pill-dark tpk__eyebrow">${t.eyebrow}</p>
    <h2 class="tpk__title h3 md:h2" id="tpk-title">${t.title}</h2>
    <div class="tpk__grid">${PACKAGES.map(card).join('')}
    </div>
    <h3 class="tpk__subtitle">${t.compareTitle}</h3>
    <div class="tpk__table-wrap" role="region" aria-label="${t.compareTitle}" tabindex="0">
      <table class="tpk__table">
        <thead><tr><th scope="col">${t.feature}</th>${PACKAGES.map((p) => `<th scope="col">${esc(p.name[lang])}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(([h, cells]) => `<tr><th scope="row">${h}</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>
    <p class="tpk__legend">${t.legend}</p>
    <p class="tpk__note">${t.note}</p>
  </div>
</section>
<!-- /traced-packages-2026-12 -->
`;
}
