// Owner, 6 Dec 2026: copyright, site credit (karama.tech) and the test platform credit (LinusBio, linusbio.com, with its
// New Jersey office address linking to the owner-supplied Google Maps location). Lines are HTML.
const MAP_URL = 'https://www.google.com/maps/place/675+1st+Ave,+North+Brunswick+Township,+NJ+08902,+USA/@40.4678513,-74.4485796,17z/data=!3m1!4b1!4m6!3m5!1s0x89c3c7ed5ac3b8bd:0xbe8d8641b330ed21!8m2!3d40.4678472!4d-74.4459993!16s%2Fg%2F11w8kqllr2';
const ext = (href, text) => `<a href="${href.replace(/&/g, '&amp;')}" target="_blank" rel="noopener noreferrer" dir="ltr" class="underline underline-offset-2 hover:text-dark-primary">${text}</a>`;
const ADDRESS = '675 US-1, North Brunswick Township, NJ 08902';
export const ATTRIBUTION = {
  en: [
    '© 2026 LinusBio MENA. All rights reserved.',
    `Site by KaRama IT (${ext('https://www.karama.tech/', 'karama.tech')})`,
    `Incubated by KaRama Venture Studio (${ext('https://karamavs.com/', 'karamavs.com')})`,
    `Test platform, developed &amp; analyzed by LinusBio (${ext('https://linusbio.com/', 'linusbio.com')})`,
    `Office: ${ext(MAP_URL, ADDRESS)}`,
  ],
  ar: [
    '© 2026 لينوس بيو مينا. جميع الحقوق محفوظة.',
    `تصميم الموقع وتطويره: كراما لتقنية المعلومات (${ext('https://www.karama.tech/', 'karama.tech')})`,
    `حاضنة المشروع: كراما فنتشر ستوديو (${ext('https://karamavs.com/', 'karamavs.com')})`,
    `منصة الفحص من تطوير وتحليل لينوس بيو (${ext('https://linusbio.com/', 'linusbio.com')})`,
    `المكتب: ${ext(MAP_URL, ADDRESS)}`,
  ],
};
// Portal pages (account, staff, admin, lab) carry no external addresses (strict CSP / no third-party test), so they
// show the same credit as plain text.
export const ATTRIBUTION_PLAIN = Object.fromEntries(Object.entries(ATTRIBUTION).map(([lang, lines]) => [lang,
  lines.map((l) => l.replace(/<a\b[^>]*>([^<]*)<\/a>/g, '$1'))]));
