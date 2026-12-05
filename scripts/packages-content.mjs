// Three TRACED MENA service packages (owner's pricing table, 1 Dec 2026). Prices are SAR, VAT included.
// Content is DRAFT for the owner's commercial approval: nothing here is published until approved.
// Only what the owner's table lists is shown; "—" in the comparison means "not listed in this package".
export const PACKAGES = [
  {
    id: 'single',
    name: { en: 'Traced Single (Essential)', ar: 'تريسد الفردي (الأساسي)' },
    priceLabel: { en: 'Total price', ar: 'السعر الإجمالي' },
    total: '2,499', perTest: '2,499',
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
    priceLabel: { en: 'Total price', ar: 'السعر الإجمالي' },
    total: '4,799', perTest: '2,399.50',
    tests: { en: '2 tests per year', ar: 'اختباران سنويًا' },
    frequency: { en: 'One test every six months', ar: 'اختبار كل ستة أشهر' },
    includes: {
      en: ['Two tests per year, one test every six months', 'Two partner doctor reviews', 'One confirmatory blood panel'],
      ar: ['اختباران سنويًا، بمعدل اختبار كل ستة أشهر.', 'مراجعتان مع أطباء الشريك.', 'مجموعة واحدة من فحوصات الدم التأكيدية.'],
    },
    compare: { reviews: { en: '2 (partner doctors)', ar: '2 (أطباء الشريك)' }, panels: { en: '1 confirmatory', ar: '1 تأكيدية' }, coordinator: false },
  },
  {
    id: 'care',
    name: { en: 'Traced Care Membership', ar: 'عضوية تريسد للرعاية' },
    priceLabel: { en: 'Annual price', ar: 'السعر السنوي' },
    total: '8,999', perTest: '2,249.75',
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
    eyebrow: 'Packages', title: 'Choose your Traced package', lead: 'All prices are in Saudi riyals (SAR) and include VAT.',
    perTest: 'Price per test', tests: 'Tests', frequency: 'Frequency', includes: 'Included', cta: 'Enquire about this package',
    compareTitle: 'Compare packages', feature: 'Package', reviews: 'Doctor reviews', panels: 'Blood panels', coordinator: 'Care coordinator',
    total: 'Total price (VAT included)', yes: 'Included', none: '—', legend: '— = not listed in this package.',
    note: 'Send an enquiry and our team will contact you about availability.', sar: 'SAR',
  },
  ar: {
    eyebrow: 'الباقات', title: 'اختر باقة تريسد المناسبة لك', lead: 'جميع الأسعار بالريال السعودي وتشمل ضريبة القيمة المضافة.',
    perTest: 'سعر الاختبار الواحد', tests: 'عدد الاختبارات', frequency: 'التكرار', includes: 'تشمل', cta: 'استفسر عن هذه الباقة',
    compareTitle: 'مقارنة الباقات', feature: 'الباقة', reviews: 'المراجعات الطبية', panels: 'فحوصات الدم', coordinator: 'منسق رعاية',
    total: 'السعر الإجمالي (شامل الضريبة)', yes: 'مشمول', none: '—', legend: '— = غير مذكور في هذه الباقة.',
    note: 'أرسل استفسارًا وسيتواصل معك فريقنا بشأن التوفر.', sar: 'ريال سعودي',
  },
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// The number is isolated as LTR; the currency follows the page direction (Arabic: "2,499 ريال سعودي").
const money = (v, l) => (l === 'ar' ? `<bdi dir="ltr">${esc(v)}</bdi> ${T.ar.sar}` : `${T.en.sar} <bdi dir="ltr">${esc(v)}</bdi>`);

export function packagesSection(lang) {
  const t = T[lang];
  const card = (p) => `
      <article class="tpk-card" aria-labelledby="tpk-${p.id}">
        <h3 class="tpk-card__name" id="tpk-${p.id}">${esc(p.name[lang])}</h3>
        <p class="tpk-card__price"><span class="tpk-card__label">${esc(p.priceLabel[lang])}</span><span class="tpk-card__amount">${money(p.total, lang)}</span></p>
        <dl class="tpk-card__facts">
          <div><dt>${t.perTest}</dt><dd>${money(p.perTest, lang)}</dd></div>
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
    [t.total, PACKAGES.map((p) => money(p.total, lang))],
    [t.perTest, PACKAGES.map((p) => money(p.perTest, lang))],
  ];
  return `
<!-- traced-packages-2026-12 (draft, pending commercial approval) -->
<section class="tpk" id="traced-packages" aria-labelledby="tpk-title">
  <div class="tpk__inner">
    <p class="pill pill-dark tpk__eyebrow">${t.eyebrow}</p>
    <h2 class="tpk__title h3 md:h2" id="tpk-title">${t.title}</h2>
    <p class="tpk__lead">${t.lead}</p>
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
