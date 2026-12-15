// Owner, 14 Dec 2026: the US test-platform credit and the New Jersey laboratory address (with its Google Maps link)
// are replaced by the operator statement below (owner's exact EN/AR wording). traced.life is the only link to the US
// site on the public pages: it carries data-traced-us-site, which scripts/patch-seo-2026-12.mjs leaves in place and
// server/test/frontend.test.ts allows (any other traced.life link is still mapped or removed).
// Owner, 15 Dec 2026: in that statement "LinusBio" links to www.linusbio.com and "New Jersey, USA" to the owner's Google
// Maps link (the address itself stays out of the footer).
// Owner, 6 Dec 2026: copyright, site credit (karama.tech) and incubator credit (karamavs.com). Lines are HTML.
const ext = (href, text, attrs = '', dir = 'ltr') => `<a href="${href.replace(/&/g, '&amp;')}" target="_blank" rel="noopener noreferrer"${attrs} dir="${dir}" class="underline underline-offset-2 hover:text-dark-primary">${text}</a>`;
export const US_SITE_LINK = ext('https://traced.life/', 'traced.life', ' data-traced-us-site');
const LINUSBIO_LINK = ext('https://www.linusbio.com/', 'LinusBio');
const NJ_MAP = 'https://maps.app.goo.gl/DyYFXNd53mdSL9VZ6';
export const ATTRIBUTION = {
  en: [
    '© 2026 LinusBio MENA. All rights reserved.',
    `Site by ${ext('https://www.karama.tech/', 'KaRama IT')}`,
    `Incubated by ${ext('https://karamavs.com/', 'KaRama VS')}`,
    'Traced in Saudi Arabia is sold and operated by LinusBio MENA, the authorized operator of Traced in the Kingdom of Saudi Arabia.',
    `Traced is developed by ${LINUSBIO_LINK}, Inc., ${ext(NJ_MAP, 'New Jersey, USA')}. Customers in the United States can visit ${US_SITE_LINK}.`,
  ],
  ar: [
    '© 2026 لينوس بيو مينا. جميع الحقوق محفوظة.',
    `تصميم الموقع وتطويره: ${ext('https://www.karama.tech/', 'KaRama IT')}`,
    `حاضنة المشروع: ${ext('https://karamavs.com/', 'KaRama VS')}`,
    'يتم بيع وتشغيل Traced في المملكة العربية السعودية بواسطة لينوس بيو مينا (LinusBio MENA)، المشغّل المعتمد لـ Traced في المملكة العربية السعودية.',
    `تم تطوير Traced بواسطة شركة <bdi>${LINUSBIO_LINK}, Inc.</bdi> في ${ext(NJ_MAP, 'ولاية نيوجيرسي، الولايات المتحدة الأمريكية', '', 'rtl')}. ويمكن للعملاء في الولايات المتحدة زيارة الموقع الإلكتروني ${US_SITE_LINK}.`,
  ],
};
// Portal pages (account, staff, admin, lab) carry no external addresses (strict CSP / no third-party test), so they
// show the same credit as plain text.
export const ATTRIBUTION_PLAIN = Object.fromEntries(Object.entries(ATTRIBUTION).map(([lang, lines]) => [lang,
  lines.map((l) => l.replace(/<a\b[^>]*>([^<]*)<\/a>/g, '$1').replace(/<\/?bdi>/g, ''))]));
