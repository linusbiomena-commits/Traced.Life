/*
 * TRACED MENA cookie consent + consent-gated LinusBio MENA analytics (owner, 13 Dec 2026).
 * Docs: docs/website/INDEPENDENT-ANALYTICS-PREP.md, docs/website/COOKIE-CONSENT.md.
 *
 * - Runs ONLY on the public marketing pages in ALLOW (application-level allowlist). The patch script
 *   scripts/patch-consent-2026-12.mjs adds it to public pages only; portal pages never include it and their CSP
 *   (script-src 'self', connect-src 'self') would block Google anyway.
 * - Before a visitor grants analytics consent NOTHING is requested from Google: no Tag Manager, no Analytics,
 *   no cookieless pings. Consent Mode defaults are all "denied" in a local dataLayer only.
 * - After "Accept All" / analytics on: analytics_storage granted (advertising stays denied), Tag Manager
 *   GTM-PGWWG4K9 loads once, then the event mena_analytics_consent_granted fires the GA4 tag once per page.
 * - Page URL and referrer are sanitised (no query string, fragment or private path) before Google sees them.
 * - LIVE_HOSTS: production hostnames where the banner and analytics are switched on. Empty until the owner
 *   approves the wording, the Privacy Policy update and publishes the GTM container. Other hosts (local,
 *   Vercel previews) run the full flow for controlled testing.
 */
(function () {
  'use strict';

  var GTM_ID = 'GTM-PGWWG4K9';            // LinusBio MENA container (the only one allowed)
  var GA_ID = 'G-WX8FDHWF1B';             // LinusBio MENA GA4 property (used only for cookie clean-up)
  var CONSENT_EVENT = 'mena_analytics_consent_granted';
  var STORE_KEY = 'traced-consent';
  var CONSENT_VERSION = 1;                // raise when the cookie policy changes materially: everyone is asked again
  var MAX_AGE_DAYS = 180;
  var LIVE_HOSTS = ['www.tracedmena.life', 'tracedmena.life']; // switched on 2026-12-14 (owner + Legal approval, A20/A21)
  var PRODUCTION_HOSTS = ['www.tracedmena.life', 'tracedmena.life'];

  // Public marketing pages only. Everything else (portals, sign-in, sign-up, registration, account, staff,
  // admin, lab, reports, short links, API) never runs this code.
  var ALLOW = /^\/(?:sa\/(?:ar|en)\/(?:(?:pages|products|blogs|policies)\/[a-z0-9\-\/]*)?)?$/;
  function allowedPath(p) { return ALLOW.test(p) && !/\/(account|staff|admin|lab|c|s|k|portal|api)(\/|$)/.test(p); }

  var host = location.hostname;
  if (!allowedPath(location.pathname)) return;
  if (PRODUCTION_HOSTS.indexOf(host) >= 0 && LIVE_HOSTS.indexOf(host) < 0) return; // not yet approved for production

  var html = document.documentElement;
  var lang = (html.lang || 'en').toLowerCase().indexOf('ar') === 0 ? 'ar' : 'en';
  if (html.hasAttribute('data-traced-site-selector')) {
    try { if (localStorage.getItem('linusbiomena-language') === 'ar') lang = 'ar'; } catch (e) { /* ignore */ }
  }

  var T = {
    en: {
      title: 'Your privacy matters',
      body: 'We use essential cookies to enable website functionality. With your permission, we also use optional analytics cookies to understand how our website is used and improve your experience. You can manage or withdraw your preferences at any time. Closing this banner allows you to continue with essential cookies only.',
      privacy: 'Privacy Policy',
      manage: 'Manage Preferences',
      accept: 'Accept All',
      reject: 'Reject Non-Essential',
      close: 'Close and continue with essential cookies only',
    },
    ar: {
      title: 'خصوصيتك تهمنا',
      body: 'نستخدم ملفات تعريف الارتباط الأساسية لضمان عمل الموقع الإلكتروني. وبموافقتك، نستخدم أيضًا ملفات تعريف الارتباط التحليلية الاختيارية لفهم كيفية استخدام الموقع وتحسين تجربتك. يمكنك إدارة تفضيلاتك أو سحب موافقتك في أي وقت. عند إغلاق هذه النافذة، يمكنك متابعة استخدام الموقع باستخدام ملفات تعريف الارتباط الأساسية فقط.',
      privacy: 'سياسة الخصوصية',
      manage: 'إدارة التفضيلات',
      accept: 'قبول الكل',
      reject: 'رفض ملفات تعريف الارتباط غير الأساسية',
      close: 'إغلاق ومتابعة الاستخدام بملفات تعريف الارتباط الأساسية فقط',
    }
  }[lang];
  var PRIVACY_URL = '/sa/' + lang + '/policies/privacy-policy/';

  // ---------- consent record (first-party localStorage; shared by the English and Arabic pages) ----------
  function readConsent() {
    try {
      var r = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (!r || r.v !== CONSENT_VERSION || typeof r.analytics !== 'boolean') return null;
      if (!r.ts || Date.now() - r.ts > MAX_AGE_DAYS * 864e5) return null;
      return r;
    } catch (e) { return null; }
  }
  function writeConsent(analytics, method) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ v: CONSENT_VERSION, analytics: !!analytics, method: method, ts: Date.now() })); } catch (e) { /* private mode: choice lasts for this page only */ }
  }

  // ---------- Google Consent Mode + Tag Manager (nothing is fetched until consent) ----------
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  gtag('consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  gtag('set', 'ads_data_redaction', true);
  gtag('set', 'url_passthrough', false);

  function sanitizedLocation() { return location.origin + location.pathname; }
  function sanitizedReferrer() {
    if (!document.referrer) return '';
    try {
      var r = new URL(document.referrer);
      if (r.origin === location.origin) return allowedPath(r.pathname) ? r.origin + r.pathname : '';
      return r.origin + '/';
    } catch (e) { return ''; }
  }

  var gtmLoaded = false;
  var eventSent = false;
  function startAnalytics() {
    if (eventSent) return; // one Google tag initialisation and one page view per page
    var page = { page_location: sanitizedLocation(), page_referrer: sanitizedReferrer(), page_title: document.title };
    // Google's documented order: consent default (queued at script start, all denied) -> container snippet (gtm.js)
    // -> consent update -> the event that fires the GA4 tag. GTM is still only requested after the visitor's choice.
    if (!gtmLoaded) {
      gtmLoaded = true;
      // Google's tag reads the page address itself for its first page_view (it does not use page_location for it),
      // so remove any query string (campaign tags, e-mail links) from the address before Google loads. The #fragment
      // is kept (Google never sends it; the product page uses it).
      if (location.search) { try { history.replaceState(history.state, '', location.pathname + location.hash); } catch (e) { return; } }
      window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
      var s = document.createElement('script');
      s.async = true;
      s.src = 'https://www.googletagmanager.com/gtm.js?id=' + GTM_ID;
      document.head.appendChild(s);
    }
    gtag('consent', 'update', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    gtag('set', { page_location: page.page_location, page_referrer: page.page_referrer, allow_google_signals: false, allow_ad_personalization_signals: false, cookie_expires: 15552000 });
    window.dataLayer.push({ event: CONSENT_EVENT, mena_page_location: page.page_location, mena_page_referrer: page.page_referrer, mena_page_title: page.page_title });
    eventSent = true;
  }

  function clearAnalyticsCookies() {
    var names = document.cookie.split(';').map(function (c) { return c.split('=')[0].trim(); })
      .filter(function (n) { return /^(_ga|_ga_.*|_gid|_gat.*|_gcl_.*|_dc_gtm_.*)$/.test(n); });
    if (names.indexOf('_ga_' + GA_ID.slice(2)) < 0) names.push('_ga_' + GA_ID.slice(2));
    var parts = host.split('.');
    var domains = ['', host, '.' + host];
    if (parts.length >= 2) domains.push('.' + parts.slice(-2).join('.'));
    names.forEach(function (n) {
      domains.forEach(function (d) {
        document.cookie = n + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' + (d ? '; domain=' + d : '');
      });
    });
  }

  function applyChoice(analytics, method) {
    writeConsent(analytics, method);
    if (analytics) { startAnalytics(); return; }
    gtag('consent', 'update', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    clearAnalyticsCookies();
    // Withdrawal after Google was loaded on this page: reload so no tracking code stays in memory.
    if (gtmLoaded) location.reload();
  }

  // ---------- UI ----------
  var root = null;
  var lastFocus = null;
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    for (var k in attrs) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'on') { for (var ev in attrs.on) n.addEventListener(ev, attrs.on[ev]); }
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  var X_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>';

  function closeBtn() {
    var b = el('button', { type: 'button', class: 'tc-close', 'aria-label': T.close, title: T.close, on: { click: function () { choose(false, 'closed'); } } });
    b.innerHTML = X_ICON;
    return b;
  }
  function privacyLink() { return el('a', { class: 'tc-link', href: PRIVACY_URL, target: '_blank', rel: 'noopener', text: T.privacy }); }

  function mount(view) {
    hide(true);
    root = el('section', { id: 'traced-consent', class: 'tc tc--' + view, role: 'region', 'aria-label': T.title, dir: lang === 'ar' ? 'rtl' : 'ltr', lang: lang === 'ar' ? 'ar' : 'en' });
    root.appendChild(closeBtn());
    root.appendChild(bannerView());
    document.body.appendChild(root);
    root.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); choose(false, 'closed'); } });
    requestAnimationFrame(function () { if (root) root.classList.add('tc--in'); });
  }
  function hide(silent) {
    if (!root) return;
    if (root.parentNode) root.parentNode.removeChild(root);
    root = null;
    if (!silent && lastFocus && document.contains(lastFocus)) { try { lastFocus.focus(); } catch (e) { /* ignore */ } }
  }
  function choose(analytics, method) { hide(); applyChoice(analytics, method); }

  // Layout per the owner's reference (13 Dec 2026): the text with the Privacy Policy link at its end on the left, three
  // outlined buttons of equal size on the right, a round close button. No heading.
  function bannerView() {
    var text = el('p', { class: 'tc-body', id: 'tc-text', text: T.body + ' ' });
    text.appendChild(privacyLink());
    return el('div', { class: 'tc-grid' }, [
      el('div', { class: 'tc-text' }, [text]),
      el('div', { class: 'tc-actions' }, [
        // Manage Preferences opens the cookie section of the Privacy Policy (owner, 13 Dec 2026); the choice itself is
        // Accept All or Reject Non-Essential, and the footer "Cookie Settings" reopens this banner to change it.
        el('a', { class: 'tc-btn', 'data-tc': 'manage', href: PRIVACY_URL + '#cookies', target: '_blank', rel: 'noopener', text: T.manage }),
        el('button', { type: 'button', class: 'tc-btn', 'data-tc': 'accept', text: T.accept, on: { click: function () { choose(true, 'accept_all'); } } }),
        el('button', { type: 'button', class: 'tc-btn', 'data-tc': 'reject', text: T.reject, on: { click: function () { choose(false, 'reject'); } } })
      ])
    ]);
  }

  function focusFirst() {
    if (!root) return;
    var f = root.querySelector('.tc-btn');
    if (f) f.focus();
  }

  // Footer "Cookie Settings" links (hidden in the HTML until this script runs, so they never appear on hosts
  // where consent is not active).
  function wireSettingsLinks() {
    var links = document.querySelectorAll('[data-traced-cookie-settings]');
    for (var i = 0; i < links.length; i++) {
      links[i].hidden = false;
      links[i].removeAttribute('hidden');
      links[i].addEventListener('click', function (e) {
        e.preventDefault();
        lastFocus = e.currentTarget;
        mount('banner');
        focusFirst();
      });
    }
  }

  function init() {
    wireSettingsLinks();
    var c = readConsent();
    if (!c) mount('banner');
    else if (c.analytics) startAnalytics();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  // Test hook (no personal data): lets automated checks read the state.
  window.__tracedConsent = { version: CONSENT_VERSION, read: readConsent, gtmLoaded: function () { return gtmLoaded; } };
})();
