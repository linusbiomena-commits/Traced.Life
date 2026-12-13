// TRACED MENA social accounts: the ONE place to change them (footer icons via patch-public-update-2026-12.mjs,
// structured data sameAs via patch-seo-2026-12.mjs). After editing: run both scripts, then npm run check:portal.
//   linkedin  LinusBio MENA company page (owner, 13 Dec 2026; was the LinusBio US page)
//   facebook  current link is a share link; replace with the LinusBio MENA / TRACED MENA page URL when provided
// Only LinusBio MENA / TRACED MENA accounts; never traced.life (US) accounts.
export const SOCIAL = {
  instagram: 'https://www.instagram.com/tracedmena.life?jplx=anJ5aWY0eXJwdTd0',
  tiktok: 'https://www.tiktok.com/@tracedmena.life?is_from_webapp=1&sender_device=pc',
  facebook: 'https://www.facebook.com/share/1A8BwT27Md/?mibextid=wwXIfr',
  x: 'https://x.com/tracedmenalife?s=11',
  linkedin: 'https://www.linkedin.com/company/linusbio-mena/',
};
// Clean profile URLs (no tracking parameters) for structured data.
export const SOCIAL_PROFILES = Object.values(SOCIAL).map((u) => {
  const x = new URL(u);
  return /facebook\.com\/share\//.test(u) ? `${x.origin}${x.pathname}` : `${x.origin}${x.pathname}`.replace(/\/$/, '');
});
